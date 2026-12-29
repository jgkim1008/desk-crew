import { existsSync, lstatSync, mkdirSync, readdirSync, realpathSync, renameSync, rmSync, rmdirSync, unlinkSync } from 'node:fs';
import { homedir } from 'node:os';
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

/**
 * 원본의 위치로 적은 비밀 파일 규칙을 저장소 복사본에서도 통하게 한다.
 * 이름만 적은 규칙은 어디서나 통하므로 그대로 둔다.
 */
export function rulesInCopies(rules: string[], copies: { original: string; copy: string }[]): string[] {
  const moved = rules.flatMap((rule) => {
    const path = rule.startsWith('~/') ? join(homedir(), rule.slice(2)) : rule;
    if (!path.includes('/')) return [];
    return copies.flatMap(({ original, copy }) => {
      if (path.startsWith('/')) {
        // `//`로 시작하는 것도 전체 경로다.
        const full = path.replace(/^\/+/, '/');
        return full.startsWith(`${original}/`) ? [copy + full.slice(original.length)] : [];
      }
      const inside = path.replace(/^\.\//, '');
      const name = `${basename(original)}/`;
      return [join(copy, inside), ...(inside.startsWith(name) ? [join(copy, inside.slice(name.length))] : [])];
    });
  });
  return [...new Set([...rules, ...moved])];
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

/** 디스크에 적힌 그대로의 경로. 한글 이름은 자모가 나뉜 형태로 저장돼 있을 수 있어, 글자를 그대로 비교하는 샌드박스에는 이것을 넘긴다. */
export function onDisk(root: string, path: string): string {
  let at = root;
  for (const part of path.split('/')) {
    const names = existsSync(at) ? readdirSync(at) : [];
    at = join(at, names.includes(part) ? part : names.find((name) => name.normalize('NFC') === part.normalize('NFC')) ?? part);
  }
  return at;
}

/** 폴더 안의 링크를 지운다. 링크가 가리키는 파일은 건드리지 않는다. 지운 링크를 돌려준다. */
export function dropLinks(path: string): string[] {
  const state = lstatSync(path, { throwIfNoEntry: false });
  if (state?.isSymbolicLink()) {
    unlinkSync(path);
    return [path];
  }
  return state?.isDirectory() ? readdirSync(path).flatMap((name) => dropLinks(join(path, name))) : [];
}

/** 파일을 넣을 폴더를 미리 만든다. 돌려준 함수를 부르면 끝까지 빈 폴더만 다시 지운다. */
export function makeParents(files: string[]): () => void {
  const made = files.flatMap((file) => mkdirSync(dirname(file), { recursive: true }) ?? []);
  const tidy = (folder: string): void => {
    if (!existsSync(folder)) return;
    for (const item of readdirSync(folder, { withFileTypes: true })) if (item.isDirectory()) tidy(join(folder, item.name));
    if (!readdirSync(folder).length) rmdirSync(folder);
  };
  return () => made.forEach(tidy);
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
