import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, test } from 'node:test';
import { DEFAULT_SETTINGS, loadSettings } from '../src/config.ts';
import { Connection, keychain, siteOrigin } from '../src/connection.ts';
import { temporary } from './helpers.ts';

const original = globalThis.fetch;
afterEach(() => (globalThis.fetch = original));
const token = 'ATATT3x_test-token=0123ABCD';
const input = { email: 'me@example.com', site: 'example', token, runtimeEnv: '' };

function setUp(jiraStatus = 200) {
  const urls: string[] = [];
  globalThis.fetch = (async (url: string) => {
    urls.push(String(url));
    if (String(url).endsWith('/_edge/tenant_info')) return new Response('{"cloudId":"cloud-1"}');
    return new Response('{"issues":[{"key":"AB-1","fields":{}}]}', { status: jiraStatus });
  }) as typeof fetch;
  let saved = '';
  const dataDir = join(temporary('connection'), 'real');
  const live = { settings: structuredClone(DEFAULT_SETTINGS), env: {} };
  const tokens = { read: async () => saved, write: async (next: string) => void (saved = next) };
  const connection = new Connection({ dataDir, live: () => live, reposFile: '/repos.json', repos: () => [], tokens, claude: async () => ({ ok: true, message: '' }) });
  return { connection, dataDir, live, urls, saved: () => saved };
}

test('Jira 주소를 맞추고 다른 사이트는 거절한다', () => {
  for (const site of ['example', 'example.atlassian.net', 'https://example.atlassian.net/browse/AB-1']) assert.equal(siteOrigin(site), 'https://example.atlassian.net');
  for (const site of ['', 'evil.example', 'https://atlassian.net.evil.example', 'https://a.b.atlassian.net', 'http://127.0.0.1']) assert.throws(() => siteOrigin(site), /주소를 확인/);
});

test('접속에 성공하면 저장하고 바로 적용한다', async () => {
  const { connection, dataDir, live, saved, urls } = setUp();
  assert.equal(await connection.ready(), false);
  assert.deepEqual(await connection.connect(input), { tickets: 1 });
  assert.equal(saved(), token);
  assert.equal(live.settings.jira.cloudId, 'cloud-1');
  assert.equal(await connection.ready(), true);
  const file = join(dataDir, 'settings.json');
  assert.doesNotMatch(readFileSync(file, 'utf8'), /ATATT/, '토큰은 설정 파일에 남지 않는다');
  assert.doesNotMatch(JSON.stringify(await connection.describe()), /ATATT/, '토큰은 화면으로 돌려주지 않는다');
  assert.ok(urls.every((url) => /^https:\/\/(example\.atlassian\.net|api\.atlassian\.com)\//.test(url)));

  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), usageStopAt: 0.5 }));
  await connection.connect({ ...input, token: '' });
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).usageStopAt, 0.5, '다른 설정은 그대로 둔다');
  assert.equal(saved(), token, '토큰을 비워 두면 저장된 것을 쓴다');
});

test('접속에 실패하면 아무것도 저장하지 않는다', async () => {
  const { connection, dataDir, live, saved } = setUp(401);
  await assert.rejects(connection.connect(input), /토큰이 만료/);
  await assert.rejects(connection.connect({ ...input, token: 'a" ; delete-keychain "' }), /토큰 형식/);
  assert.equal(saved(), '');
  assert.equal(live.settings.jira.email, '');
  assert.equal(existsSync(join(dataDir, 'settings.json')), false);
});

test('에이전트마다 고른 모델과 노력을 저장하고 바로 적용한다', () => {
  const { connection, dataDir, live } = setUp();
  connection.choose('plan', 'opus', 'xhigh');
  assert.deepEqual([live.settings.models.plan, live.settings.efforts.plan, live.settings.models.review], ['opus', 'xhigh', 'sonnet']);
  assert.equal(loadSettings(dataDir).efforts.plan, 'xhigh');
  assert.equal(DEFAULT_SETTINGS.models.plan, 'sonnet');
  connection.choose('analyze', 'gemini:pro', '');
  connection.choose('plan', 'codex:gpt-6-luna', '');
  connection.choose('review', 'gemini:flash-lite', 'high');
  connection.choose('review', 'codex:gpt-6-luna', 'high');
  assert.equal(loadSettings(dataDir).models.review, 'codex:gpt-6-luna');
  for (const [stage, model, effort] of [['commit', 'opus', ''], ['plan', '--mcp-config', ''], ['plan', 'opus', 'ultra'], ['plan', '', '']]) {
    assert.throws(() => connection.choose(stage, model, effort));
  }
});

