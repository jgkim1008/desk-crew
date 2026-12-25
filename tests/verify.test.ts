import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { cleanEnv } from '../src/process.ts';
import type { RepoState } from '../src/types.ts';
import { check, ensureBaseline, errorLines, expandCommands } from '../src/verify.ts';
import { makeRepo, temporary, write } from './helpers.ts';

test('바뀐 모듈만 검증하고 예외 모듈은 따로 정한 명령을 쓴다', () => {
  const root = temporary('verify');
  const repo = makeRepo(root, 'api', {
    verify: ['t :{module}:test', 't :app:compileJava'],
    modulePattern: '^(app|domain|core)',
    moduleVerify: { app: ['t :app:compileTestJava'] },
  });
  const expand = (files: string[]) => expandCommands(repo, 'verify', files);
  assert.deepEqual(expand(['domain-item/src/A.java', 'app/src/B.java', 'docs/x.md']), [
    't :app:compileTestJava',
    't :domain-item:test',
    't :app:compileJava',
  ]);
  assert.deepEqual(expand(['core;rm/x', 'README.md']), ['t :app:compileJava']);
});

test('원래 깨져 있던 오류는 빼고 새 오류만 실패로 본다', async () => {
  const root = temporary('verify');
  const worktree = join(root, 'ws', 'web');
  write(worktree, 'errors.txt', 'a.ts(10,2): error TS1: old\n');
  const state = { id: 'web', worktree, baseSha: 'abc' } as RepoState;
  const context = { workspace: join(root, 'ws'), dataDir: join(root, 'data'), env: cleanEnv(), timeoutMs: 10_000 };
  const command = 'cat errors.txt; exit 1';
  await ensureBaseline(state, [command], context, () => {});
  write(worktree, 'errors.txt', 'a.ts(99,2): error TS1: old\n');
  assert.equal((await check(state, command, context)).result.newFailure, false);
  write(worktree, 'errors.txt', 'a.ts(10,2): error TS1: old\n'.repeat(2));
  assert.equal((await check(state, command, context)).result.newFailure, true, '같은 모양의 오류가 늘어도 새 실패다');
  write(worktree, 'errors.txt', '');
  assert.equal((await check(state, command, context)).result.newFailure, true, '이유 없이 실패하면 새 실패다');
  assert.equal((await check(state, 'no-such-command', context)).missing, true);
  write(worktree, 'errors.txt', 'a.ts(10,2): error TS1: old\nb.ts(1,1): error TS2: new\n');
  const failed = await check(state, command, context);
  assert.equal(failed.result.newFailure, true);
  assert.match(failed.result.tail, /새로 생긴 오류\]\nb\.ts/);
});

test('오류 줄은 색과 숫자를 지우고 비교한다', () => {
  assert.deepEqual(errorLines('\u001b[31mFAIL\u001b[0m a 12ms\nok\nFAIL a 99ms'), ['FAIL a #ms', 'FAIL a #ms']);
});
