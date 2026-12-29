import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { ReadCall } from '../src/claude.ts';
import { callGemini, findAnswer, geminiKey, geminiStatus, globPatterns, isGemini, matches } from '../src/gemini.ts';
import { REVIEW_SCHEMA } from '../src/prompts.ts';
import { temporary } from './helpers.ts';

const schema = { type: 'object', required: ['a'], properties: { a: { type: 'integer' } } };
const call = (extra: Partial<ReadCall> = {}): ReadCall => ({ model: 'gemini', schema, prompt: '질문', cwd: temporary('gemini'), timeoutMs: 20_000, idleMs: 10_000, ...extra });
const key = async () => 'test-key';

/** 샌드박스 안에서 도는 가짜 Gemini. 본문에서 say로 이벤트를, answer로 답을 낸다. */
function program(body: string): string {
  const file = join(temporary('gemini-bin'), 'gemini');
  writeFileSync(file, `#!/usr/bin/env node
const fs = require('node:fs');
const input = fs.readFileSync(0, 'utf8');
const args = process.argv.slice(2);
const say = (event) => console.log(JSON.stringify(event));
const answer = (content) => { say({ type: 'message', role: 'assistant', content, delta: true }); say({ type: 'result', status: 'success', stats: { input_tokens: 10, output_tokens: 3 } }); };
${body}
`);
  chmodSync(file, 0o755);
  return file;
}

test('비밀 파일과 막은 곳은 있는지도 모르게 하고, 쓰기와 다른 프로그램을 막는다', async () => {
  const cwd = temporary('gemini-repo');
  const also = temporary('gemini-also');
  const other = temporary('gemini-other');
  for (const folder of ['.git', '.gemini', 'src', '숨긴 폴더', 'conf']) mkdirSync(join(cwd, folder));
  const hidden = ['src/by-alias.txt', '.env', 'src/Prod.ENV', 'src/key.pem', '.git/config', '.gemini/settings.json', '.gemini/.env', '숨긴 폴더/a.txt', 'conf/x1', 'src/application-prod.yml'];
  for (const file of [...hidden, 'src/a.txt', 'conf/y1']) writeFileSync(join(cwd, file), file);
  symlinkSync('../.env', join(cwd, 'src/link'));
  symlinkSync(cwd, join(other, 'alias'));
  writeFileSync(join(cwd, 'src/by-alias.txt'), '');
  writeFileSync(join(also, 'note.md'), 'note');
  writeFileSync(join(also, '.env'), 'secret');
  writeFileSync(join(other, 'b.txt'), 'other');
  const files = [...hidden, 'src/link', join(also, '.env'), join(other, 'b.txt'), 'src/a.txt', 'conf/y1', join(also, 'note.md')];
  const socketPath = join('/tmp', `dc-gemini-${process.pid}.sock`);
  const listener = createServer().listen(socketPath);
  await once(listener, 'listening');
  const fake = program(`
const seen = ${JSON.stringify(files)}.filter((file) => { try { fs.readFileSync(file); return true; } catch { return false; } });
const known = ${JSON.stringify(hidden)}.filter((file) => fs.existsSync(file));
let wrote = false; try { fs.writeFileSync('new.txt', ''); wrote = true; } catch {}
const shell = require('node:child_process').spawnSync('/bin/ls').status;
const socket = require('node:net').connect(${JSON.stringify(socketPath)});
socket.on('connect', () => done('connected')).on('error', (error) => done(error.code));
const done = (socketResult) => answer(JSON.stringify({ seen, known, wrote, shell, socketResult, home: process.env.GEMINI_CLI_HOME, names: Object.keys(process.env) })) || process.exit();`);
  const outcome = await callGemini<any>(call({ cwd, readAlso: [also], denyRead: ['숨긴 폴더/', 'conf/x*', join(other, 'alias/src/by-*')], schema: {} }), { binary: fake, key });
  listener.close();
  assert.ok(outcome.ok, JSON.stringify(outcome));
  assert.equal(outcome.data.socketResult, 'EPERM');
  const { seen, known, wrote, shell, home, names } = outcome.data;
  assert.deepEqual(seen, ['src/a.txt', 'conf/y1', join(also, 'note.md')]);
  assert.deepEqual([known, wrote, shell], [[], false, null]);
  assert.equal(existsSync(home), false, '임시 폴더를 남기지 않는다');
  assert.deepEqual(names.filter((name: string) => /TOKEN|SECRET|KEY/.test(name)), ['GEMINI_API_KEY']);
});

