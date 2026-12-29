import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { DEFAULT_SETTINGS } from '../src/config.ts';
import { Connection, ConnectionError } from '../src/connection.ts';
import type { ClaudeStatus } from '../src/connection.ts';
import { createDemoRepos, createDemoSessions, DemoTickets, FAKE_CLAUDE } from '../src/demo/demo.ts';
import { lineupOf } from '../src/lineup.ts';
import { Llms, terminalScript } from '../src/llms.ts';
import { Pipeline } from '../src/pipeline.ts';
import { cleanEnv } from '../src/process.ts';
import { saveGuide } from '../src/rules.ts';
import { Folders } from '../src/folder.ts';
import { InstallerError } from '../src/installer.ts';
import { createApp } from '../src/server.ts';
import { Sessions } from '../src/sessions.ts';
import { Setup } from '../src/setup.ts';
import { Store } from '../src/store.ts';
import { temporary } from './helpers.ts';

const root = temporary('server');
const dataDir = join(root, 'data');
mkdirSync(join(dataDir, 'repos'), { recursive: true });
const repos = createDemoRepos(root);
// 연습용 지난 대화가 가리키는 폴더
symlinkSync(join(root, 'demo-web'), join(dataDir, 'repos', 'demo-web'));
const tickets = new DemoTickets();
const store = new Store(dataDir);
const pipeline = new Pipeline({ store, settings: DEFAULT_SETTINGS, repos, tickets, dataDir, env: cleanEnv(), claudeBinary: FAKE_CLAUDE });
let savedToken = '';
const connection = new Connection({
  dataDir: join(root, 'real'),
  live: () => undefined,
  repos: () => repos,
  reposFile: join(root, 'repos.json'),
  tokens: { read: async () => savedToken, write: async (token) => void (savedToken = token) },
  claude: async () => ({ ok: true, message: '' }),
});
const folders = new Folders({ dataDir, settings: structuredClone(DEFAULT_SETTINGS), root });
const sessions = new Sessions(createDemoSessions(dataDir), join(dataDir, 'sessions.json'));
let claude: ClaudeStatus = { ok: false, missing: true, message: '' };
const logins = join(root, 'logins');
const setup = new Setup({
  git: async () => true,
  claude: async () => claude,
  commands: { tools: ['/usr/bin/true'], claude: ['/bin/sh', '-c', 'sleep 0.5; echo 연결 안 됨 >&2; exit 7'], login: ['/bin/sh', '-c', `echo x >> ${logins}; exec sleep 30`] },
});
let savedKey = '';
const opened: string[] = [];
let codex = { installed: false, ready: false };
const llms = new Llms({
  keys: { read: async () => savedKey, write: async (key) => void (savedKey = key) },
  shellKey: async () => '',
  terminal: async (script) => void opened.push(script),
  checkKey: async (key) => { if (key.startsWith('bad')) throw new ConnectionError('받아 주지 않았습니다.'); },
  claude: async () => ({ ok: true, message: '' }),
  codex: async () => codex,
  antigravity: async () => ({ installed: false, ready: false }),
  geminiBinary: process.execPath,
});
let installer = async () => ({ file: join(root, '설치.dmg'), size: 1000 });
const revealed: string[] = [];
const server = createApp({
  folders, sessions, store, pipeline, tickets, repos, dataDir, demo: true, connection, llms, setup,
  makeInstaller: () => installer(),
  reveal: (file) => void revealed.push(file),
});
let port = 0;

before(async () => {
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  port = (server.address() as AddressInfo).port;
});
after(async () => {
  await pipeline.shutdown();
  server.closeAllConnections();
  server.close();
});

function send(method: string, path: string, headers: Record<string, string> = {}, body = ''): Promise<{ status: number; text: string; headers: any }> {
  return new Promise((resolve, reject) => {
    const call = request({ host: '127.0.0.1', port, method, path, headers: { Host: `127.0.0.1:${port}`, ...headers } }, (response) => {
      let text = '';
      response.setEncoding('utf8').on('data', (chunk) => (text += chunk)).on('end', () => resolve({ status: response.statusCode!, text, headers: response.headers }));
    });
    call.on('error', reject);
    call.end(body);
  });
}
const own = () => ({ Origin: `http://127.0.0.1:${port}`, 'Content-Type': 'application/json', 'X-Autopilot': '1' });

