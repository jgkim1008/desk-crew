import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { loginPath } from '../src/installed.ts';
import { cleanEnv } from '../src/process.ts';
import type { Run } from '../src/types.ts';
import { temporary } from './helpers.ts';

const MAIN = fileURLToPath(new URL('../src/main.ts', import.meta.url));

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address() as AddressInfo;
  await new Promise((done) => server.close(done));
  return port;
}

async function until<T>(find: () => T | Promise<T>): Promise<NonNullable<T>> {
  for (let waited = 0; waited < 20_000; waited += 50) {
    const found = await find();
    if (found) return found;
    await new Promise((done) => setTimeout(done, 50));
  }
  throw new Error('기다리던 일이 일어나지 않았습니다');
}

// npm으로 켜면 Ctrl+C 한 번이 두 번 전달되고, 터미널 창을 닫으면 SIGHUP이 온다.
for (const signals of [['SIGINT', 'SIGINT'], ['SIGHUP']] as NodeJS.Signals[][]) {
  test(`고치는 중에 ${signals.join(', ')}를 받으면 Claude를 끝내고 고친 기록을 남긴다`, async () => {
    const home = temporary('main');
    const dataDir = join(home, '.desk-crew-demo');
    const port = await freePort();
    mkdirSync(dataDir);
    writeFileSync(join(dataDir, 'settings.json'), JSON.stringify({ port: port - 1 }), { mode: 0o600 });
    const child = spawn(process.execPath, [MAIN, '--demo', '--no-open'], { env: { ...cleanEnv(), HOME: home }, stdio: 'ignore' });
    const exited = new Promise((done) => child.once('exit', done));
    try {
      const call = async (path: string, body?: object) => {
        const response = await fetch(`http://127.0.0.1:${port}/api/${path}`, body && { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Autopilot': '1', Origin: `http://127.0.0.1:${port}` }, body: JSON.stringify(body) });
        assert.ok(response.ok, await response.clone().text());
        return response.json() as Promise<any>;
      };
      await until(() => call('state').catch(() => undefined));
      const folder = join(dataDir, 'repos/demo-web');
      const { id } = await call('runs', { folder, request: '바꿔줘 [demo:hang-edit]' });
      const file = join(dataDir, 'runs', id, 'run.json');
      const saved = (): Run => JSON.parse(readFileSync(file, 'utf8'));
      await until(() => saved().status === 'awaiting_approval');
      await call(`runs/${id}/approve`, { planVersion: 1, answers: {} });
      await until(() => existsSync(join(folder, 'src/added.txt')));
      const { pid } = saved().active!;
      for (const signal of signals) child.kill(signal);
      assert.equal(await exited, 0);
      assert.equal(saved().status, 'interrupted');
      assert.ok(saved().files!.every((item) => item.after !== undefined), '되돌릴 때 쓸 기록이 남는다');
      assert.throws(() => process.kill(pid, 0), 'Claude가 남지 않는다');
    } finally {
      child.kill('SIGKILL');
    }
  });
}

test('설치한 앱은 저장소 목록 없이 켜지고, 고친 지침을 앱 밖에 두고, 창이 꺼지면 함께 끝난다', async () => {
  const home = temporary('installed');
  const dataDir = join(home, '.desk-crew');
  const port = await freePort();
  mkdirSync(dataDir);
  writeFileSync(join(dataDir, 'settings.json'), JSON.stringify({ port }), { mode: 0o600 });
  const inside = fileURLToPath(new URL('../agents/plan/AGENTS.md', import.meta.url));
  const original = readFileSync(inside, 'utf8');
  // 이름을 바꾸기 전의 앱에서 고쳐 둔 지침이 이어진다.
  const before = '# 예전에 고친 지침\n';
  mkdirSync(join(dataDir, 'agents/plan'), { recursive: true });
  writeFileSync(join(dataDir, 'agents/plan/CLAUDE.md'), before);
  const child = spawn(process.execPath, [MAIN, '--no-open'], { env: { ...cleanEnv(), HOME: home, DESK_CREW_APP: '/Applications/없는 앱.app' }, stdio: ['pipe', 'ignore', 'ignore'] });
  const exited = new Promise((done) => child.once('exit', done));
  try {
    const at = `http://127.0.0.1:${port}`;
    const state = await until(() => fetch(`${at}/api/state`).then((response) => response.json() as any).catch(() => undefined));
    assert.deepEqual(state.repos, []);
    const saved = await fetch(`${at}/api/guides/plan`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Autopilot': '1', Origin: at }, body: JSON.stringify({ text: '# 고친 지침', before }) });
    assert.equal(saved.status, 200, await saved.clone().text());
    assert.equal(readFileSync(inside, 'utf8'), original, '앱 안의 파일은 그대로다');
    assert.equal(readFileSync(join(dataDir, 'agents/plan/AGENTS.md'), 'utf8'), '# 고친 지침\n');
    assert.equal(((await saved.json()) as any).guides.plan[0].text, '# 고친 지침');
    child.stdin!.end();
    assert.equal(await exited, 0);
  } finally {
    child.kill('SIGKILL');
  }
});

test('설치한 앱은 저장소 목록이 잘못돼도 켜지고 이유를 알려준다', async () => {
  const home = temporary('installed-repos');
  const dataDir = join(home, '.desk-crew');
  const port = await freePort();
  mkdirSync(dataDir);
  writeFileSync(join(dataDir, 'settings.json'), JSON.stringify({ port }), { mode: 0o600 });
  writeFileSync(join(dataDir, 'repos.json'), JSON.stringify([{ id: 'gone', path: '/없는/폴더', trunk: 'main', noVerifyReason: '없음' }]));
  // 알림이 사용자의 화면에 뜨지 않게 연습 모드로 켠다. 연결 창은 연습 모드에서도 실제 저장소 목록을 보여준다.
  mkdirSync(`${dataDir}-demo`);
  writeFileSync(join(`${dataDir}-demo`, 'settings.json'), JSON.stringify({ port: port - 1 }), { mode: 0o600 });
  const child = spawn(process.execPath, [MAIN, '--demo', '--no-open'], { env: { ...cleanEnv(), HOME: home, DESK_CREW_APP: '/Applications/없는 앱.app' }, stdio: ['pipe', 'ignore', 'ignore'] });
  try {
    const found = await until(() => fetch(`http://127.0.0.1:${port}/api/connections`).then((response) => response.json() as any).catch(() => undefined));
    assert.deepEqual(found.repos, []);
    assert.match(found.reposProblem, /gone: git 저장소가 없습니다/);
  } finally {
    child.kill('SIGKILL');
  }
});

test('Finder로 켜도 로그인 셸의 PATH를 쓰고, 셸이 다른 글을 섞어 보내거나 실패해도 흔한 위치를 쓴다', () => {
  const shell = join(temporary('shell'), 'shell');
  writeFileSync(shell, '#!/bin/sh\necho 반갑습니다\nPATH=/내/도구:/usr/bin\neval "$2"\n');
  chmodSync(shell, 0o755);
  const found = loginPath(shell).split(':');
  assert.equal(found[0], '/내/도구');
  assert.equal(found.filter((path) => path === '/usr/bin').length, 1);
  // 답한 뒤에 셸이 끝나지 않아도 받은 답은 쓴다.
  writeFileSync(shell, '#!/bin/sh\ntrap "" TERM\nPATH=/늦은/도구:/usr/bin\neval "$2"\nwhile :; do sleep 1; done\n');
  assert.equal(loginPath(shell, 1000).split(':')[0], '/늦은/도구');
  assert.ok(loginPath('/없는/셸').split(':').includes('/usr/bin'));
});
