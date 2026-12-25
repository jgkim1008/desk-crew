import { lstatSync, existsSync, mkdirSync, readdirSync, realpathSync, renameSync, rmSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, normalize, sep } from 'node:path';
import type { Plan } from './types.ts';

/** 저장소 안의 상대 경로만 돌려준다. 밖을 가리키면 undefined. */
export function safePath(path: string): string | undefined {
  if (!path || isAbsolute(path) || path.includes('\0')) return undefined;
  const clean = normalize(path).replace(/^\.\//, '').replace(/\/$/, '');
  if (clean === '.' || clean === '..' || clean.startsWith(`..${sep}`)) return undefined;
  if (clean.split(sep).some((part) => part.toLowerCase() === '.git')) return undefined;
  return clean;
}

/** 검증이나 설치 때 실행되는 설정·스크립트. 승인 화면에서 따로 표시한다. */
export function runsCode(path: string): boolean {
  const name = path.split('/').at(-1) ?? '';
  return (
    /^(package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|\.npmrc|\.pnpmfile\.c?js|pom\.xml|gradlew|mvnw|gradle\.properties|Makefile)$/.test(name) ||
    /\.(gradle|gradle\.kts|sh)$/.test(name) ||
    /\.config\.[cm]?[jt]s$/.test(name) ||
    /^\.(eslintrc|prettierrc|babelrc)(\.c?js)?$/.test(name) ||
    /(^|\/)(\.claude|\.husky|\.github|gradle|buildSrc|\.mvn)\//.test(path)
  );
}

export function allowedPaths(plan: Plan, repo: string, accepted: string[]): Set<string> {
  const allowed = new Set<string>();
  for (const change of plan.changes) {
    if (change.repo !== repo) continue;
    for (const path of [change.path, change.to]) {
      const clean = path && safePath(path);
      if (clean) allowed.add(clean.normalize('NFC'));
    }
  }
  for (const entry of accepted) if (entry.startsWith(`${repo}/`)) allowed.add(entry.slice(repo.length + 1).normalize('NFC'));
  return allowed;
}

export function unplannedFiles(plan: Plan, repo: string, changed: string[], accepted: string[]): string[] {
  const allowed = allowedPaths(plan, repo, accepted);
  return changed.filter((path) => !allowed.has(path.normalize('NFC')));
}

/** 부모 폴더가 심볼릭 링크로 밖을 가리키는 경우까지 확인한다. */
export function insideWorktree(worktree: string, path: string): string {
  const target = join(worktree, path);
  let parent = dirname(target);
  while (!existsSync(parent)) parent = dirname(parent);
  const root = realpathSync(worktree);
  const real = realpathSync(parent);
  if (real !== root && !real.startsWith(root + sep)) throw new Error(`작업 폴더 밖을 가리키는 경로입니다: ${path}`);
  return target;
}

/** 대소문자만 다른 이름인지. macOS 디스크는 이런 두 이름을 같은 파일로 본다. */
export const isCaseTwin = (a: string, b: string) => {
  const [one, two] = [a.normalize('NFC'), b.normalize('NFC')];
  return one !== two && one.toLowerCase() === two.toLowerCase();
};

/** 디스크에 적힌 이름이 대소문자까지 이 이름 그대로인지 */
export function hasExactName(path: string): boolean {
  const name = basename(path).normalize('NFC');
  return existsSync(dirname(path)) && readdirSync(dirname(path)).some((item) => item.normalize('NFC') === name);
}

const isSameFile = (a: string, b: string) => existsSync(a) && existsSync(b) && realpathSync.native(a) === realpathSync.native(b);

/** Claude가 목록으로 낸 삭제·이동을 계획과 대조한 뒤 앱이 실행한다. 거절한 항목을 돌려준다. */
export function applyFileOperations(
  worktree: string,
  allowed: Set<string>,
  operations: { deletes: string[]; renames: { from: string; to: string }[] },
): string[] {
  const rejected: string[] = [];
  const check = (path: string) => {
    const clean = safePath(path);
    return clean && allowed.has(clean.normalize('NFC')) ? clean : undefined;
  };
  for (const { from, to } of operations.renames) {
    const source = check(from);
    const target = check(to);
    if (!source || !target) {
      rejected.push(`${from} → ${to}`);
      continue;
    }
    const sourcePath = insideWorktree(worktree, source);
    const targetPath = insideWorktree(worktree, target);
    // Claude가 새 파일을 이미 써 두었으면 원본만 지운다.
    if (!existsSync(sourcePath)) continue;
    if (isSameFile(sourcePath, targetPath)) {
      if (!hasExactName(targetPath)) renameSync(sourcePath, targetPath);
      // 폴더 이름의 대소문자는 파일을 옮겨서 바꿀 수 없다.
      if (!realpathSync.native(targetPath).normalize('NFC').endsWith(target.normalize('NFC'))) rejected.push(`${from} → ${to}`);
    } else if (existsSync(targetPath)) rmSync(sourcePath);
    else {
      mkdirSync(dirname(targetPath), { recursive: true });
      renameSync(sourcePath, targetPath);
    }
  }
  for (const path of operations.deletes) {
    const clean = check(path);
    if (!clean) {
      rejected.push(path);
      continue;
    }
    const target = insideWorktree(worktree, clean);
    // 이름의 대소문자만 바꾸는 일을 새 파일과 삭제로 나눠 낸 것이면 지우지 않고 이름을 바꾼다.
    const twin = [...allowed].find((other) => isCaseTwin(other, clean) && !operations.deletes.includes(other) && isSameFile(join(worktree, other), target));
    if (twin) {
      if (!hasExactName(join(worktree, twin))) renameSync(target, join(worktree, twin));
      continue;
    }
    if (existsSync(target) && !lstatSync(target).isDirectory()) rmSync(target);
  }
  return rejected;
}