test('다른 주소나 다른 사이트에서 온 요청은 막는다', async () => {
  assert.equal((await send('GET', '/api/state', { Host: 'evil.example' })).status, 403);
  const body = '{"ticket":"DEMO-1"}';
  assert.equal((await send('POST', '/api/runs', { ...own(), Origin: 'http://localhost:8080' }, body)).status, 403);
  assert.equal((await send('POST', '/api/runs', { ...own(), Origin: '' }, body)).status, 403);
  assert.equal((await send('POST', '/api/runs', { ...own(), 'Content-Type': 'text/plain' }, body)).status, 403);
  const { 'X-Autopilot': _, ...withoutHeader } = own();
  assert.equal((await send('POST', '/api/runs', withoutHeader, body)).status, 403);
  assert.equal(store.all().length, 0);
});

test('폴더 밖 파일과 모르는 동작은 404다', async () => {
  for (const path of ['/..%2f..%2fpackage.json', '/%2e%2e/package.json', '/characters/..%2fsettings.json', '/api/runs/none']) {
    assert.equal((await send('GET', path)).status, 404, path);
  }
  const page = await send('GET', '/theme/yard.webp');
  assert.equal(page.status, 200);
  assert.match(page.headers['content-security-policy'], /frame-ancestors 'none'/);
});

test('작업을 시작하고 상태를 읽는다', async () => {
  assert.equal((await send('POST', '/api/runs', own(), '{"ticket":"../x"}')).status, 409);
  const { id } = JSON.parse((await send('POST', '/api/runs', own(), '{"ticket":"DEMO-4"}')).text);
  await pipeline.idle();
  const state = JSON.parse((await send('GET', '/api/state')).text);
  assert.equal(state.runs[0].id, id);
  assert.equal(state.runs[0].status, 'done');
  assert.equal((await send('POST', `/api/runs/${id}/constructor`, own(), '{}')).status, 404);
  assert.equal((await send('GET', `/api/runs/${id}/outputs/..%2frun.json`)).status, 404);
});

test('일하는 방식을 고르면 저장하고, 모르는 값은 거절한다', async () => {
  const flow = async () => JSON.parse((await send('GET', '/api/state')).text).flow;
  assert.equal(await flow(), 'fixed');
  assert.equal((await send('POST', '/api/flow', own(), JSON.stringify({ flow: 'flexible' }))).status, 200);
  assert.deepEqual([await flow(), JSON.parse(readFileSync(join(dataDir, 'settings.json'), 'utf8')).flow], ['flexible', 'flexible']);
  assert.equal((await send('POST', '/api/flow', own(), JSON.stringify({ flow: 'x' }))).status, 409);
  await send('POST', '/api/flow', own(), JSON.stringify({ flow: 'fixed' }));
});

test('쓰기로 한 LLM과 단계마다 맡은 LLM을 알려주고, 설정을 바꾸면 열린 화면에도 보낸다', async () => {
  const { lineup } = JSON.parse((await send('GET', '/api/state')).text);
  assert.deepEqual([lineup.llms, lineup.stages.plan], [['claude'], 'claude']);
  const agents = [{ id: 'my-1', name: '꺼 둔 것', job: 'review' as const, model: 'gemini', effort: '', on: false }];
  const mixed = lineupOf({ ...DEFAULT_SETTINGS, models: { ...DEFAULT_SETTINGS.models, implement: 'antigravity' }, together: { analyze: ['codex:x'], review: [] }, agents });
  assert.deepEqual([mixed.llms, mixed.stages.implement, mixed.stages.verify, mixed.stages.commit], [['claude', 'codex', 'antigravity'], 'antigravity', 'antigravity', 'antigravity']);
  const told = await new Promise<string>((resolve, reject) => {
    const watching = request({ host: '127.0.0.1', port, path: '/api/events', headers: { Host: `127.0.0.1:${port}` } }, (response) => {
      let text = '';
      response.on('data', (chunk) => {
        text += chunk;
        if (text.includes('event: lineup')) { resolve(text); watching.destroy(); }
      });
      DEFAULT_SETTINGS.advisors = ['codex'];
      store.emit('settings');
    });
    watching.on('error', reject).end();
  }).finally(() => { DEFAULT_SETTINGS.advisors = []; });
  assert.match(told, /"llms":\["claude","codex"\]/);
});

test('캐릭터는 PNG만 받는다', async () => {
  assert.equal((await send('POST', '/api/characters/plan', own(), JSON.stringify({ png: 'PHN2Zz4=' }))).status, 400);
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]).toString('base64');
  const saved = JSON.parse((await send('POST', '/api/characters/plan', own(), JSON.stringify({ png, mode: 'sheet' }))).text);
  assert.equal(saved.plan.mode, 'sheet');
  assert.equal((await send('GET', saved.plan.src)).status, 200);
  assert.deepEqual(JSON.parse((await send('POST', '/api/characters/plan/reset', own(), '{}')).text), {});
});