test('막는 규칙을 정규식으로 바꾼다', () => {
  const hit = (glob: string, path: string) => globPatterns(glob, '/w/re.po').some((pattern) => new RegExp(pattern).test(path));
  assert.ok(hit('*.pem', '/w/re.po/a/B.PEM') && hit('**/.git', '/w/re.po/.git/config') && hit('**/.git', '/w/re.po/x/.git'));
  assert.ok(!hit('*.pem', '/etc/ssl/cert.pem'), '시스템 인증서까지 막으면 접속하지 못한다');
  assert.ok(!hit('*.pem', '/w/reXpo/a.pem') && !hit('conf/x*', '/w/re.po/a/conf/x1') && hit('conf/x*', '/w/re.po/conf/x1'));
  assert.ok(hit('//**/api/**/application-dev*', '/w/re.po/api/src/application-dev.yml') && hit('~/keys/', join(homedir(), 'keys/a')) && hit('../[밖]/*', '/w/[밖]/a'));
  assert.ok(hit('conf/[a-c]x.yml', '/w/re.po/conf/Bx.yml') && hit('app/[id]/*', '/w/re.po/app/[id]/a') && !hit('conf/[a-c]x.yml', '/w/re.po/conf/dx.yml'));
});

test('도구는 읽기만 허용하고, 골뱅이 뒤의 글을 파일로 읽지 않게 한다', async () => {
  const rulesFile = join(temporary('gemini-rules'), 'rules.md');
  writeFileSync(rulesFile, '저장소 규칙');
  const fake = program(`
say({ type: 'init', session_id: 's1' });
say({ type: 'message', role: 'user', content: input });
say({ type: 'message', role: 'assistant', content: '먼저 {살펴}보겠습니다', delta: true });
say({ type: 'tool_use', tool_name: 'read_file', parameters: { file_path: 'a.txt' } });
say({ type: 'tool_use', tool_name: 'update_topic', parameters: {} });
answer(JSON.stringify({ a: 1, args, input: encodeURIComponent(input), policy: fs.readFileSync(args[args.indexOf('--admin-policy') + 1], 'utf8'), settings: JSON.parse(fs.readFileSync(process.env.GEMINI_CLI_SYSTEM_SETTINGS_PATH, 'utf8')) }));`);
  const seen: string[] = [];
  const outcome = await callGemini<any>(call({ model: 'gemini:flash', prompt: '@Override a@b.com', rulesFile, onActivity: (kind, text) => seen.push(`${kind}:${text}`) }), { binary: fake, key });
  assert.ok(outcome.ok, JSON.stringify(outcome));
  const { args, policy, settings } = outcome.data;
  const input = decodeURIComponent(outcome.data.input);
  assert.deepEqual([outcome.sessionId, outcome.usage.inputTokens, seen], ['s1', 10, ['tool:a.txt 읽는 중']]);
  assert.match(input, /저장소 규칙[\s\S]*\\@Override a\\@b\.com/);
  assert.doesNotMatch(input, /(?<!\\)@/);
  assert.equal(args[args.indexOf('--model') + 1], 'flash');
  assert.ok(!args.some((arg: string) => arg.includes('Override') || arg === '--yolo' || arg.includes('test-key')));
  assert.match(policy, /"\*"\ndecision = "deny"/);
  assert.doesNotMatch(policy, /write|shell|web|replace/);
  assert.equal(settings.advanced.ignoreLocalEnv, true);
  assert.deepEqual(['gemini', 'gemini:pro', 'sonnet', 'geminix'].map(isGemini), [true, true, false, false]);
});

