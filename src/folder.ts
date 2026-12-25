import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path';
import { isSecret } from './claude.ts';
import { expandHome, saveSettings } from './config.ts';
import { git } from './git.ts';
import { hasExactName, insideWorktree, isCaseTwin, safePath } from './guard.ts';
import { cleanEnv } from './process.ts';
import type { FolderFile, FolderPlace, RepoConfig, Run, Settings } from './types.ts';

// 고른 폴더의 원본을 바로 고치는 작업에 쓴다. 폴더를 통째로 지우거나 git 상태를 바꾸는 함수는 여기에 두지 않는다.

export class FolderError extends Error {}

const MAX_BACKUP = 50 * 1024 * 1024;
const SKIP = new Set(['node_modules', 'build', 'dist', 'target', 'Pods', 'DerivedData']);
const visible = (name: string) => !name.startsWith('.') && !SKIP.has(name);

const isFolder = (path: string) => statSync(path, { throwIfNoEntry: false })?.isDirectory() ?? false;

function subfolders(path: string): string[] {
  try {
    return readdirSync(path)
      .filter((name) => visible(name) && isFolder(join(path, name)))
      .sort((a, b) => a.localeCompare(b, 'ko'));
  } catch {
    // macOS가 접근을 막은 폴더는 비어 있는 것처럼 보여준다.
    return [];
  }
}

export interface FolderOptions {
  dataDir: string;
  settings: Settings;
  /** 이 폴더 안에서만 고를 수 있다 */
  root: string;
  /** root 자체도 고를 수 있는지. 연습 모드에서 쓴다 */
  rootAllowed?: boolean;
}

/** 작업할 폴더를 고르고 기억한다. */
export class Folders {
  private readonly options: FolderOptions;
  private readonly root: string;

  constructor(options: FolderOptions) {
    this.options = options;
    this.root = existsSync(options.root) ? realpathSync(options.root) : options.root;
  }

  /** 고를 수 있는 폴더인지 확인하고 실제 경로를 돌려준다. */
  check(path: string): string {
    const wanted = expandHome(path.trim());
    if (!isAbsolute(wanted) || !isFolder(wanted)) throw new FolderError('폴더를 찾을 수 없습니다.');
    const real = realpathSync(wanted);
    if (real === this.root && this.options.rootAllowed) return real;
    if (real === this.root) throw new FolderError('홈 폴더 전체는 고를 수 없습니다. 그 안의 폴더를 골라주세요.');
    if (!real.startsWith(this.root + sep)) throw new FolderError(`${short(this.root)} 안의 폴더만 고를 수 있습니다.`);
    const [first] = relative(this.root, real).split(sep);
    if (first.startsWith('.') || first === 'Library') throw new FolderError('프로그램 설정이 들어 있는 폴더는 고를 수 없습니다.');
    if (real.split(sep).includes('.git')) throw new FolderError('.git 폴더는 고를 수 없습니다.');
    return real;
  }

  describe() {
    const { folder, recentFolders } = this.options.settings;
    const view = (path: string) => ({ path, name: basename(path), short: short(path) });
    return {
      current: folder && isFolder(folder) ? view(folder) : undefined,
      recent: recentFolders.filter((path) => isFolder(path)).map(view),
    };
  }

  list(path: string) {
    const wanted = path ? expandHome(path) : this.options.settings.folder || this.root;
    const real = isFolder(wanted) ? realpathSync(wanted) : this.root;
    const at = real === this.root || real.startsWith(this.root + sep) ? real : this.root;
    let problem = '';
    try {
      this.check(at);
    } catch (error) {
      problem = (error as Error).message;
    }
    return {
      path: at,
      short: short(at),
      parent: at === this.root ? '' : dirname(at),
      problem,
      folders: subfolders(at).map((name) => ({ name, path: join(at, name), git: existsSync(join(at, name, '.git')) })),
    };
  }