test('지침은 정해진 파일만, 비우지 않고, 그 사이 바뀌지 않았을 때만 고친다', async () => {
  const save = (agent: string, body: object) => send('POST', `/api/guides/${agent}`, own(), JSON.stringify(body));
  const { guides } = JSON.parse((await send('GET', '/api/agents')).text);
  const before = guides.plan[0].edit.source;
  assert.equal((await save('verify', { text: 'x', before: '' })).status, 409);
  assert.equal((await save('..%2F..', { text: 'x', before: '' })).status, 409);
  assert.equal((await save('plan', { text: '  \n', before })).status, 409);
  assert.match((await save('plan', { text: '새 지침', before: '옛 내용' })).text, /다른 곳에서 바뀌어/);
  assert.equal(JSON.parse((await send('GET', '/api/agents')).text).guides.plan[0].edit.source, before);

  const file = join(root, 'guide.md');
  writeFileSync(file, '처음\n');
  saveGuide('plan', '# 새 지침\r\n내용\n\n', '처음\n', file);
  assert.equal(readFileSync(file, 'utf8'), '# 새 지침\n내용\n');
});

test('폴더를 골라 할 일을 시작하고, 고를 수 없는 폴더는 거절한다', async () => {
  const post = (path: string, body: object) => send('POST', `/api/${path}`, own(), JSON.stringify(body));
  assert.equal((await post('runs', { request: '고쳐줘' })).status, 400);
  assert.equal((await post('runs', { request: '고쳐줘', folder: '/etc' })).status, 409);
  assert.equal((await post('folders/choose', { path: root })).status, 409);
  const listed = JSON.parse((await post('folders/list', { path: root })).text);
  assert.ok(listed.folders.some((item: any) => item.name === 'demo-web' && item.git) && listed.problem && !listed.parent);
  const chosen = JSON.parse((await post('folders/choose', { path: join(root, 'demo-web') })).text);
  assert.equal(chosen.current.name, 'demo-web');
  const { id } = JSON.parse((await post('runs', { request: '설명해줘 [demo:answer]', folder: chosen.current.path })).text);
  await pipeline.idle();
  const run = JSON.parse((await send('GET', '/api/state')).text).runs.find((item: any) => item.id === id);
  assert.match(run.answer, /연습용 답/);
});

test('지난 대화를 제목과 연관 티켓으로 보여주고, 이어서 말하면 사본에 쓴다', async () => {
  const read = async (path: string) => JSON.parse((await send('GET', `/api/${path}`)).text);
  const post = (path: string, body: object) => send('POST', `/api/${path}`, own(), JSON.stringify(body));
  const [talk] = await read('sessions');
  assert.deepEqual([talk.title, talk.tickets], ['상세 페이지 문구 검토', ['DEMO-1']]);
  assert.match((await read(`sessions/${talk.id}`)).turns[1].answer, /두 가지/);
  assert.equal((await read(`sessions/${talk.id}/1`)).more, true);

  const { id } = JSON.parse((await post('runs', { from: talk.id, request: 'UTF-8 파일도 있어?' })).text);
  await pipeline.idle();
  const run = (await read('state')).runs.find((item: any) => item.id === id);
  assert.deepEqual([run.status, run.ticket.summary, run.tickets], ['done', talk.title, ['DEMO-1']], run.message);
  assert.equal(store.get(id)!.planSessionId, `${talk.id}-copy`);
  const listed = async () => (await read('sessions')).find((item: any) => item.id === talk.id);
  assert.equal((await listed()).run, id, '이어 쓰는 작업과 대화 하나로 묶는다');
  assert.equal((await post(`runs/${id}/say`, { text: 'DEMO-2도 봐줘' })).status, 200);
  await pipeline.idle();
  assert.deepEqual(store.get(id)!.tickets, ['DEMO-2', 'DEMO-1']);

  // 원래 대화가 그대로면 하던 대화를 잇고, 늘었으면 거기까지 다시 이어받는다. 새 작업은 만들지 않는다.
  const sayAgain = async () => {
    Object.assign(store.get(id)!, { planSessionId: 'before', sessions: { plan: 'before' } });
    assert.equal(JSON.parse((await post('runs', { from: talk.id, request: '이어서 물어볼게?' })).text).id, id);
    await pipeline.idle();
    return store.get(id)!.planSessionId;
  };
  assert.equal(await sayAgain(), 'before');
  const file = join(dataDir, 'claude-projects', 'demo', `${talk.id}.jsonl`);
  appendFileSync(file, `${JSON.stringify({ type: 'user', timestamp: '2099-01-01T00:00:00.000Z', message: { role: 'user', content: 'Claude 앱에서 더 한 말' } })}\n`);
  assert.equal(await sayAgain(), `${talk.id}-copy`);
  assert.deepEqual(store.get(id)!.oldSessions, ['before']);
  assert.equal(await sayAgain(), 'before', '이미 읽은 데까지는 다시 이어받지 않는다');
  await post(`runs/${id}/discard`, {});
  assert.equal((await listed()).run, undefined);

  assert.equal((await post('runs', { from: 'none', request: '안녕?' })).status, 404);
  assert.equal((await post(`sessions/${talk.id}/open`, {})).status, 409);
  assert.equal((await post('sessions/none/open', {})).status, 404);
});

