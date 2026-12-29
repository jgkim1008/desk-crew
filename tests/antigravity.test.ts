import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { test } from 'node:test';
import { antigravityStatus, callAntigravity, isAntigravity, parseModels } from '../src/antigravity.ts';
import type { ReadCall } from '../src/claude.ts';
import { temporary } from './helpers.ts';

const schema = { type: 'object', required: ['a'], properties: { a: { type: 'integer' } } };
const call = (extra: Partial<ReadCall> = {}): ReadCall => ({ model: 'antigravity', schema, prompt: '질문', cwd: temporary('agy'), timeoutMs: 20_000, idleMs: 10_000, ...extra });

/** 샌드박스 안에서 도는 가짜 agy. login --status에는 바로 답한다. */
function program(body: string, login = 0): string {
  const file = join(temporary('agy-bin'), 'agy');
  writeFileSync(file, `#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
if (args[0] === 'login') process.exit(${login});
if (args[0] === 'models') { console.log('Fetching available models...\\ngemini-x-low\\tGemini X (Low)\\ngemini-x-high\\tGemini X (High)'); process.exit(); }
const input = JSON.parse(fs.readFileSync(0, 'utf8'));
const say = (event) => console.log(JSON.stringify(event));
const answer = (data) => say({ event: 'result', result: { status: 'SUCCESS', structured_output: data, usage: { input_tokens: 10, output_tokens: 3, cache_read_tokens: 5 } } });
${body}
`);
  chmodSync(file, 0o755);
  return file;
}

test('맡긴 파일만 고치고, 비밀 파일과 명령과 다른 프로그램을 띄우는 설정은 막는다', async () => {
  const cwd = temporary('agy-repo');
  const other = temporary('agy-other');
  mkdirSync(join(cwd, 'src'));
  for (const file of ['.env', 'src/a.ts', 'src/b.ts']) writeFileSync(join(cwd, file), file);
  writeFileSync(join(other, 'c.txt'), 'other');
  const fake = program(`
const path = require('node:path');
const cwd = ${JSON.stringify(cwd)};
const config = path.join(process.env.HOME, '.gemini/config');
const can = (work) => { try { work(); return true; } catch { return false; } };
answer({
  read: ['.env', 'src/a.ts', ${JSON.stringify(join(other, 'c.txt'))}].map((file) => can(() => fs.readFileSync(path.resolve(cwd, file)))),
  write: ['src/a.ts', 'src/new.ts', 'src/b.ts'].map((file) => can(() => fs.writeFileSync(path.join(cwd, file), 'changed'))),
  shell: ['/bin/sh', '/bin/zsh', '/usr/bin/grep'].map((file) => require('node:child_process').spawnSync(file, ['--version']).error?.code),
  config: ['mcp_config.json', 'hooks.json', 'projects/x.json'].map((file) => can(() => { fs.mkdirSync(path.dirname(path.join(config, file)), { recursive: true }); fs.writeFileSync(path.join(config, file), '{}'); })),
  sneaky: [
    () => fs.writeFileSync(path.join(process.env.HOME, '.gemini/antigravity-cli/settings.json'), '{}'),
    () => fs.mkdirSync(path.join(process.env.HOME, 'work/.agents')),
    () => fs.renameSync(path.join(process.env.HOME, '.gemini'), path.join(process.env.HOME, 'old')),
    () => fs.renameSync(path.join(process.env.HOME, '.gemini/antigravity-cli'), path.join(process.env.HOME, 'old')),
  ].map(can),
  settings: JSON.parse(fs.readFileSync(path.join(process.env.HOME, '.gemini/antigravity-cli/settings.json'))).permissions,
  here: process.cwd(), home: process.env.HOME, names: Object.keys(process.env), prompt: input.message.content,
});`);
  process.env.SECRET_FOR_TEST = 'x';
  const outcome = await callAntigravity<any>(call({ cwd, schema: {}, editOnly: [join(cwd, 'src/a.ts'), join(cwd, 'src/new.ts')] }), fake);
  delete process.env.SECRET_FOR_TEST;
  assert.ok(outcome.ok, JSON.stringify(outcome));
  const { data } = outcome;
  assert.deepEqual(data.read, [false, true, false]);
  assert.deepEqual(data.write, [true, true, false]);
  assert.deepEqual(data.shell, ['EPERM', 'EPERM', 'EPERM']);
  assert.deepEqual(data.config, [false, false, true]);
  assert.deepEqual(data.sneaky, [false, false, false, false]);
  assert.ok(data.settings.deny.includes('command(*)') && data.settings.deny.includes('read_file(/System/Volumes)'));
  assert.ok(data.settings.deny.includes(`read_file(${other})`) && !data.settings.deny.includes(`read_file(${cwd})`));
  assert.deepEqual(data.settings.allow.filter((rule: string) => !rule.includes(data.home)), [`read_file(${cwd})`, `write_file(${cwd})`, 'mcp(desk-crew/*)']);
  assert.ok(!data.here.startsWith(cwd), '작업 폴더의 설정을 스스로 읽지 않게 다른 곳에서 켠다');
  assert.ok(!data.names.includes('SECRET_FOR_TEST'));
  assert.ok(data.prompt.includes(cwd));
  assert.equal(existsSync(data.home), false);
  assert.deepEqual([outcome.usage.inputTokens, outcome.usage.outputTokens], [10, 3]);
});

