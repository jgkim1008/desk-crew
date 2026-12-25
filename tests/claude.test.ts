import assert from 'node:assert/strict';
import { chmodSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { buildArgs, callClaude, describeTool, EDIT_TOOLS, parseLimit, READ_TOOLS } from '../src/claude.ts';
import type { ClaudeCall } from '../src/claude.ts';
import { temporary } from './helpers.ts';

const call = (extra: Partial<ClaudeCall> = {}): ClaudeCall => ({
  model: 'sonnet', tools: READ_TOOLS, schema: { type: 'object' }, prompt: '질문', cwd: temporary('claude'), timeoutMs: 20_000, idleMs: 10_000, ...extra,
});

/** 정해 둔 줄을 출력하고 끝나는 가짜 실행 파일 */
function script(lines: object[], tail = ''): string {
  const file = join(temporary('claude-bin'), 'claude');
  writeFileSync(file, `#!/bin/bash\ncat > /dev/null\n${lines.map((line) => `echo '${JSON.stringify(line)}'`).join('\n')}\n${tail}\n`);
  chmodSync(file, 0o755);
  return file;
}
const init = { type: 'system', subtype: 'init', session_id: 's1', tools: ['Read', 'Grep', 'Glob', 'StructuredOutput'], mcp_servers: [] };

test('작업 폴더 밖을 여는 옵션을 쓰지 않는다', () => {
  for (const tools of [READ_TOOLS, EDIT_TOOLS]) {
    const args = buildArgs(call({ tools }), 'id');
    assert.ok(!args.includes('--allowedTools') && !args.some((arg) => arg.includes('dangerously') || arg === 'bypassPermissions'));
    assert.ok(args.includes('--restricted') && args.includes('--strict-mcp-config'));
    assert.ok(!args[args.indexOf('--tools') + 1].includes('Bash'));
    assert.ok(!args.includes('질문'), '프롬프트는 프로세스 목록에 보이지 않게 표준 입력으로 보낸다');
  }
});

test('고칠 파일을 정하면 그 파일만 허용한다', () => {
  const args = buildArgs(call({ tools: EDIT_TOOLS, editOnly: ['/w/app/[id]/page.tsx'], readAlso: ['/t'], denyRead: ['//**/x*'] }), 'id');
  const { permissions } = JSON.parse(args[args.indexOf('--settings') + 1]);
  assert.deepEqual(permissions.allow, ['Edit(//w/app/\\[id\\]/page.tsx)']);
  assert.ok(permissions.deny.includes('Read(//**/x*)') && permissions.deny.includes('Read(**/.env)'));
  assert.equal(args[args.indexOf('--permission-mode') + 1], 'dontAsk');
  assert.equal(args[args.indexOf('--add-dir') + 1], '/t');
});

test('노력은 골랐을 때만 넘긴다', () => {
  assert.ok(!buildArgs(call({ effort: '' }), 'id').includes('--effort'));
  const args = buildArgs(call({ model: 'opus', effort: 'high' }), 'id');
  assert.deepEqual([args[args.indexOf('--model') + 1], args[args.indexOf('--effort') + 1]], ['opus', 'high']);
});

test('도구 이름을 읽을 수 있는 말로 바꾼다', () => {
  assert.equal(describeTool('Edit', { file_path: '/w/web/a.ts' }, '/w'), 'web/a.ts 고치는 중');
  assert.equal(describeTool('StructuredOutput', {}, '/w'), undefined);
});

test('결과와 활동을 읽는다', async () => {
  const seen: string[] = [];
  const outcome = await callClaude<{ a: number }>(
    call({ onActivity: (kind, text) => seen.push(`${kind}:${text}`) }),
    script([
      init,
      { type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Read', input: { file_path: 'x.ts' } }] } },
      { type: 'result', subtype: 'success', is_error: false, structured_output: { a: 1 } },
    ]),
  );
  assert.ok(outcome.ok && outcome.data.a === 1 && outcome.sessionId === 's1');
  assert.deepEqual(seen, ['tool:x.ts 읽는 중']);
});

test('실패 이유를 구분한다', async () => {
  const reason = async (binary: string, extra = {}) => {
    const outcome = await callClaude(call(extra), binary);
    return outcome.ok ? 'ok' : outcome.reason;
  };
  assert.equal(await reason(script([{ ...init, tools: [...init.tools, 'Bash'] }], 'sleep 5')), 'tools');
  assert.equal(await reason(script([init], 'sleep 5'), { idleMs: 300 }), 'idle');
  assert.equal(await reason(script([init], 'exit 1')), 'other');
  assert.equal(await reason(script([init, { type: 'result', subtype: 'success', is_error: false }])), 'format');
});

test('사용량 정보가 없으면 비워 둔다', () => {
  const limit = parseLimit({ status: 'allowed', unifiedWindows: { seven_day: { utilization: 0.83, resetsAt: 5 } } });
  assert.deepEqual([limit.fiveHour, limit.sevenDay, limit.rejected], [undefined, { utilization: 0.83, resetsAt: 5 }, false]);
  assert.equal(parseLimit({ status: 'rejected' }).rejected, true);
});