test('티켓 내용을 보여주고, 번호가 아닌 것은 거절한다', async () => {
  assert.match(JSON.parse((await send('GET', '/api/tickets/DEMO-1')).text).description, /안내 문구/);
  assert.equal((await send('GET', '/api/tickets/..%2F..')).status, 400);
  assert.equal((await send('GET', '/ticket-images/..%2f..%2fsettings.json')).status, 404);
});

test('명령어 목록을 주고, 없는 명령어는 글로 넘기지 않고 알린다', async () => {
  const call = async (path: string, body: unknown) => {
    const { status, text } = await send('POST', `/api/${path}`, own(), JSON.stringify(body));
    return { status, data: JSON.parse(text) };
  };
  const folder = join(root, 'demo-web');
  const { data: commands } = await call('commands', { folder });
  assert.ok(commands.some((command: any) => command.name === 'compact'));
  const count = store.all().length;
  const refused = await call('runs', { folder, request: '/없는것 x' });
  assert.equal(refused.status, 200, '이름이 아니면 보통 글이다');
  const unknown = await call('runs', { folder, request: '/nothing' });
  assert.deepEqual([unknown.status, store.all().length], [409, count + 1]);
  assert.match(unknown.data.error, /쓸 수 없습니다/);
  const { data: started } = await call('runs', { folder, request: '/simplify' });
  while (!store.get(started.id)!.asking) await new Promise((done) => setTimeout(done, 10));
  const { asking } = store.get(started.id)!;
  assert.equal((await call(`runs/${started.id}/answer`, { ask: 'x', allow: true })).status, 409);
  assert.equal((await call(`runs/${started.id}/answer`, { ask: asking!.id, allow: 'true' })).status, 200);
  while ([undefined, asking!.id].includes(store.get(started.id)!.asking?.id)) await new Promise((done) => setTimeout(done, 10));
  assert.ok(!readFileSync(join(folder, 'src/page.txt'), 'utf8').startsWith('짧게'), 'true가 아니면 거절로 본다');
  await call(`runs/${started.id}/cancel`, {});
});

test('설치 파일을 만들면 Finder에서 보여주고, 만들지 못하면 이유를 알린다', async () => {
  const made = await send('POST', '/api/installer', own(), '{}');
  assert.equal(made.status, 200, made.text);
  assert.equal(JSON.parse(made.text).size, 1000);
  assert.deepEqual(revealed, [join(root, '설치.dmg')]);
  installer = async () => { throw new InstallerError('만들지 못했습니다.'); };
  const failed = await send('POST', '/api/installer', own(), '{}');
  assert.equal(failed.status, 409);
  assert.match(failed.text, /만들지 못했습니다/);
  assert.equal(revealed.length, 1);
});

