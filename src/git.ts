import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { hasExactName, isCaseTwin } from './guard.ts';
import { cleanEnv } from './process.ts';
import type { RepoConfig } from './types.ts';

interface GitOptions {
  input?: string;
  env?: Record<string, string>;
  /** 실패해도 예외 대신 빈 문자열을 돌려준다 */
  quiet?: boolean;
}

// Claude가 고친 저장소에서 실행하므로 hook과 fsmonitor로 코드가 실행되지 않게 끈다.
const SAFE = ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', '-c', 'core.quotepath=false'];

export function git(cwd: string, args: string[], options: GitOptions = {}): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      'git',
      [...SAFE, ...args],
      {
        cwd,
        maxBuffer: 256 * 1024 * 1024,
        timeout: 5 * 60_000,
        env: {
          ...cleanEnv(),
          LC_MESSAGES: 'C',
          LANGUAGE: 'C',
          GIT_TERMINAL_PROMPT: '0',
          GIT_LITERAL_PATHSPECS: '1',
          GIT_SSH_COMMAND: 'ssh -o BatchMode=yes -o ConnectTimeout=15',
          ...options.env,
        },
      },
      (error, stdout, stderr) => {
        if (error && !options.quiet) reject(new Error(`git ${args[0]} 실패: ${(stderr || error.message).trim().slice(0, 600)}`));
        else resolve(error ? '' : stdout);
      },
    );
    child.stdin?.on('error', () => {});
    child.stdin?.end(options.input ?? '');
  });
}