test('함께 고민할 AI는 회사마다 하나씩 저장하고, 비우면 자동으로 받지 않는다', () => {
  const { connection, dataDir, live } = setUp();
  assert.deepEqual([live.settings.advisors, live.settings.autoAdvise], [[], false]);
  connection.chooseAdvisors(['codex', 'gemini:flash'], true);
  assert.deepEqual([loadSettings(dataDir).advisors, live.settings.autoAdvise], [['codex', 'gemini:flash'], true]);
  for (const wrong of [['opus'], ['codex', 'codex:gpt-6-luna'], ['codex --x'], 'codex', [1]]) assert.throws(() => connection.chooseAdvisors(wrong, true));
  assert.deepEqual(connection.chooseAdvisors([], true), { advisors: [], autoAdvise: false });
});

test('검증 에이전트는 비워 둘 수 있고, 분석과 리뷰를 함께 볼 AI를 저장한다', () => {
  const { connection, dataDir, live } = setUp();
  assert.equal(live.settings.models.verify, '');
  connection.choose('verify', 'codex', '');
  connection.choose('implement', 'gemini:pro', '');
  assert.deepEqual([loadSettings(dataDir).models.verify, live.settings.models.implement], ['codex', 'gemini:pro']);
  connection.choose('verify', '', '');
  connection.chooseTogether('review', ['codex', 'gemini']);
  connection.chooseTogether('analyze', ['codex']);
  assert.deepEqual([live.settings.models.verify, loadSettings(dataDir).together], ['', { analyze: ['codex'], review: ['codex', 'gemini'] }]);
  assert.throws(() => connection.chooseTogether('implement', ['codex']));
  assert.throws(() => connection.chooseTogether('review', ['opus']));
});

test('에이전트를 만들고 고치고 지운다', () => {
  const { connection, dataDir, live } = setUp();
  const input = { id: '', name: ' 보안  점검 ', job: 'review', model: 'codex', effort: '', on: true, guide: '# 보안\n권한을 봅니다.', before: '' };
  const { saved, crew } = connection.saveAgent(input);
  assert.deepEqual([crew.length, crew[0].name, crew[0].guide], [1, '보안 점검', '# 보안\n권한을 봅니다.\n']);
  const file = join(dataDir, 'agents', saved, 'AGENTS.md');
  assert.equal(readFileSync(file, 'utf8'), crew[0].guide);
  assert.deepEqual(live.settings.agents, [{ id: saved, name: '보안 점검', job: 'review', model: 'codex', effort: '', on: true }]);
  for (const wrong of [{ name: '보안 점검' }, { name: 'codex' }, { name: '' }, { name: '다른', job: 'push' }, { name: '다른', guide: ' ' }, { name: '다른', model: '--x' }, { name: '다른', id: '../x' }]) assert.throws(() => connection.saveAgent({ ...input, ...wrong }));
  assert.throws(() => connection.saveAgent({ ...input, id: saved, before: '옛 내용' }), /다른 곳에서/);
  connection.saveAgent({ ...input, id: saved, on: false, before: crew[0].guide, guide: '새 지침' });
  assert.deepEqual([loadSettings(dataDir).agents[0].on, readFileSync(file, 'utf8')], [false, '새 지침\n']);
  assert.deepEqual([connection.removeAgent(saved).crew, existsSync(file)], [[], false]);
  assert.throws(() => connection.removeAgent(saved));
});

test('키체인에 저장한 토큰을 다시 읽는다', async (context) => {
  const service = `desk-crew-test-${process.pid}`;
  context.after(() => execFileSync('/usr/bin/security', ['delete-generic-password', '-s', service], { stdio: 'ignore' }));
  const store = keychain(service);
  assert.equal(await store.read(), '');
  await store.write(token);
  await store.write(`${token}2`);
  assert.equal(await store.read(), `${token}2`);
});