  /** 빈 값이면 폴더를 쓰지 않는다. */
  choose(path: string) {
    const { settings, dataDir } = this.options;
    const folder = path ? this.check(path) : '';
    settings.folder = folder;
    if (folder) settings.recentFolders = [folder, ...settings.recentFolders.filter((item) => item !== folder)].slice(0, 6);
    saveSettings(dataDir, { folder, recentFolders: settings.recentFolders });
    return this.describe();
  }
}

export const short = (path: string) => (path === homedir() || path.startsWith(homedir() + sep) ? `~${path.slice(homedir().length)}` : path);

/** 폴더 안에 있는 git 저장소. 계획 에이전트가 어디를 볼지 정하는 데 쓴다. */
export function findRepos(folder: string, depth = 3): string[] {
  const found: string[] = [];
  const visit = (path: string, left: number) => {
    if (path !== folder && existsSync(join(path, '.git'))) found.push(relative(folder, path));
    if (left > 0 && found.length < 100) for (const name of subfolders(path)) visit(join(path, name), left - 1);
  };
  visit(folder, depth);
  return found.slice(0, 100);
}

/** 파일이 있는 폴더부터 위로 올라가며 적용되는 규칙 파일을 찾는다. 바깥 규칙이 앞에 온다. */
export function ruleFiles(folder: string, paths: string[]): string[] {
  const directories = new Set<string>();
  for (const start of [folder, ...paths.map((path) => dirname(join(folder, path)))]) {
    for (let at = start; at !== dirname(at) && at !== homedir(); at = dirname(at)) directories.add(at);
  }
  return [...directories]
    .sort((a, b) => a.length - b.length)
    .flatMap((directory) => ['CLAUDE.md', 'AGENTS.md'].map((name) => join(directory, name)))
    .filter((file) => existsSync(file));
}

/** 이 파일들이 들어 있는 저장소와 지금 브랜치. 원본을 고치므로 승인 전에 보여준다. */
export async function findPlaces(folder: string, paths: string[]): Promise<FolderPlace[]> {
  const tops = new Set<string>();
  for (const path of paths) {
    let at = dirname(join(folder, path));
    while (!existsSync(join(at, '.git')) && at !== dirname(at)) at = dirname(at);
    if (at !== dirname(at)) tops.add(at);
  }
  return Promise.all(
    [...tops].map(async (top) => {
      const [branch, status] = await Promise.all([
        git(top, ['branch', '--show-current'], { quiet: true }),
        git(top, ['--no-optional-locks', 'status', '--porcelain'], { quiet: true }),
      ]);
      return { path: relative(folder, top) || basename(top), branch: branch.trim(), dirty: status.split('\n').filter(Boolean).length };
    }),
  );
}

/** 이 폴더에서 고쳐도 되는 파일인지 확인하고 정리한 경로를 돌려준다. */
export function editablePath(folder: string, path: string): { path: string } | { problem: string } {
  const clean = safePath(path);
  if (!clean) return { problem: '폴더 밖이거나 고칠 수 없는 경로입니다' };
  if (isSecret(clean)) return { problem: '비밀 정보가 들어 있는 파일이라 직접 고쳐야 합니다' };
  try {
    const stat = lstatSync(insideWorktree(folder, clean), { throwIfNoEntry: false });
    if (stat?.isSymbolicLink()) return { problem: '다른 파일을 가리키는 링크입니다' };
    if (stat && !stat.isFile()) return { problem: '파일이 아니라 폴더입니다' };
    if (stat && stat.size > MAX_BACKUP) return { problem: '파일이 너무 커서 원본을 보관할 수 없습니다' };
  } catch {
    return { problem: '폴더 밖을 가리키는 경로입니다' };
  }
  return { path: clean };
}

/** 파일이 없으면 빈 문자열 */
function fingerprint(path: string): string {
  return existsSync(path) ? createHash('sha256').update(readFileSync(path)).digest('hex') : '';
}