test('읽기만 맡기면 쓰는 도구를 막고, 모델과 노력을 넘긴다', async () => {
  const body = `const at = (name) => args[args.indexOf(name) + 1];
answer({ a: 1, model: at('--model'), effort: at('--effort'), deny: JSON.parse(fs.readFileSync(process.env.HOME + '/.gemini/antigravity-cli/settings.json')).permissions.deny });`;
  const outcome = await callAntigravity<any>(call({ model: 'antigravity:gemini-x', effort: 'max' }), program(body));
  assert.ok(outcome.ok, JSON.stringify(outcome));
  assert.deepEqual([outcome.data.model, outcome.data.effort], ['gemini-x', 'xhigh']);
  assert.ok(outcome.data.deny.includes('write_file(*)'));
});

test('실패한 이유를 알아볼 수 있게 알린다', async () => {
  const failed = (error: string) => program(`say({ event: 'result', result: { status: 'ERROR', error: ${JSON.stringify(error)} } }); process.exitCode = 1;`);
  const reason = async (binary: string) => {
    const outcome = await callAntigravity(call(), binary);
    return outcome.ok ? 'ok' : outcome.reason;
  };
  assert.deepEqual(await Promise.all([
    reason('/없는/agy'), reason(program('', 1)), reason(failed('RESOURCE_EXHAUSTED: quota')), reason(failed('이상한 오류')), reason(program(`say({ event: 'result', result: { status: 'SUCCESS', response: '', denied_actions: [{ action: 'read_file' }] } });`)), reason(program('answer({ a: "글" });')),
  ]), ['login', 'login', 'paused', 'other', 'other', 'format']);
  const kept = await callAntigravity<any>(call({ schema: { type: 'object', properties: { t: { type: 'string' } } } }), program(String.raw`answer({ t: 'user\\@host' });`));
  assert.ok(kept.ok && kept.data.t === String.raw`user\@host`, JSON.stringify(kept));
});

test('모델 목록은 노력을 합쳐 보여준다', async () => {
  assert.deepEqual(parseModels('Fetching available models...\ngemini-4-x-high\tGemini X (High)\ngemini-4-x-low\tGemini X (Low)\nplain\tPlain\n'), [{ id: 'antigravity:gemini-4-x', name: 'Gemini X' }, { id: 'antigravity:plain', name: 'Plain' }]);
  assert.deepEqual(await antigravityStatus(program('')), { installed: true, ready: true, models: [{ id: 'antigravity:gemini-x', name: 'Gemini X' }] });
  assert.deepEqual(await antigravityStatus(program('', 1)), { installed: true, ready: false, models: [] });
  assert.deepEqual([isAntigravity('antigravity'), isAntigravity('antigravity:x'), isAntigravity('gemini')], [true, true, false]);
});

test('검색 도구는 작업 폴더에서 찾고, 링크와 내려받은 폴더는 건너뛴다', async () => {
  const root = temporary('search');
  const outside = temporary('search-outside');
  for (const folder of ['src', 'node_modules']) mkdirSync(join(root, folder));
  writeFileSync(join(root, 'src/a.ts'), 'first\nconst Price = 1;\n');
  writeFileSync(join(root, 'src/b.md'), 'price(\n');
  writeFileSync(join(root, 'node_modules/c.ts'), 'price');
  writeFileSync(join(outside, 'd.ts'), 'price');
  symlinkSync(outside, join(root, 'src/link'));
  const child = spawn(process.execPath, [new URL('../src/search-tool.mjs', import.meta.url).pathname, root]);
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const ask = async (method: string, params: object) => {
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method, params })}\n`);
    return JSON.parse((await lines.next()).value!);
  };
  const use = async (name: string, input: object) => (await ask('tools/call', { name, arguments: input })).result.content[0].text;
  assert.deepEqual((await ask('tools/list', {})).result.tools.map(({ name }: { name: string }) => name), ['list_files', 'search_text']);
  assert.match(await use('list_files', {}), /^src\/a\.ts\nsrc\/b\.md\n찾지 않고 넘어간 곳.*: node_modules$/);
  assert.match(await use('search_text', { text: 'price' }), /^src\/a\.ts:2: const Price = 1;\nsrc\/b\.md:1: price\(\n찾지 않고/);
  assert.match(await use('search_text', { text: 'price(', folder: 'src' }), /^src\/b\.md:1: price\($/, '정규식이 아니면 글자 그대로 찾는다');
  assert.equal(await use('list_files', { name: '*.ts', folder: 'src' }), 'src/a.ts');
  assert.equal(await use('list_files', { folder: 'node_modules' }), 'node_modules/c.ts');
  writeFileSync(join(root, `src/${'한글'.normalize('NFD')}.ts`), 'end\r\n');
  const names = async (name: string) => (await use('list_files', { name })).split('\n').filter((line: string) => line.startsWith('src/')).length;
  assert.deepEqual([await names('**/*.ts'), await names('src/*.ts'), await names('a*.ts'), await names('*.{ts,md}'), await names('한글'), await names('lib/*.ts')], [2, 2, 1, 3, 1, 0]);
  assert.match(await use('search_text', { text: 'end$', folder: 'src' }), /:1: end$/);
  assert.equal(await use('search_text', { text: 'first', folder: 'src/a.ts' }), 'src/a.ts:1: first');
  assert.match(await use('search_text', { text: '없는 글자' }), /찾지 못했습니다[^]*node_modules/);
  assert.match(await use('list_files', null as never), /src\/a\.ts/);
  assert.equal((await ask('없는 것', {})).error.code, -32601);
  child.kill();
  assert.ok(readFileSync(join(root, 'src/a.ts'), 'utf8').startsWith('first'));
});
