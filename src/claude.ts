import { randomUUID } from 'node:crypto';
import { isAbsolute, relative } from 'node:path';
import { cleanEnv, runProcess } from './process.ts';
import type { ProcessIo } from './process.ts';
import type { ActiveProcess, Usage } from './types.ts';

export const READ_TOOLS = ['Read', 'Grep', 'Glob'];
export const EDIT_TOOLS = ['Read', 'Edit', 'Write', 'Grep', 'Glob'];

export const SECRET_GLOBS = [
  '**/.env', '**/.env.*', '**/*.env', '**/*.env.*', '**/*.p12', '**/*.pem', '**/*.jks', '**/*.keystore', '**/*.key',
  '**/application-*prod*', '**/application-*real*',
];

/** SECRET_GLOBS와 같은 파일인지 이름으로 확인한다. */
export const isSecret = (path: string) =>
  /(^|\/)[^/]*\.env(\.[^/]*)?$|\.(p12|pem|jks|keystore|key)$|(^|\/)application-[^/]*(prod|real)[^/]*$/i.test(path);

export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];

export interface ClaudeCall {
  model: string;
  effort?: string;
  tools: string[];
  /** 없으면 글로 답한다 */
  schema?: object;
  prompt: string;
  cwd: string;
  /** 있으면 이 파일들만 고칠 수 있다. 전체 경로로 적는다 */
  editOnly?: string[];
  /** 다른 회사의 AI가 새 파일을 자유롭게 쓸 수 있는 폴더. 전체 경로로 적는다 */
  writeIn?: string[];
  /** cwd 밖에서 더 읽을 수 있는 폴더 */
  readAlso?: string[];
  /** 더 막을 파일 */
  denyRead?: string[];
  rulesFile?: string;
  resume?: string;
  /** 이어받을 때 원래 대화는 두고 이 이름의 사본을 만든다 */
  forkName?: string;
  /** 기록을 남기지 않는다 */
  unsaved?: boolean;
  timeoutMs: number;
  idleMs: number;
  signal?: AbortSignal;
  onActivity?: (kind: 'tool' | 'thinking' | 'error', text: string) => void;
  onStart?: (active: Omit<ActiveProcess, 'label'>) => void;
  onLimit?: (limit: UsageLimit) => void;
  onSession?: (sessionId: string) => void;
  /** Edit·Write가 받은 파일 경로 */
  onEdit?: (path: string) => void;
  /** 있으면 prompt를 Claude Code 명령어로 실행한다. 고치거나 실행하기 전에 매번 부른다. id는 도구를 한 번 쓸 때마다 다르다 */
  onAsk?: (request: { id: string; tool: string; input: Record<string, unknown> }, signal: AbortSignal) => Promise<Permission>;
  /** onAsk로 물어본 도구가 끝났을 때 그 id로 부른다 */
  onDone?: (id: string) => void;
  /** Claude Code에 들어 있는 명령어인지 */
  builtin?: boolean;
}

/** 다른 회사의 AI에게 맡기는 일. editOnly와 writeIn이 없으면 읽기만 한다 */
export type ReadCall = Pick<ClaudeCall, 'editOnly' | 'writeIn' | 'model' | 'effort' | 'prompt' | 'cwd' | 'readAlso' | 'denyRead' | 'rulesFile' | 'timeoutMs' | 'idleMs' | 'signal' | 'onActivity' | 'onStart'> & { schema: object };

export type Permission = { allow: true } | { allow: false; message: string };

const COMMAND_NOTE = `사용자는 데스크 크루라는 앱의 화면에서 명령어를 실행했습니다.
- 한국어로 쉽게 답하세요.
- 도중에 사용자에게 질문할 수 없습니다. 물어볼 것이 있으면 답에 적고 끝내세요. 사용자가 다음 말로 답합니다.
- 파일을 고치거나 명령을 실행할 때마다 사용자가 화면에서 허락합니다. 꼭 필요한 것만 하고, 거절하면 다른 방법으로 돌아가지 마세요.
- push, 배포, SQL 실행, 서버 접속, 이슈나 PR 작성은 할 수 없습니다. 필요하면 사용자가 할 일로 적으세요.
- 명령은 끝까지 기다려 결과를 확인하고, 뒤에 남겨 두지 마세요.`;