/** 티켓 번호가 들어간 로컬·원격 브랜치를 찾는다. 1865가 18657에 걸리지 않게 숫자 경계를 본다. */
export async function findTicketBranches(repoPath: string, ticketKey: string): Promise<string[]> {
  const refs = await git(repoPath, ['for-each-ref', '--format=%(refname)', 'refs/heads', 'refs/remotes']);
  const pattern = new RegExp(`(^|[^A-Za-z0-9])${ticketKey}(?![0-9])`, 'i');
  const names = refs
    .split('\n')
    .filter((ref) => pattern.test(ref))
    .map((ref) => ref.replace(/^refs\/(heads|remotes\/[^/]+)\//, ''));
  return [...new Set(names)];
}

export async function createWorktree(repo: RepoConfig, target: string): Promise<string> {
  await git(repo.path, ['fetch', '--quiet', 'origin', `+refs/heads/${repo.trunk}:refs/remotes/origin/${repo.trunk}`]);
  mkdirSync(dirname(target), { recursive: true, mode: 0o700 });
  await git(repo.path, ['worktree', 'prune']);
  // 승인 전에는 브랜치를 만들지 않는다.
  await git(repo.path, ['worktree', 'add', '--detach', target, `refs/remotes/origin/${repo.trunk}`]);
  return (await git(target, ['rev-parse', 'HEAD'])).trim();
}

/** 저장소 연결 파일이 바뀌었으면 git을 실행하지 않는다. 연결된 쪽도 이 폴더를 가리켜야 한다. */
export function assertWorktree(repo: RepoConfig, worktree: string): void {
  const read = (file: string) => (existsSync(file) ? readFileSync(file, 'utf8').trim() : '');
  const link = read(join(worktree, '.git'));
  const expected = `gitdir: ${join(realpathSync(repo.path), '.git', 'worktrees')}/`;
  const admin = link.slice('gitdir: '.length);
  if (
    !link.startsWith(expected) ||
    /[/\n]|\.\./.test(link.slice(expected.length)) ||
    read(join(admin, 'gitdir')) !== join(realpathSync(worktree), '.git')
  ) {
    throw new Error(`${repo.id}: 작업 폴더의 git 연결이 예상과 다릅니다.`);
  }
}

export async function startBranch(repo: RepoConfig, worktree: string, desired: string): Promise<string> {
  const refs = await git(repo.path, ['for-each-ref', '--format=%(refname)', 'refs/heads', 'refs/remotes']);
  const taken = new Set(refs.split('\n').map((ref) => ref.replace(/^refs\/(heads|remotes\/[^/]+)\//, '').toLowerCase()));
  let name = desired;
  for (let suffix = 2; taken.has(name.toLowerCase()); suffix += 1) name = `${desired}-${suffix}`;
  await git(worktree, ['switch', '--quiet', '--no-track', '-c', name]);
  return name;
}

/**
 * 이름의 대소문자만 바뀐 파일을 index에도 새 이름으로 바꿔 담고 옛 이름을 돌려준다.
 * macOS의 git은 두 이름을 같은 파일로 보고 이름이 바뀐 것을 알아채지 못한다.
 */
async function stageCaseRenames(worktree: string, env: Record<string, string> = {}): Promise<string[]> {
  const list = async (...args: string[]) => (await git(worktree, ['-c', 'core.ignorecase=false', 'ls-files', '-z', ...args], { env })).split('\0').filter(Boolean);
  const unknown = await list('--others', '--exclude-standard');
  if (!unknown.length) return [];
  const known = new Map<string, string[]>();
  for (const path of await list()) known.set(path.toLowerCase(), [...(known.get(path.toLowerCase()) ?? []), path]);
  const pairs = unknown.flatMap((now) =>
    (known.get(now.toLowerCase()) ?? [])
      .filter((old) => dirname(old) === dirname(now) && isCaseTwin(basename(old), basename(now)) && !hasExactName(join(worktree, old)))
      .map((old) => ({ old, now })),
  );
  if (!pairs.length) return [];
  await git(worktree, ['update-index', '--force-remove', '-z', '--stdin'], { env, input: pairs.map(({ old }) => old).join('\0') });
  await git(worktree, ['-c', 'core.ignorecase=false', 'add', '--pathspec-from-file=-', '--pathspec-file-nul'], { env, input: pairs.map(({ now }) => now).join('\0') });
  return pairs.map(({ old }) => old);
}

async function withIndex<T>(worktree: string, action: (env: Record<string, string>) => Promise<T>): Promise<T> {
  const directory = mkdtempSync(join(tmpdir(), 'ap-index-'));
  const env = { GIT_INDEX_FILE: join(directory, 'index') };
  try {
    await git(worktree, ['read-tree', 'HEAD'], { env });
    await git(worktree, ['add', '-A', '.'], { env });
    await stageCaseRenames(worktree, env);
    return await action(env);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

/** 새 파일까지 포함한 현재 상태를 tree로 저장한다. 실제 index는 건드리지 않는다. */
export function snapshot(worktree: string): Promise<string> {
  return withIndex(worktree, async (env) => (await git(worktree, ['write-tree'], { env })).trim());
}

export async function restore(worktree: string, tree: string): Promise<void> {
  await git(worktree, ['read-tree', tree]);
  await git(worktree, ['checkout-index', '-a', '-f']);
  await git(worktree, ['clean', '-f', '-d', '-q']);
  await git(worktree, ['reset', '-q', 'HEAD'], { quiet: true });
}

/** 기준 커밋과의 차이. 새 파일도 들어간다. */
export function diffFrom(worktree: string, base: string): Promise<string> {
  return withIndex(worktree, (env) =>
    git(worktree, ['diff', '--cached', '--no-ext-diff', '--no-textconv', '--find-renames', base], { env }),
  );
}

export async function changedFiles(worktree: string, base = 'HEAD'): Promise<string[]> {
  return withIndex(worktree, async (env) => {
    const output = await git(worktree, ['diff', '--cached', '--name-only', '--no-renames', '-z', base], { env });
    return output.split('\0').filter(Boolean);
  });
}

export async function commitFiles(worktree: string, files: string[], message: string): Promise<string> {
  await git(worktree, ['reset', '-q']);
  const renamed = await stageCaseRenames(worktree);
  const rest = files.filter((file) => !renamed.includes(file));
  if (rest.length) await git(worktree, ['add', '-A', '--pathspec-from-file=-', '--pathspec-file-nul'], { input: rest.join('\0') });
  await git(worktree, ['commit', '--quiet', '-F', '-'], { input: message });
  return (await git(worktree, ['rev-parse', 'HEAD'])).trim();
}

export async function isDirty(path: string): Promise<boolean> {
  return (await git(path, ['status', '--porcelain'])).trim().length > 0;
}

export async function removeWorktree(repo: RepoConfig, worktree: string, force: boolean): Promise<void> {
  if (existsSync(worktree)) {
    if (!force && (await isDirty(worktree))) throw new Error(`${repo.id}: 커밋하지 않은 변경이 있어 작업 폴더를 지우지 않았습니다.`);
    // node_modules처럼 git이 무시하는 파일 때문에 일반 제거가 느려지거나 거부되지 않게 먼저 옮긴 뒤 지운다.
    const trash = `${worktree}.trash-${Date.now()}`;
    renameSync(worktree, trash);
    rmSync(trash, { recursive: true, force: true });
  }
  await git(repo.path, ['worktree', 'prune']);
}

/** 원래 폴더의 브랜치를 바꿔도 되는지 확인한다. 작업 폴더를 지우기 전에 부른다. */
export async function assertCanSwitch(repo: RepoConfig, branch: string): Promise<void> {
  const refuse = (reason: string) => {
    throw new Error(`${repo.id}: ${reason} 브랜치를 바꾸지 않았습니다. 정리한 뒤 다시 눌러주세요.`);
  };
  if (!(await branchTip(repo, branch))) throw new Error(`${repo.id}: ${branch} 브랜치가 없습니다.`);
  const busy = ['index.lock', 'rebase-merge', 'rebase-apply', 'MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'BISECT_LOG'];
  if (busy.some((name) => existsSync(join(repo.path, '.git', name)))) refuse('원래 폴더에서 다른 git 작업이 진행 중이라');
  if (await isDirty(repo.path)) refuse('원래 폴더에 커밋하지 않은 변경이 있어');
  const current = (await git(repo.path, ['branch', '--show-current'])).trim();
  if (!current && !(await git(repo.path, ['for-each-ref', '--count=1', '--contains', 'HEAD', 'refs/heads', 'refs/remotes'])).trim()) {
    refuse('원래 폴더에 어느 브랜치에도 없는 커밋이 있어');
  }
}

export async function switchCheckout(repo: RepoConfig, branch: string): Promise<void> {
  await git(repo.path, ['switch', '--quiet', branch]);
}

/** 이 브랜치를 열어 둔 폴더 */
export async function branchHolder(repo: RepoConfig, branch: string): Promise<string | undefined> {
  await git(repo.path, ['worktree', 'prune']);
  return (await git(repo.path, ['worktree', 'list', '--porcelain']))
    .split('\n\n')
    .find((block) => block.split('\n').includes(`branch refs/heads/${branch}`))
    ?.match(/^worktree (.+)$/m)?.[1];
}

/** 지운 작업 폴더를 다시 만든다. 브랜치를 만들기 전이었다면 기준 커밋에서 시작한다. */
export async function reattachWorktree(repo: RepoConfig, worktree: string, branch: string, baseSha: string): Promise<void> {
  if (branch) await assertReattachable(repo, branch);
  else await git(repo.path, ['worktree', 'prune']);
  mkdirSync(dirname(worktree), { recursive: true, mode: 0o700 });
  await git(repo.path, ['worktree', 'add', ...(branch ? [worktree, branch] : ['--detach', worktree, baseSha])]);
}

export async function assertReattachable(repo: RepoConfig, branch: string): Promise<void> {
  if (!(await branchTip(repo, branch))) throw new Error(`${repo.id}: ${branch} 브랜치가 없어 이어서 고칠 수 없습니다.`);
  const holder = await branchHolder(repo, branch);
  if (holder) {
    throw new Error(`${repo.id}: ${branch} 브랜치가 ${holder}에서 열려 있습니다. 그 폴더를 다른 브랜치로 바꾼 뒤 다시 요청해 주세요.`);
  }
}

/** 기준 커밋 뒤에 더한 커밋. 오래된 것이 먼저다. */
export async function commitsSince(path: string, base: string, tip = 'HEAD'): Promise<string[]> {
  return (await git(path, ['rev-list', '--reverse', `${base}..${tip}`])).split('\n').filter(Boolean);
}

export async function branchTip(repo: RepoConfig, branch: string): Promise<string> {
  return (await git(repo.path, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`], { quiet: true })).trim();
}

/** 앱이 만들지 않은 커밋이 하나라도 있으면 사용자가 더한 것이므로 지우지 않고 false를 돌려준다. */
export async function deleteBranch(repo: RepoConfig, branch: string, base: string, made: string[]): Promise<boolean> {
  const tip = await branchTip(repo, branch);
  if (tip && (await commitsSince(repo.path, base, tip)).some((commit) => !made.includes(commit))) return false;
  if (tip) await git(repo.path, ['branch', '-D', branch]);
  return true;
}

/** 두 시점 사이에 달라진 파일 */
export async function changedBetween(worktree: string, before: string, after: string): Promise<string[]> {
  return (await git(worktree, ['diff-tree', '-r', '-z', '--name-only', '--no-renames', before, after])).split('\0').filter(Boolean);
}

/** 새 파일이면 지우고, 있던 파일이면 마지막 커밋 상태로 되돌린다. */
export async function revertFiles(worktree: string, files: string[]): Promise<void> {
  const tracked = new Set((await git(worktree, ['ls-tree', '-r', '--name-only', '-z', 'HEAD'])).split('\0'));
  await git(worktree, ['reset', '-q']);
  for (const file of files) {
    // 이름의 대소문자만 바꾼 파일이면 내용은 두고 이름만 되돌린다.
    const old = tracked.has(file) ? undefined : [...tracked].find((path) => isCaseTwin(path, file) && !hasExactName(join(worktree, path)));
    if (old && hasExactName(join(worktree, file)) && dirname(old) === dirname(file)) {
      renameSync(join(worktree, file), join(worktree, old));
      continue;
    }
    if (tracked.has(file)) await git(worktree, ['checkout', 'HEAD', '--', file]);
    else await git(worktree, ['clean', '-f', '-q', '--', file]);
  }
}

/** .gitignore 때문에 커밋되지 않는 파일만 고른다. */
export async function ignoredFiles(worktree: string, files: string[]): Promise<string[]> {
  if (!files.length) return [];
  // check-ignore는 literal pathspec 설정이 있으면 실행되지 않는다.
  const output = await git(worktree, ['check-ignore', '-z', '--stdin'], { input: files.join('\0'), env: { GIT_LITERAL_PATHSPECS: '0' }, quiet: true });
  return output.split('\0').filter(Boolean);
}