/** 이 작업의 파일이 지금 어떤 상태인지. 대소문자만 다른 이름도 고치면 적힌 이름 그대로 있을 때만 있는 것으로 본다. */
function stateOf(run: Run, path: string, others: string[] = (run.files ?? []).map((file) => file.path)): string {
  const target = join(run.folder!, path);
  return others.some((other) => isCaseTwin(other, path)) && !hasExactName(target) ? '' : fingerprint(target);
}

const backupDir = (runDir: string) => join(runDir, 'originals');

/** 고칠 수 있는 파일의 원본을 처음 한 번만 보관한다. */
export function keepOriginals(run: Run, runDir: string, paths: Iterable<string>): void {
  const files = (run.files ??= []);
  mkdirSync(backupDir(runDir), { recursive: true, mode: 0o700 });
  const wanted = [...paths];
  const known = [...files.map((file) => file.path), ...wanted];
  for (const path of wanted) {
    const kept = files.find((file) => file.path === path);
    if (kept) {
      expectEdits(run, runDir, [kept]);
      continue;
    }
    insideWorktree(run.folder!, path);
    const now = stateOf(run, path, known);
    files.push({ path, number: backUp(run, runDir, path, now), before: now });
  }
}

/** 지금 내용을 보관하고 보관한 번호를 돌려준다. */
function backUp(run: Run, runDir: string, path: string, now: string): number {
  const number = Math.max(0, ...run.files!.flatMap((file) => [file.number, file.mine?.number ?? 0])) + 1;
  if (now) copyFileSync(insideWorktree(run.folder!, path), join(backupDir(runDir), String(number)));
  return number;
}

/** 앱이 이 파일들을 다시 고치기 직전에 부른다. 앱이 마지막으로 고친 뒤 사용자가 손댔으면 그 내용으로 되돌릴 수 있게 보관한다. */
export function expectEdits(run: Run, runDir: string, files: FolderFile[] = run.files ?? []): void {
  for (const file of files) {
    const now = stateOf(run, file.path);
    if (file.after !== undefined && file.after !== now) file.mine = { number: backUp(run, runDir, file.path, now), hash: now };
    file.after = undefined;
  }
}

/** 앱이 덮어쓰거나 지울 파일의 지금 내용을 따로 남기고 그 폴더를 돌려준다. 앱이 고치는 도중에 사용자가 저장한 내용은 구분할 수 없어서다. */
export function putAside(runDir: string, root: string, paths: string[]): string {
  const directory = join(runDir, 'kept', new Date().toISOString().replace(/[:.]/g, '-'));
  for (const path of paths) {
    const stat = lstatSync(join(root, path), { throwIfNoEntry: false });
    if (!stat?.isFile() || stat.size > MAX_BACKUP) continue;
    mkdirSync(dirname(join(directory, path)), { recursive: true, mode: 0o700 });
    copyFileSync(join(root, path), join(directory, path));
  }
  return existsSync(directory) ? short(directory) : '';
}

/**
 * 앱이 고친 뒤의 상태를 적어 둔다. 되돌릴 때 사용자가 손댔는지 구분하는 기준이다.
 * busy는 아직 고치는 중인 파일이다. 이번에 고칠 수 있던 파일(expectEdits가 비워 둔 것)만 적는다. 나머지까지 적으면 사용자의 수정을 앱의 수정으로 착각한다.
 */
export function recordEdits(run: Run, busy: (string | undefined)[] = []): void {
  for (const file of run.files ?? []) if (!busy.includes(file.path)) file.after ??= stateOf(run, file.path);
}

export const changedFiles = (run: Run): FolderFile[] => (run.files ?? []).filter((file) => stateOf(run, file.path) !== file.before);