test('LLM 연결: 정해 둔 로그인 명령만 터미널에서 열고, Gemini 키는 확인한 뒤에만 저장한다', async () => {
  const look = async (id: string) => JSON.parse((await send('GET', `/api/llms/${id}`)).text);
  const post = (id: string, body = {}) => send('POST', `/api/llms/${id}`, own(), JSON.stringify(body));
  assert.equal((await send('POST', '/api/llms/codex', { ...own(), Origin: 'http://evil.example' }, '{}')).status, 403);
  assert.equal((await post('other')).status, 404);
  assert.equal(opened.length, 0);

  assert.deepEqual(await look('codex'), { installed: false, ready: false });
  assert.equal((await post('codex')).status, 200);
  assert.match(opened[0], /codex[^]*codex login/);
  assert.match(opened[0], /brew install/);
  codex = { installed: true, ready: false };
  await post('codex');
  assert.doesNotMatch(opened[1], /brew install/, '설치돼 있으면 로그인만 한다');
  await post('claude');
  assert.match(opened[2], /claude auth login/);
  await post('antigravity');
  assert.match(opened[3], /antigravity\.google\/cli\/install\.sh[^]*agy login/);

  assert.equal((await post('gemini')).status, 409);
  assert.deepEqual(await look('gemini'), { installed: true, ready: false, saved: false });
  for (const key of ['짧음', `bad${'x'.repeat(30)}`, `"; rm ${'x'.repeat(30)}`]) assert.equal((await post('gemini', { key })).status, 409);
  assert.equal(savedKey, '');
  const answer = await post('gemini', { key: ` ${'k'.repeat(39)}\n` });
  assert.deepEqual([answer.status, savedKey, JSON.parse(answer.text)], [200, 'k'.repeat(39), { installed: true, ready: true, saved: true }]);
  assert.equal(await llms.geminiKey(), savedKey);
  assert.equal(opened.length, 4);
});

test('터미널에서 실행할 글은 앱과 같은 환경에서 돌고, 실패하면 알려준다', () => {
  const home = temporary("ll'm");
  const run = (code: number) => {
    writeFileSync(join(home, 'codex'), `#!/bin/bash\necho "$@ [$CODEX_HOME] [$HOME]"\nexit ${code}\n`, { mode: 0o755 });
    const file = join(home, 'login.command');
    writeFileSync(file, terminalScript('codex', false, { HOME: home, PATH: `${home}:/usr/bin:/bin` }), { mode: 0o700 });
    const { stdout } = spawnSync(file, [], { env: { HOME: home, PATH: '/usr/bin:/bin', CODEX_HOME: '/다른 곳', TERM: 'dumb' }, encoding: 'utf8' });
    assert.equal(existsSync(file), false, '실행한 파일은 남기지 않는다');
    return stdout;
  };
  const good = run(0);
  assert.ok(good.includes(`login [] [${home}]`), good);
  assert.match(good, /다 됐습니다/);
  const bad = run(1);
  assert.match(bad, /로그인을 끝내지 못했습니다/);
  assert.doesNotMatch(bad, /다 됐습니다/);
});

test('준비 안내: 없는 것을 알려주고, 실패는 그 단계에만 남기고, 로그인은 다시 시작할 수 있다', async () => {
  const look = async () => JSON.parse((await send('GET', '/api/setup')).text);
  const start = (step: string, again = false) => send('POST', `/api/setup/${step}`, own(), JSON.stringify({ again }));
  const wait = async (until: (state: { running?: string }) => boolean) => {
    for (let tries = 0; tries < 150; tries += 1) {
      const state = await look();
      if (until(state)) return state;
      await new Promise((done) => setTimeout(done, 20));
    }
    throw new Error('기다리던 상태가 되지 않았습니다.');
  };
  const starts = () => readFileSync(logins, 'utf8').trim().split('\n').length;
  assert.deepEqual(await look(), { tools: true, claude: false, login: false, unknown: '' });
  assert.equal((await start('format-disk')).status, 404);
  assert.equal((await send('POST', '/api/setup/claude', { ...own(), Origin: 'http://evil.example' }, '{}')).status, 403);

  // 설치가 끝나기 전에 실행 파일이 먼저 생겨도 로그인으로 넘어가지 않는다.
  assert.equal((await start('claude')).status, 200);
  claude = { ok: false, message: '' };
  const installing = await look();
  assert.deepEqual([installing.claude, installing.running], [false, 'claude']);
  assert.equal((await start('login')).status, 409, '시작하지 못했으면 알린다');
  const failed = await wait((state) => !state.running);
  assert.equal(failed.problem.step, 'claude');
  assert.match(failed.problem.message, /설치하지 못했습니다.*연결 안 됨/);

  assert.equal((await start('login')).status, 200);
  assert.deepEqual(await look(), { tools: true, claude: true, login: false, unknown: '', running: 'login' });
  await start('login');
  await new Promise((done) => setTimeout(done, 200));
  assert.equal(starts(), 1, '두 번 눌러도 한 번만 실행한다');
  await start('login', true);
  await new Promise((done) => setTimeout(done, 200));
  assert.deepEqual([(await look()).running, (await look()).problem, starts()], ['login', undefined, 2], '먼저 하던 로그인이 끝나도 새 로그인은 계속한다');
  await setup.stop();
  assert.equal((await look()).running, undefined);

  claude = { ok: false, unknown: true, message: '확인 못 함' };
  assert.equal((await look()).unknown, '확인 못 함');
});