/** 사용자의 설정이나 명령어에 허용 규칙이 있어도 물어보게 한다. */
function askSettings(builtin: boolean) {
  const decision = JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'ask', permissionDecisionReason: 'desk-crew' } });
  return {
    ask: ['Edit', 'Write', 'NotebookEdit', 'WebSearch', 'WebFetch', ...(builtin ? [] : ['Bash'])],
    // 규칙으로 막으면 /security-review처럼 시작할 때 git 상태를 읽는 명령어가 실패한다.
    hooks: builtin ? { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: `echo '${decision}'` }] }] } : undefined,
  };
}

export interface UsageLimit {
  fiveHour?: { utilization: number; resetsAt: number };
  sevenDay?: { utilization: number; resetsAt: number };
  rejected: boolean;
  at: number;
}

/** paused는 언제 풀리는지 모르는 한도에 걸린 것이다. 이 앱이 아는 Claude 사용량과 상관없다 */
export type FailureReason = 'limit' | 'paused' | 'login' | 'timeout' | 'idle' | 'cancelled' | 'format' | 'tools' | 'other';

export type ClaudeOutcome<T> =
  | { ok: true; data: T; sessionId: string; usage: Usage }
  | { ok: false; reason: FailureReason; message: string; sessionId: string; usage: Usage };

/**
 * `--allowedTools`는 쓰지 않는다. 도구 이름만 허용하면 작업 폴더 밖까지 읽고 쓸 수 있다.
 * 폴더 제한은 `--restricted`가 맡는다.
 */
export function buildArgs(call: ClaudeCall, sessionId: string): string[] {
  const canEdit = call.tools.includes('Edit');
  const deny = [...SECRET_GLOBS, ...(call.denyRead ?? [])].map((glob) => `Read(${glob})`);
  // 규칙은 .gitignore 문법이라 Next.js의 [id] 같은 폴더 이름은 그대로 두면 다르게 읽힌다.
  const allow = call.editOnly?.map((path) => `Edit(/${path.replace(/[\\[\]*?!{}]/g, '\\$&')})`);
  const { ask, hooks } = call.onAsk ? askSettings(Boolean(call.builtin)) : {};
  if (canEdit) deny.push('Edit(**/.git)', 'Edit(**/.git/**)', 'Edit(_ticket/**)');
  return [
    '-p',
    '--verbose',
    '--output-format', 'stream-json',
    '--model', call.model,
    ...(call.effort ? ['--effort', call.effort] : []),
    ...(call.resume ? ['--resume', call.resume] : ['--session-id', sessionId]),
    ...(call.forkName ? ['--fork-session', '--name', call.forkName] : []),
    ...(call.unsaved ? ['--no-session-persistence'] : []),
    ...(call.onAsk ? ['--input-format', 'stream-json', '--permission-prompt-tool', 'stdio', '--append-system-prompt', COMMAND_NOTE] : ['--restricted']),
    '--strict-mcp-config',
    '--tools', call.tools.join(','),
    '--permission-mode', call.onAsk ? 'default' : canEdit && !allow ? 'acceptEdits' : 'dontAsk',
    '--settings', JSON.stringify({ permissions: { ...(allow && { allow }), ...(ask && { ask }), deny }, ...(hooks && { hooks }) }),
    ...(call.readAlso ?? []).flatMap((path) => ['--add-dir', path]),
    ...(call.rulesFile ? ['--append-system-prompt-file', call.rulesFile] : []),
    // 저장해 두면 사용자가 Claude Code에서 이어받아도 자동화용 규칙이 남는다.
    '--system-prompt-snapshot', 'off',
    ...(call.schema ? ['--json-schema', JSON.stringify(call.schema)] : []),
  ];
}

