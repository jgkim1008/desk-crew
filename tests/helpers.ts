import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { parseRepos } from '../src/config.ts';
import type { RepoConfig } from '../src/types.ts';

export const temporary = (name: string) => realpathSync(mkdtempSync(join(tmpdir(), `ap-${name}-`)));

export const sh = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, encoding: 'utf8' }).trim();

export function write(root: string, path: string, content: string): void {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), content);
}

/** 원격과 그 clone을 만든다. clone은 사용자가 작업 중인 다른 브랜치에 있다. */
export function makeRepo(root: string, id: string, extra: Record<string, unknown> = {}): RepoConfig {
  const origin = join(root, `${id}-origin`);
  const path = join(root, id);
  mkdirSync(origin, { recursive: true });
  sh(origin, 'init', '-q', '-b', 'master');
  write(origin, 'src/a.txt', 'one\n');
  write(origin, 'src/old.txt', 'old\n');
  write(origin, '.gitignore', 'ignored/\n');
  write(origin, 'CLAUDE.md', `# ${id} 규칙\n`);
  sh(origin, 'add', '-A');
  sh(origin, 'commit', '-qm', 'init');
  sh(root, 'clone', '-q', origin, path);
  sh(path, 'config', 'user.name', 't');
  sh(path, 'config', 'user.email', 't@t');
  sh(path, 'switch', '-qc', 'my-work');
  return parseRepos([{ id, path, trunk: 'master', verify: ['! grep -rq BROKEN src'], ...extra }], root)[0];
}
