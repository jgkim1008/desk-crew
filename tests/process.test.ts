import assert from 'node:assert/strict';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { cleanEnv, killOrphan, processStart, runProcess } from '../src/process.ts';
import { sandboxProfile } from '../src/sandbox.ts';

const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'ap-process-')));
const shell = (script: string, extra = {}) =>
  runProcess({ command: '/bin/bash', args: ['-c', script], cwd, env: cleanEnv(), timeoutMs: 10_000, ...extra });

test('허용하지 않은 환경변수는 자식에게 넘기지 않는다', async () => {
  const env = cleanEnv({ HOME: '/h', PATH: '/bin', MY_API_KEY: 'x' });
  assert.deepEqual(Object.keys(env).sort(), ['HOME', 'LANG', 'PATH']);
});

test('시간을 넘기면 손자 프로세스까지 끝낸다', async () => {
  const result = await shell('(sleep 1.5; touch leaked) & sleep 9', { timeoutMs: 200 });
  assert.equal(result.killed, 'timeout');
  await new Promise((done) => setTimeout(done, 1800));
  assert.equal(existsSync(join(cwd, 'leaked')), false);
});

test('뒤에 남은 프로세스가 있어도 명령이 끝나면 바로 끝난다', async () => {
  const result = await shell('sleep 9 & echo done');
  assert.equal(result.code, 0);
  assert.equal(result.output, 'done\n');
  assert.ok(result.seconds < 3);
});

test('줄 단위로 전달하고 취소할 수 있다', async () => {
  const lines: string[] = [];
  const controller = new AbortController();
  const result = await shell('echo a; echo b; sleep 9', {
    signal: controller.signal,
    onLine: (line: string) => {
      lines.push(line);
      if (line === 'b') controller.abort();
    },
  });
  assert.deepEqual(lines, ['a', 'b']);
  assert.equal(result.killed, 'cancelled');
});

test('시작 시각이 다른 PID는 건드리지 않는다', async () => {
  let pid = 0;
  const running = shell('sleep 9', { onStart: (active: { pid: number }) => (pid = active.pid) });
  while (!pid) await new Promise((done) => setTimeout(done, 20));
  assert.equal(await killOrphan({ pid, startedAt: 'Mon Jan  1 00:00:00 2001', label: '' }), false);
  assert.equal(await killOrphan({ pid, startedAt: processStart(pid), label: '' }), true);
  assert.notEqual((await running).code, 0);
});

test('샌드박스는 외부 네트워크와 작업 폴더 밖 쓰기, 비밀 파일 읽기를 막는다', async () => {
  const workspace = join(cwd, 'ws');
  const dataDir = join(cwd, 'data');
  mkdirSync(workspace);
  mkdirSync(join(dataDir, 'runs'), { recursive: true });
  writeFileSync(join(dataDir, 'settings.json'), 'secret');
  const app = createServer((_, response) => response.end('ok')).listen(0, '127.0.0.1');
  await once(app, 'listening');
  const { port } = app.address() as AddressInfo;
  mkdirSync(join(workspace, 'repo'));
  writeFileSync(join(workspace, 'repo/.git'), 'link');
  const hidden = join(cwd, '숨긴 폴더');
  mkdirSync(hidden);
  writeFileSync(join(hidden, 'key.txt'), 'secret');
  const profile = sandboxProfile({ workspace, dataDir, ports: [port], privateFolders: [realpathSync(hidden)] });
  const inside = (script: string) =>
    runProcess({
      command: '/usr/bin/sandbox-exec',
      args: ['-p', profile, '/bin/bash', '-c', script],
      cwd: workspace,
      env: cleanEnv(),
      timeoutMs: 15_000,
    });
  assert.equal((await inside('echo ok > inside.txt')).code, 0);
  assert.equal(readFileSync(join(workspace, 'inside.txt'), 'utf8'), 'ok\n');
  assert.notEqual((await inside(`cat "${dataDir}/settings.json"`)).code, 0);
  assert.notEqual((await inside(`cat "${hidden}/key.txt"`)).code, 0, '설정에 적은 폴더');
  assert.notEqual((await inside(`touch "${homedir()}/.ap-sandbox-test"`)).code, 0);
  assert.equal(existsSync(join(homedir(), '.ap-sandbox-test')), false);
  assert.notEqual((await inside('/usr/bin/curl -s -m 5 http://1.1.1.1')).code, 0);
  assert.notEqual((await inside(`/usr/bin/curl -s -m 5 http://127.0.0.1:${port}`)).code, 0, '앱에 요청을 보낼 수 없다');
  assert.notEqual((await inside('echo other > repo/.git')).code, 0);
  assert.equal(readFileSync(join(workspace, 'repo/.git'), 'utf8'), 'link');
  assert.notEqual((await inside('/usr/bin/security help')).code, 0);
  app.close();
});