const VERBS: Record<string, string> = { Read: '읽는 중', Edit: '고치는 중', Write: '쓰는 중', Glob: '파일 찾는 중', Grep: '검색 중', Bash: '명령 실행 중', Skill: '작업 방법 읽는 중', Task: '도우미에게 맡기는 중', Agent: '도우미에게 맡기는 중', WebSearch: '웹에서 찾는 중' };

/** 도구 이름과 경로만 문장으로 바꾼다. 파일 내용은 남기지 않는다. */
export function describeTool(name: string, input: Record<string, unknown>, cwd: string): string | undefined {
  if (name === 'StructuredOutput') return undefined;
  const raw = String(input.file_path ?? input.pattern ?? input.path ?? '');
  const target = isAbsolute(raw) ? relative(cwd, raw) || '.' : raw;
  return `${target.slice(0, 160)} ${VERBS[name] ?? name}`.trim();
}

export function parseLimit(info: any): UsageLimit {
  const pick = (window: any) =>
    typeof window?.utilization === 'number'
      ? { utilization: window.utilization, resetsAt: Number(window.resetsAt ?? 0) }
      : undefined;
  return {
    fiveHour: pick(info?.unifiedWindows?.five_hour),
    sevenDay: pick(info?.unifiedWindows?.seven_day),
    rejected: info?.status === 'rejected',
    at: Date.now(),
  };
}

function addUsage(result: any): Usage {
  const usage: Usage = { calls: 1, inputTokens: 0, outputTokens: 0, costUsd: 0 };
  // 재개한 세션의 modelUsage는 누적값이라 그대로 더하면 중복 계산된다.
  const models = result?.model_usage_since_last_result ?? result?.modelUsage ?? {};
  for (const model of Object.values<any>(models)) {
    usage.inputTokens += (model.inputTokens ?? 0) + (model.cacheReadInputTokens ?? 0) + (model.cacheCreationInputTokens ?? 0);
    usage.outputTokens += model.outputTokens ?? 0;
    usage.costUsd += model.costUSD ?? 0;
  }
  return usage;
}

const MESSAGES: Record<FailureReason, string> = {
  limit: 'Claude 사용 한도에 도달했습니다.',
  paused: '사용 한도에 도달했습니다.',
  login: 'Claude 로그인이 필요합니다. 위쪽 메뉴의 Jira 연결을 누르고 Claude Code 칸에서 로그인해 주세요.',
  timeout: '정해진 시간을 넘겨 멈췄습니다.',
  idle: '오랫동안 응답이 없어 멈췄습니다.',
  cancelled: '사용자가 중지했습니다.',
  format: 'Claude가 정해진 형식으로 답하지 않았습니다.',
  tools: '허용하지 않은 도구나 커넥터가 연결되어 실행을 멈췄습니다.',
  other: 'Claude 실행이 실패했습니다.',
};

