import assert from 'node:assert/strict';
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { callCodex, codexArgs, codexStatus, describeCommand, isCodex, strictSchema } from '../src/codex.ts';
import type { ReadCall } from '../src/claude.ts';
import { temporary } from './helpers.ts';

const call = (extra: Partial<ReadCall> = {}): ReadCall => ({
  model: 'codex', schema: { type: 'object' }, prompt: '질문', cwd: temporary('codex'), timeoutMs: 20_000, idleMs: 10_000, ...extra,
});
const option = (args: string[], name: string) => args.find((arg) => arg.startsWith(`${name}=`))?.slice(name.length + 1);

/** 받은 인자와 입력을 남기고, 정해 둔 줄을 출력하는 가짜 실행 파일 */
function script(lines: object[], tail = '') {
  const folder = temporary('codex-bin');
  const file = join(folder, 'codex');
  writeFileSync(file, `#!/bin/bash\nprintf '%s\\n' "$@" > '${folder}/args'\ncat > '${folder}/input'\n${lines.map((line) => `echo '${JSON.stringify(line)}'`).join('\n')}\n${tail}\n`);
  chmodSync(file, 0o755);
  return { file, args: () => readFileSync(join(folder, 'args'), 'utf8').split('\n'), input: () => readFileSync(join(folder, 'input'), 'utf8') };
}
const started = { type: 'thread.started', thread_id: 't1' };
const done = { type: 'turn.completed', usage: { input_tokens: 10, cached_input_tokens: 4, output_tokens: 3 } };
const says = (text: string) => ({ type: 'item.completed', item: { type: 'agent_message', text } });

test('읽기만 허용하고 비밀 파일, git 기록, 임시 폴더, 인터넷을 막는다', () => {
  const args = codexArgs(call({ readAlso: ['/t'], denyRead: ['//**/api/**/application-dev*', '~/keys/*', 'local.txt', 'conf/x*'] }), '/s.json');
  const files = option(args, 'permissions.desk-crew.filesystem')!;
  const [, inside] = /":workspace_roots"=\{(.*?)\}/.exec(files)!;
  assert.ok(inside.startsWith('"."="read"') && !files.includes('"write"'));
  for (const path of ['**/.env', '**/*.pem', '**/application-*prod*', '**/.git', '**/.git/**', '**/local.txt', 'conf/x*']) assert.ok(inside.includes(`"${path}"="deny"`), path);
  for (const path of ['/private/tmp', '/private/var/folders', '/**/api/**/application-dev*', join(homedir(), 'keys/*')]) assert.ok(files.includes(`"${path}"="deny"`), path);
  assert.ok(files.includes('"/t"="read"'));
  assert.equal(option(args, 'permissions.desk-crew.network.enabled'), 'false');
  assert.equal(option(args, 'default_permissions'), '"desk-crew"');
  // 함께 주면 위의 규칙이 무시된다.
  assert.ok(!args.some((arg) => /^(-s|--sandbox|--full-auto|--approve-for-me|--trust|--add-dir)/.test(arg) || arg.includes('dangerously') || arg.includes('sandbox_mode')));
  for (const needed of ['--ephemeral', '--ignore-user-config', '--ignore-rules', '--strict-config']) assert.ok(args.includes(needed), needed);
  assert.equal(args[args.indexOf('--web-search') + 1], 'disabled');
});

test('막을 곳을 겹치게 적거나 폴더로 적어도 된다', () => {
  const files = option(codexArgs(call({ cwd: '/w/repo', denyRead: ['*.pem', '**/*.pem', '~/인증서', '~/인증서/', '../밖/*'] }), '/s'), 'permissions.desk-crew.filesystem')!;
  for (const path of ['**/*.pem', join(homedir(), '인증서'), '/w/밖/*']) assert.equal(files.split(`"${path}"="deny"`).length, 2, path);
});

test('모델과 노력은 골랐을 때만 넘긴다', () => {
  assert.ok(!codexArgs(call(), '/s').some((arg) => arg.startsWith('--model') || arg.startsWith('--effort')));
  const args = codexArgs(call({ model: 'codex:gpt-6-luna', effort: 'high' }), '/s');
  assert.deepEqual([option(args, '--model'), option(args, '--effort')], ['gpt-6-luna', 'high']);
  assert.deepEqual(['codex', 'codex:x', 'sonnet', 'codexx'].map(isCodex), [true, true, false, false]);
});

test('규칙과 할 일은 표준 입력으로 보내고 답과 활동을 읽는다', async () => {
  const rulesFile = join(temporary('codex-rules'), 'rules.md');
  writeFileSync(rulesFile, '저장소 규칙');
  const fake = script([started, says('먼저 살펴보겠습니다'), { type: 'item.started', item: { type: 'command_execution', command: "/bin/zsh -c 'cat a.txt'" } },
    { type: 'item.completed', item: { type: 'command_execution', aggregated_output: '파일 내용' } },
    { type: 'item.started', item: { type: 'mcp_tool_call', server: 'codex', tool: 'list_mcp_resources' } }, says('{"a":1}'), done]);
  const seen: string[] = [];
  const outcome = await callCodex<{ a: number }>(call({ rulesFile, onActivity: (kind, text) => seen.push(`${kind}:${text}`) }), fake.file);
  assert.deepEqual(outcome, { ok: true, data: { a: 1 }, sessionId: 't1', usage: { calls: 1, inputTokens: 10, outputTokens: 3, costUsd: 0 } });
  assert.deepEqual(seen, ['tool:cat a.txt 실행 중']);
  assert.ok(!fake.args().some((arg) => arg.includes('질문') || arg.includes('저장소 규칙')));
  assert.match(fake.input(), /저장소 규칙[\s\S]*질문/);
  assert.equal(existsSync(option(fake.args(), '--output-schema')!), false, '답변 형식 파일을 남기지 않는다');
  assert.equal(describeCommand('/bin/zsh -c "pwd && ls"'), 'pwd && ls 실행 중');
});

