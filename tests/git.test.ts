import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import * as git from '../src/git.ts';
import { applyFileOperations, runsCode, safePath, unplannedFiles } from '../src/guard.ts';
import type { Plan } from '../src/types.ts';
import { makeRepo, sh, temporary, write } from './helpers.ts';

test('최신 원격 trunk에서 갈라지고 upstream과 원래 폴더를 건드리지 않는다', async () => {
  const root = temporary('git');
  const repo = makeRepo(root, 'web');
  write(join(root, 'web-origin'), 'src/new.txt', 'remote\n');
  sh(join(root, 'web-origin'), 'add', '-A');
  sh(join(root, 'web-origin'), 'commit', '-qm', 'newer');
  const worktree = join(root, 'wt', 'web');
  const base = await git.createWorktree(repo, worktree);
  assert.equal(base, sh(join(root, 'web-origin'), 'rev-parse', 'master'));
  assert.equal(sh(repo.path, 'branch', '--list', 'T-*'), '');
  const branch = await git.startBranch(repo, worktree, 'T-1-fix');
  assert.equal(branch, 'T-1-fix');
  assert.equal(await git.git(worktree, ['rev-parse', '--abbrev-ref', '@{u}'], { quiet: true }), '');
  assert.equal(sh(repo.path, 'branch', '--show-current'), 'my-work');
  git.assertWorktree(repo, worktree);
});

test('원격에만 있는 같은 이름의 브랜치와도 겹치지 않게 이름을 바꾼다', async () => {
  const root = temporary('git');
  const repo = makeRepo(root, 'web');
  sh(join(root, 'web-origin'), 'branch', 'T-1-fix');
  sh(join(root, 'web-origin'), 'branch', 'feature/T-1-한글');
  sh(join(root, 'web-origin'), 'branch', 'T-12-other');
  sh(repo.path, 'fetch', '-q');
  assert.deepEqual(await git.findTicketBranches(repo.path, 'T-1'), ['T-1-fix', 'feature/T-1-한글']);
  const worktree = join(root, 'wt', 'web');
  await git.createWorktree(repo, worktree);
  assert.equal(await git.startBranch(repo, worktree, 'T-1-fix'), 'T-1-fix-2');
});

test('diff와 커밋에 새 파일이 들어가고 고른 파일만 커밋된다', async () => {
  const root = temporary('git');
  const repo = makeRepo(root, 'web');
  const worktree = join(root, 'wt', 'web');
  const base = await git.createWorktree(repo, worktree);
  await git.startBranch(repo, worktree, 'T-1');
  write(worktree, 'src/한글 파일.txt', 'new\n');
  write(worktree, 'src/a.txt', 'two\n');
  write(worktree, 'ignored/x', 'x');
  assert.deepEqual((await git.changedFiles(worktree)).sort(), ['src/a.txt', 'src/한글 파일.txt'].sort());
  assert.match(await git.diffFrom(worktree, base), /한글 파일/);
  assert.equal(sh(worktree, 'diff', '--cached', '--name-only'), '');
  await git.commitFiles(worktree, ['src/한글 파일.txt'], 'T-1 제목\n\n본문');
  assert.deepEqual(await git.changedFiles(worktree), ['src/a.txt']);
  assert.equal(sh(worktree, 'log', '-1', '--format=%s'), 'T-1 제목');
});

test('중단된 수정은 저장한 시점으로 되돌리고 무시 파일은 남긴다', async () => {
  const root = temporary('git');
  const repo = makeRepo(root, 'web');
  const worktree = join(root, 'wt', 'web');
  await git.createWorktree(repo, worktree);
  write(worktree, 'src/kept.txt', 'kept\n');
  write(worktree, 'ignored/node', 'cache');
  const tree = await git.snapshot(worktree);
  write(worktree, 'src/partial.txt', 'partial');
  write(worktree, 'src/kept.txt', 'broken');
  rmSync(join(worktree, 'src/a.txt'));
  await git.restore(worktree, tree);
  assert.equal(existsSync(join(worktree, 'src/partial.txt')), false);
  assert.equal(readFileSync(join(worktree, 'src/kept.txt'), 'utf8'), 'kept\n');
  assert.equal(existsSync(join(worktree, 'src/a.txt')), true);
  assert.equal(existsSync(join(worktree, 'ignored/node')), true);
  assert.deepEqual(await git.changedFiles(worktree), ['src/kept.txt']);
});