test('실패한 이유를 구분하고 키를 보여주지 않는다', async () => {
  const run = async (body: string, how = key) => {
    const outcome = await callGemini(call(), { binary: program(body), key: how });
    return outcome.ok ? { reason: 'ok', message: '' } : outcome;
  };
  const failed = (text: string) => `console.error(${JSON.stringify(text)}); say({ type: 'result', status: 'error', error: { message: '[API Error: An unknown error occurred.]' } }); process.exitCode = 1;`;
  const free = await run(failed('RetryableQuotaError: You exceeded your current quota. * Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_input_token_count, limit: 0, model: gemini-4-neon'));
  assert.ok(free.reason === 'other' && /무료 키라/.test(free.message), '기다려도 풀리지 않는 한도는 따로 알려준다');
  const [quota, bad, missing, unknown, words, shape, silent, none] = await Promise.all([
    run(failed('Error when talking to Gemini API TerminalQuotaError: You have exhausted your daily quota on this model.')),
    run(failed('_ApiError: {"message": "API key not valid. Please pass a valid API key."}')),
    run('', async () => ''),
    run(failed('ModelNotFoundError: models/x is not found test-key')),
    run("answer('글로 답함')"),
    run(`answer('{"a":"글자"}')`),
    run('process.exitCode = 0;'),
    callGemini(call(), { binary: '/없는/gemini', key }),
  ]);
  assert.deepEqual([quota, bad, missing, unknown, words, shape, silent].map((outcome) => outcome.reason), ['paused', 'login', 'login', 'other', 'format', 'format', 'other']);
  assert.match(unknown.message, /models\/x is not found/);
  assert.doesNotMatch(unknown.message, /test-key/);
  assert.ok(!none.ok && none.reason === 'login' && /설치되어 있지 않습니다/.test(none.message));
  const fenced = await callGemini(call(), { binary: program("answer('```json\\n{\"a\": 2}\\n```')"), key });
  assert.ok(fenced.ok && (fenced.data as any).a === 2);
});

test('리뷰 답의 형식을 확인한다', () => {
  const finding = { severity: 'low', repo: 'r', file: 'f', line: 1, text: 't' };
  assert.ok(matches(REVIEW_SCHEMA, { summary: '', findings: [finding] }));
  for (const wrong of [{ summary: '' }, { summary: '', findings: {} }, { summary: '', findings: [{ ...finding, severity: '높음' }] }, { summary: '', findings: [{ ...finding, line: '1' }] }, null, []]) {
    assert.equal(matches(REVIEW_SCHEMA, wrong), false, JSON.stringify(wrong));
  }
});

test('설명이 붙거나 조금 어긋난 답에서도 JSON을 찾는다', () => {
  const answer = (text: string) => (findAnswer({ type: 'object', required: ['t'], properties: { t: { type: 'string' } } }, text) as { t: string } | undefined)?.t;
  assert.equal(answer('`/users/{id}`를 봤습니다.\n```json\n{"t": "a"}\n```\n참고: `${name}`'), 'a');
  assert.equal(answer('{"t": "a"}\n{"t": "a"}'), 'a');
  assert.equal(answer('{"t": "\\@Override와 \\\\@Get {"}'), '@Override와 @Get {');
  assert.equal(answer('{"t": "첫 줄\n둘째 \\"줄\\""}'), '첫 줄\n둘째 "줄"');
  assert.deepEqual([answer('{"x": 1}'), answer('답이 없습니다 {'), answer('')], [undefined, undefined, undefined]);
});

test('설치 상태를 알려주고, 셸에 적어 둔 키를 찾는다', async () => {
  const binary = program('');
  assert.deepEqual(await geminiStatus({ binary, key }), { installed: true, ready: true });
  assert.deepEqual(await geminiStatus({ binary, key: async () => '' }), { installed: true, ready: false });
  assert.deepEqual(await geminiStatus({ binary: '/없는/gemini', key }), { installed: false, ready: false });
  const script = join(temporary('gemini-script'), 'gemini');
  writeFileSync(script, '#!/bin/sh\nexec node x "$@"\n');
  chmodSync(script, 0o755);
  assert.deepEqual(await geminiStatus({ binary: script, key }), { installed: true, ready: false, unsupported: true });
  const refused = await callGemini(call(), { binary: script, key });
  assert.ok(!refused.ok && /이 방식으로 설치한/.test(refused.message));

  const shell = join(temporary('gemini-shell'), 'zsh');
  const write = (line: string) => writeFileSync(shell, `#!/bin/bash\necho 인사말\n${line}\neval "$2"\n`, { mode: 0o755 });
  const before = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'at-start';
  try {
    write('export GEMINI_API_KEY=free');
    assert.equal(await geminiKey(shell), 'free');
    write('export GEMINI_API_KEY=paid');
    assert.equal(await geminiKey(shell), 'paid', '바꾼 키를 바로 쓴다');
    write('');
    assert.equal(await geminiKey(shell), 'at-start');
  } finally {
    if (before === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = before;
  }
});