test('실패한 이유를 구분한다', async () => {
  const failed = (message: string) => ({ type: 'turn.failed', error: { message } });
  const reason = async (fake: { file: string }) => {
    const outcome = await callCodex(call(), fake.file);
    return outcome.ok ? 'ok' : outcome.reason;
  };
  assert.equal(await reason(script([], 'echo "Error: Not logged in. Run codex login or set CODEX_API_KEY." >&2; exit 1')), 'login');
  assert.equal(await reason(script([started, failed('You have hit your usage limit.')], 'exit 1')), 'paused');
  assert.equal(await reason(script([started, failed('The x model is not supported')], 'exit 1')), 'other');
  assert.equal(await reason(script([started, says('글로 답함'), done])), 'format');
  assert.equal(await reason(script([started, says('{"a":1}')])), 'other', '끝났다는 말이 없으면 답으로 보지 않는다');
  assert.equal(await reason(script([started, { type: 'item.started', item: { type: 'mcp_tool_call', server: 'other' } }], 'sleep 5')), 'tools');
  const missing = await callCodex(call(), '/없는/codex');
  assert.ok(!missing.ok && missing.reason === 'login' && /설치되어 있지 않습니다/.test(missing.message));
});

test('설치와 로그인 상태, 고를 수 있는 모델을 알려준다', async () => {
  const binary = (login: number, catalog: string) => {
    const file = join(temporary('codex-status'), 'codex');
    writeFileSync(file, `#!/bin/bash\n[ "$1" = login ] && exit ${login}\necho '${catalog}'\n`);
    chmodSync(file, 0o755);
    return file;
  };
  const catalog = JSON.stringify({ models: [{ slug: 'm-1', display_name: 'M 1', visibility: 'list' }, { slug: 'hidden', visibility: 'hide' }] });
  assert.deepEqual(await codexStatus(binary(0, catalog)), { installed: true, ready: true, models: [{ id: 'codex:m-1', name: 'M 1' }] });
  assert.deepEqual(await codexStatus(binary(1, '오류')), { installed: true, ready: false, models: [] });
  assert.deepEqual(await codexStatus('/없는/codex'), { installed: false, ready: false, models: [] });
});

test('빠져도 되는 항목은 비울 수 있게 바꿔 보내고, 비운 항목은 없던 것으로 읽는다', async () => {
  const schema = { type: 'object', required: ['list'], properties: { list: { type: 'array', items: { type: 'object', required: ['a'], properties: { a: { type: 'string' }, to: { type: 'string' } } } } } };
  const item = strictSchema(schema).properties.list.items;
  assert.deepEqual([item.required, item.properties.a.type, item.properties.to.type], [['a', 'to'], 'string', ['string', 'null']]);
  const outcome = await callCodex(call({ schema }), script([started, says('{"list":[{"a":"x","to":null}]}'), done]).file);
  assert.deepEqual(outcome.ok && outcome.data, { list: [{ a: 'x' }] });
});

test('이름에 규칙 글자가 든 파일은 사본을 고치게 하고, 그 사이 저장한 내용은 덮어쓰지 않는다', async () => {
  const root = temporary('codex-copies');
  const binary = join(root, 'codex');
  const [edited, saved, linked] = ['[id].txt', '[slug].txt', '[link].txt'].map((name) => join(root, name));
  for (const path of [edited, saved, linked]) writeFileSync(path, '처음');
  const done = [{ type: 'item.completed', item: { type: 'agent_message', text: '{}' } }, { type: 'turn.completed', usage: {} }].map((event) => `echo '${JSON.stringify(event)}'`).join('\n');
  const call = { model: 'codex', prompt: '', cwd: root, schema: { type: 'object', properties: {}, required: [] }, editOnly: [edited, saved, linked], timeoutMs: 10_000, idleMs: 10_000 };
  const fake = (body: string) => writeFileSync(binary, `#!/bin/bash\nasked=$(cat)\ncopy() { echo "$asked" | grep -F -- "- $1 → " | sed 's/.* → //'; }\n${body}\n${done}\n`, { mode: 0o755 });
  const read = () => [edited, saved, linked].map((path) => readFileSync(path, 'utf8').trim());

  fake(`echo 고침 > "$(copy '[id].txt')"\necho 사용자 > '${saved}'\nrm "$(copy '[link].txt')"; ln -s /etc/hosts "$(copy '[link].txt')"`);
  assert.equal((await callCodex(call, binary)).ok, true);
  assert.deepEqual(read(), ['고침', '사용자', '처음']);

  fake(`echo 다시 > "$(copy '[id].txt')"\necho 사용자2 > '${edited}'`);
  const outcome = await callCodex(call, binary);
  assert.match(outcome.ok ? '' : outcome.message, /다른 곳에서도 저장한 파일/);
  assert.deepEqual(read(), ['사용자2', '사용자', '처음']);
});