test('원래 폴더에 변경이 있으면 브랜치를 바꾸지 않고, 깨끗하면 연다', async () => {
  const root = temporary('git');
  const repo = makeRepo(root, 'web');
  const worktree = join(root, 'wt', 'web');
  await git.createWorktree(repo, worktree);
  await git.startBranch(repo, worktree, 'T-1');
  write(repo.path, 'src/a.txt', '작업 중');
  await assert.rejects(git.assertCanSwitch(repo, 'T-1'), /커밋하지 않은 변경/);
  sh(repo.path, 'checkout', '-q', '--', '.');
  write(repo.path, '.git/index.lock', '');
  await assert.rejects(git.assertCanSwitch(repo, 'T-1'), /git 작업이 진행 중/);
  rmSync(join(repo.path, '.git/index.lock'));
  sh(repo.path, 'switch', '-q', '--detach');
  sh(repo.path, 'commit', '-q', '--allow-empty', '-m', '떠 있는 커밋');
  await assert.rejects(git.assertCanSwitch(repo, 'T-1'), /어느 브랜치에도 없는 커밋/);
  sh(repo.path, 'switch', '-q', 'my-work');
  await git.assertCanSwitch(repo, 'T-1');
  await git.removeWorktree(repo, worktree, false);
  await git.switchCheckout(repo, 'T-1');
  assert.equal(sh(repo.path, 'branch', '--show-current'), 'T-1');
  await assert.rejects(git.reattachWorktree(repo, worktree, 'T-1', ''), /열려 있습니다/);
  sh(repo.path, 'switch', '-q', 'my-work');
  await git.reattachWorktree(repo, worktree, 'T-1', '');
  assert.equal(sh(worktree, 'branch', '--show-current'), 'T-1');
});

test('이름의 대소문자만 바꿔도 바뀐 파일로 보고 커밋하며, 저장한 시점으로 되돌린다', async () => {
  const root = temporary('git');
  const repo = makeRepo(root, 'web');
  const worktree = join(root, 'wt', 'web');
  await git.createWorktree(repo, worktree);
  await git.startBranch(repo, worktree, 'T-1');
  const start = await git.snapshot(worktree);
  renameSync(join(worktree, 'src/a.txt'), join(worktree, 'src/A.txt'));
  write(worktree, 'src/new.txt', '새 파일');
  const files = await git.changedFiles(worktree);
  assert.deepEqual(files, ['src/A.txt', 'src/a.txt', 'src/new.txt']);
  const renamed = await git.snapshot(worktree);
  await git.restore(worktree, start);
  assert.deepEqual(await git.changedFiles(worktree), []);
  assert.deepEqual(readdirSync(join(worktree, 'src')), ['a.txt', 'old.txt']);
  await git.restore(worktree, renamed);
  assert.equal(await git.snapshot(worktree), renamed);
  // 계획에 없던 이름 변경만 되돌리고, 그 파일의 내용은 그대로 둔다.
  await git.revertFiles(worktree, ['src/A.txt']);
  assert.deepEqual(readdirSync(join(worktree, 'src')), ['a.txt', 'new.txt', 'old.txt']);
  await git.restore(worktree, renamed);
  await git.commitFiles(worktree, files, 'T-1 이름 변경');
  assert.deepEqual(sh(worktree, 'show', '--name-status', '--format=', '--no-renames').split('\n'), ['A\tsrc/A.txt', 'D\tsrc/a.txt', 'A\tsrc/new.txt']);
  assert.equal(sh(worktree, 'status', '--porcelain'), '');
});

test('git 연결 파일이 바뀌면 거절한다', async () => {
  const root = temporary('git');
  const repo = makeRepo(root, 'web');
  const worktree = join(root, 'wt', 'web');
  await git.createWorktree(repo, worktree);
  writeFileSync(join(worktree, '.git'), 'gitdir: /tmp/evil');
  assert.throws(() => git.assertWorktree(repo, worktree), /예상과 다릅니다/);
  const other = join(root, 'wt', 'other');
  await git.createWorktree(repo, other);
  writeFileSync(join(worktree, '.git'), readFileSync(join(other, '.git')));
  assert.throws(() => git.assertWorktree(repo, worktree), /예상과 다릅니다/, '같은 저장소의 다른 작업 폴더도 안 된다');
});