/** 화면에 보여줄 고친 파일. 기록만 보므로 파일을 다시 읽지 않는다. */
export const editedFiles = (run: Run) =>
  (run.files ?? []).filter((file) => file.after !== undefined && file.after !== file.before).map((file) => ({ path: file.path, action: !file.before ? 'create' : !file.after ? 'delete' : 'modify' }));

/** 이 작업이 고친 파일을 원본으로 되돌린다. 그 뒤에 사용자가 손댄 파일은 그대로 두고 알려준다. */
export function restoreOriginals(run: Run, runDir: string): { restored: string[]; skipped: string[]; kept: string } {
  const restored: string[] = [];
  const skipped: string[] = [];
  const kept = putAside(runDir, run.folder!, changedFiles(run).filter((file) => stateOf(run, file.path)).map((file) => file.path));
  // 이름의 대소문자만 바꿨다면 새 이름을 먼저 지워야 원본을 옛 이름으로 돌려놓을 수 있다.
  const original = (file: FolderFile) => file.mine ?? { number: file.number, hash: file.before };
  for (const file of changedFiles(run).sort((a, b) => Number(Boolean(original(a).hash)) - Number(Boolean(original(b).hash)))) {
    const target = insideWorktree(run.folder!, file.path);
    const { number, hash } = original(file);
    const taken = !file.after && existsSync(target);
    if (file.mixed || taken || file.after === hash || file.after !== stateOf(run, file.path) || lstatSync(target, { throwIfNoEntry: false })?.isSymbolicLink()) {
      skipped.push(file.path);
      continue;
    }
    if (hash) {
      mkdirSync(dirname(target), { recursive: true });
      copyFileSync(join(backupDir(runDir), String(number)), target);
    } else rmSync(target);
    restored.push(file.path);
  }
  run.files = (run.files ?? []).filter((file) => skipped.includes(file.path));
  return { restored, skipped: run.files.map((file) => file.path), kept };
}

/** 원본과 지금 파일을 비교한다. git 저장소가 아니어도 된다. */
export async function folderDiff(run: Run, runDir: string): Promise<string> {
  const parts = await Promise.all(
    changedFiles(run).map(async ({ path, number, before }) => {
      const now = join(run.folder!, path);
      const there = stateOf(run, path) !== '';
      const text = await compare(before ? join(backupDir(runDir), String(number)) : '/dev/null', there ? now : '/dev/null');
      const body = text.slice(Math.max(0, text.search(/^(@@|Binary files )/m)));
      const kind = !before ? 'new file\n' : there ? '' : 'deleted file\n';
      return `diff --git a/${path} b/${path}\n${kind}${body.startsWith('Binary') ? '글자로 볼 수 없는 파일입니다.\n' : body.startsWith('@@') ? body : ''}`;
    }),
  );
  return parts.length ? `# 저장소: ${basename(run.folder!)}\n${parts.join('')}` : '';
}

function compare(before: string, after: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const args = ['diff', '--no-index', '--no-ext-diff', '--no-textconv', '--no-color', '--', before, after];
    execFile('git', args, { cwd: '/', env: cleanEnv(), maxBuffer: 256 * 1024 * 1024 }, (error, stdout, stderr) => {
      // 다른 점이 있으면 종료 코드가 1이다.
      if (error && error.code !== 1) reject(new Error(`변경 내용을 비교하지 못했습니다. ${stderr.trim().slice(0, 300)}`));
      else resolve(stdout);
    });
  });
}

/** 등록된 저장소 안의 파일만 골라 저장소별로 묶는다. 이런 저장소만 검증 명령을 안다. */
export function byRepo(folder: string, paths: string[], repos: RepoConfig[]): { repo: RepoConfig; root: string; files: string[] }[] {
  return repos.flatMap((repo) => {
    if (!existsSync(repo.path)) return [];
    const root = realpathSync(repo.path);
    const files = paths.map((path) => join(folder, path)).filter((path) => path.startsWith(root + sep)).map((path) => relative(root, path));
    return files.length ? [{ repo, root, files }] : [];
  });
}