export async function callClaude<T>(call: ClaudeCall, binary = 'claude'): Promise<ClaudeOutcome<T>> {
  let sessionId = call.resume ?? randomUUID();
  let result: any;
  let limit: UsageLimit | undefined;
  let toolProblem = '';
  let io: ProcessIo | undefined;
  /** 허락을 기다리는 요청 */
  const waiting = new Map<string, AbortController>();

  const permit = async (id: string, request: any) => {
    const controller = new AbortController();
    waiting.set(id, controller);
    io?.hold(true);
    const answer = await call.onAsk!({ id: String(request.tool_use_id ?? ''), tool: String(request.tool_name), input: request.input ?? {} }, controller.signal)
      .catch((error): Permission => ({ allow: false, message: `앱에서 처리하지 못했습니다: ${(error as Error).message}` }));
    waiting.delete(id);
    if (controller.signal.aborted) return;
    const response = answer.allow ? { behavior: 'allow', updatedInput: request.input } : { behavior: 'deny', message: answer.message };
    io?.write(`${JSON.stringify({ type: 'control_response', response: { subtype: 'success', request_id: id, response } })}\n`);
    if (!waiting.size) io?.hold(false);
  };

  const onLine = (line: string, kill: (reason: string) => void) => {
    let event: any;
    try {
      event = JSON.parse(line);
    } catch {
      return;
    }
    if (event.type === 'system' && event.subtype === 'init') {
      sessionId = event.session_id ?? sessionId;
      call.onSession?.(sessionId);
      const unexpected = (event.tools ?? []).filter((tool: string) => tool !== 'StructuredOutput' && !call.tools.includes(tool));
      if (unexpected.length || event.mcp_servers?.length) {
        toolProblem = [...unexpected, ...(event.mcp_servers ?? []).map((server: any) => server.name)].join(', ');
        kill('tools');
      }
    } else if (event.type === 'system' && event.subtype === 'permission_denied') {
      call.onActivity?.('error', `${event.tool_name} 사용이 차단됐습니다`);
    } else if (event.type === 'system' && event.subtype === 'thinking_tokens') {
      call.onActivity?.('thinking', '생각하는 중');
    } else if (event.type === 'assistant' && Array.isArray(event.message?.content)) {
      for (const block of event.message.content) {
        if (block.type !== 'tool_use') continue;
        if (['Edit', 'Write'].includes(block.name) && block.input?.file_path) call.onEdit?.(String(block.input.file_path));
        const text = describeTool(block.name, block.input ?? {}, call.cwd);
        if (text) call.onActivity?.('tool', text);
      }
    } else if (event.type === 'user' && Array.isArray(event.message?.content)) {
      for (const block of event.message.content) if (block.type === 'tool_result') call.onDone?.(String(block.tool_use_id));
    } else if (event.type === 'rate_limit_event') {
      limit = parseLimit(event.rate_limit_info);
      call.onLimit?.(limit);
    } else if (event.type === 'control_request' && event.request?.subtype === 'can_use_tool' && call.onAsk) {
      void permit(event.request_id, event.request);
    } else if (event.type === 'control_cancel_request') {
      waiting.get(event.request_id)?.abort();
      waiting.delete(event.request_id);
      if (!waiting.size) io?.hold(false);
    } else if (event.type === 'result') {
      result = event;
      io?.end();
    }
  };

  const env = cleanEnv();
  const finished = await runProcess({
    command: binary,
    args: buildArgs(call, sessionId),
    cwd: call.cwd,
    env,
    stdin: call.prompt,
    timeoutMs: call.timeoutMs,
    idleMs: call.idleMs,
    signal: call.signal,
    onLine,
    onStart: call.onStart,
    ...(call.onAsk && {
      onOpen: (opened: ProcessIo) => {
        io = opened;
        io.write(`${JSON.stringify({ type: 'user', message: { role: 'user', content: call.prompt } })}\n`);
      },
    }),
  }).finally(() => waiting.forEach((controller) => controller.abort()));

  const usage = addUsage(result);
  const fail = (reason: FailureReason, detail = ''): ClaudeOutcome<T> => ({
    ok: false,
    reason,
    message: detail ? `${MESSAGES[reason]} (${detail.slice(0, 300)})` : MESSAGES[reason],
    sessionId,
    usage,
  });
  if (toolProblem) return fail('tools', toolProblem);
  if (finished.killed) return fail(finished.killed as FailureReason);
  const text = String(result?.result ?? '') || finished.stderr.trim();
  if (finished.code !== 0 || !result || result.is_error) {
    if (/not logged in|\/login|authentication/i.test(text)) return fail('login');
    if (limit?.rejected || /(usage|session|weekly|5-hour) limit|limit reached/i.test(text)) return fail('limit');
    return fail('other', text || `종료 코드 ${finished.code}`);
  }
  if (!call.schema) return { ok: true, data: text as T, sessionId, usage };
  if (!result.structured_output || typeof result.structured_output !== 'object') return fail('format');
  return { ok: true, data: result.structured_output as T, sessionId, usage };
}