test('계획 밖 파일은 되돌리고, 무시되는 파일을 구분하고, 사용자가 더한 커밋은 지우지 않는다', async () => {
  const root = temporary('git');
  const repo = makeRepo(root, 'web');
  const worktree = join(root, 'wt', 'web');
  const base = await git.createWorktree(repo, worktree);
  await git.startBranch(repo, worktree, 'T-1');
  write(worktree, 'src/a.txt', '바뀜');
  write(worktree, 'src/new.txt', '새 파일');
  await git.revertFiles(worktree, ['src/a.txt', 'src/new.txt']);
  assert.deepEqual(await git.changedFiles(worktree), []);
  assert.deepEqual(await git.ignoredFiles(worktree, ['src/a.txt', 'ignored/x']), ['ignored/x']);
  sh(worktree, 'commit', '-q', '--allow-empty', '-m', '사용자 커밋');
  await git.removeWorktree(repo, worktree, true);
  assert.equal(await git.deleteBranch(repo, 'T-1', base, []), false);
  assert.equal(await git.deleteBranch(repo, 'T-1', base, [sh(repo.path, 'rev-parse', 'T-1')]), true);
  assert.equal(await git.deleteBranch(repo, 'T-1', base, []), true, '이미 없으면 지운 것으로 본다');
});

test('경로 검사와 계획 밖 파일 찾기', () => {
  assert.equal(safePath('../x'), undefined);
  assert.equal(safePath('/etc/passwd'), undefined);
  assert.equal(safePath('a/../../b'), undefined);
  assert.equal(safePath('.git/config'), undefined);
  assert.equal(safePath('./src/a.ts'), 'src/a.ts');
  assert.equal(runsCode('vitest.config.ts'), true);
  assert.equal(runsCode('app/build.gradle'), true);
  assert.equal(runsCode('src/config.ts'), false);
  const plan = { changes: [{ repo: 'web', path: 'src/a.txt', action: 'rename', to: 'src/b.txt', why: '' }] } as unknown as Plan;
  assert.deepEqual(unplannedFiles(plan, 'web', ['src/a.txt', 'src/b.txt', 'x.sh', 'ok.md'], ['web/ok.md']), ['x.sh']);
  assert.deepEqual(unplannedFiles(plan, 'api', ['src/a.txt'], []), ['src/a.txt']);
});

test('삭제와 이동은 계획에 있고 폴더 안일 때만 한다', () => {
  const root = temporary('ops');
  const outside = temporary('outside');
  write(root, 'src/a.txt', 'a');
  write(root, 'src/keep.txt', 'k');
  write(outside, 'victim.txt', 'v');
  symlinkSync(outside, join(root, 'link'));
  const rejected = applyFileOperations(root, new Set(['src/a.txt', 'lib/b.txt']), {
    deletes: ['src/keep.txt', '../x'],
    renames: [{ from: 'src/a.txt', to: 'lib/b.txt' }],
  });
  assert.deepEqual(rejected, ['src/keep.txt', '../x']);
  assert.equal(readFileSync(join(root, 'lib/b.txt'), 'utf8'), 'a');
  // 대소문자만 다른 이름은 macOS에서 같은 파일이다. 이동을 삭제와 새 파일로 나눠 내기도 한다.
  const names = () => readdirSync(join(root, 'case'));
  write(root, 'case/button.txt', 'b');
  const both = new Set(['case/button.txt', 'case/Button.txt']);
  for (let again = 0; again < 2; again += 1) applyFileOperations(root, both, { deletes: [], renames: [{ from: 'case/button.txt', to: 'case/Button.txt' }] });
  assert.deepEqual(names(), ['Button.txt']);
  applyFileOperations(root, both, { deletes: ['case/Button.txt'], renames: [] });
  assert.deepEqual(names(), ['button.txt']);
  assert.equal(readFileSync(join(root, 'case/button.txt'), 'utf8'), 'b');
  applyFileOperations(root, new Set(['case/button.txt']), { deletes: ['case/button.txt'], renames: [] });
  assert.deepEqual(names(), []);
  assert.throws(() => applyFileOperations(root, new Set(['link/victim.txt']), { deletes: ['link/victim.txt'], renames: [] }), /밖을/);
  assert.equal(existsSync(join(outside, 'victim.txt')), true);
});
