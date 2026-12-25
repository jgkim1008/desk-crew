import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { loadSettings, parseRepos } from '../src/config.ts';
import { Store } from '../src/store.ts';
import type { Run } from '../src/types.ts';

const base = { id: 'web', path: '/r/web', trunk: 'master', verify: ['pnpm test'] };

test('기준 브랜치가 없으면 추측하지 않고 실패한다', () => {
  assert.throws(() => parseRepos([{ ...base, trunk: '' }], '/'), /trunk/);
});

test('검증 명령이 없으면 이유를 요구한다', () => {
  assert.throws(() => parseRepos([{ ...base, verify: [] }], '/'), /noVerifyReason/);
  const [repo] = parseRepos([{ ...base, verify: [], noVerifyReason: '직접 빌드 필요' }], '/');
  assert.equal(repo.noVerifyReason, '직접 빌드 필요');
});

test('id가 겹치거나 경로로 쓰일 수 있으면 거절한다', () => {
  assert.throws(() => parseRepos([base, base], '/'), /겹칩니다/);
  assert.throws(() => parseRepos([{ ...base, id: '../x' }], '/'), /id/);
});

test('설정 파일은 빠진 값을 기본값으로 채운다', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ap-config-'));
  writeFileSync(join(dir, 'settings.json'), '{"jira":{"email":"a@b.c"}}');
  const settings = loadSettings(dir);
  assert.equal(settings.jira.email, 'a@b.c');
  assert.match(settings.jira.jql, /currentUser/);
});

test('기록은 다시 켜도 남고 깨진 기록은 건너뛴다', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ap-store-'));
  const store = new Store(dir);
  store.save({ id: 'r1', createdAt: '2026-01-01', stage: 'plan' } as Run);
  store.log(store.get('r1')!, 'tool', 'a.ts 읽는 중');
  store.save({ id: 'r2', createdAt: '2026-01-02' } as Run);
  writeFileSync(join(store.runDir('r2'), 'run.json'), '{깨짐');
  const reopened = new Store(dir);
  assert.deepEqual(reopened.all().map((run) => run.id), ['r1']);
  assert.equal(reopened.activities('r1')[0].text, 'a.ts 읽는 중');
});
