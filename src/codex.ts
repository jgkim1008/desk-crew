import { execFile } from 'node:child_process';
import { lstatSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { extname, join, normalize, relative } from 'node:path';
import { SECRET_GLOBS } from './claude.ts';
import type { ClaudeOutcome, FailureReason, ReadCall } from './claude.ts';
import { cleanEnv, runProcess } from './process.ts';
import type { Usage } from './types.ts';

/** 설정에서 Claude 모델과 구분한다. `codex`는 Codex가 정하는 모델, `codex:이름`은 고른 모델이다. */
const PREFIX = /^codex(?::(.+))?$/;
export const isCodex = (model: string) => PREFIX.test(model);

const PROFILE = 'desk-crew';
/** 답을 만드는 데 필요 없고, 샌드박스 밖에서 움직이거나 사용자의 다른 서비스에 닿을 수 있는 기능 */
const OFF = [
  'apps', 'plugins', 'remote_plugin', 'hooks', 'image_generation', 'browser_use', 'browser_use_external', 'computer_use',
  'in_app_browser', 'multi_agent', 'goals', 'shell_snapshot', 'tool_suggest', 'skill_mcp_dependency_install',
  // 켜 두면 인터넷이 끊겼을 때 실패하지 않고 끝없이 다시 시도한다.
  'unbounded_connection_retries',
];

/** Claude Code의 규칙 글자를 Codex의 경로로 바꾼다. `/`로 시작하면 전체 경로, 폴더 없이 이름만 있으면 모든 폴더에서 찾는다. */
function denied(globs: string[], cwd: string): { inside: string[]; anywhere: string[] } {
  const inside: string[] = [];
  const anywhere: string[] = [];
  for (const glob of globs) {
    if (glob.startsWith('~/')) anywhere.push(join(homedir(), glob.slice(2)));
    else if (glob.startsWith('/')) anywhere.push(normalize(glob).replace(/^\/+/, '/'));
    else if (glob.split('/').includes('..')) anywhere.push(join(cwd, glob));
    else inside.push(glob.includes('/') ? glob.replace(/^\.\//, '') : `**/${glob}`);
  }
  // 같은 경로가 두 번 나오면 Codex가 시작되지 않는다.
  const tidy = (paths: string[]) => [...new Set(paths.map((path) => path.replace(/(?<=.)\/$/, '')))];
  return { inside: tidy(inside), anywhere: tidy(anywhere) };
}

const table = (entries: [string, string][]) => `{${entries.map(([name, value]) => `${JSON.stringify(name)}=${value}`).join(', ')}}`;

/** `--sandbox`를 함께 주면 아래의 읽기 차단이 무시되므로 쓰지 않는다. */
export function codexArgs(call: ReadCall, schemaFile: string): string[] {
  const model = PREFIX.exec(call.model)?.[1];
  // git 기록에는 지금은 지운 비밀 파일도 남아 있을 수 있다.
  const { inside, anywhere } = denied([...SECRET_GLOBS, '**/.git', '**/.git/**', ...(call.denyRead ?? [])], call.cwd);
  const deny = (paths: string[]) => paths.map((path): [string, string] => [path, '"deny"']);
  const files = table([
    [':minimal', '"read"'],
    [':workspace_roots', table([['.', '"read"'], ...deny(inside)])],
    ...(call.readAlso ?? []).map((path): [string, string] => [path, '"read"']),
    ...[...(call.editOnly ?? []), ...(call.writeIn ?? [])].map((path): [string, string] => [path, '"write"']),
    // 기본값은 임시 폴더를 읽고 쓰게 둔다.
    ...deny(['/private/tmp', '/private/var/folders', ...anywhere]),
  ]);
  const config = {
    default_permissions: JSON.stringify(PROFILE),
    [`permissions.${PROFILE}.filesystem`]: files,
    [`permissions.${PROFILE}.network.enabled`]: 'false',
    approval_policy: '"never"',
    'shell_environment_policy.inherit': '"core"',
    allow_login_shell: 'false',
    // 저장소 규칙은 앱이 골라 준 것만 읽는다.
    project_doc_max_bytes: '0',
    'skills.include_instructions': 'false',
    'skills.bundled.enabled': 'false',
  };
  return [
    'exec', '--json', '--ephemeral', '--ignore-user-config', '--ignore-rules', '--strict-config', '--skip-git-repo-check',
    '--web-search', 'disabled', '--no-subagents', '--no-read-memories', '--color', 'never',
    ...OFF.flatMap((feature) => ['--disable', feature]),
    ...Object.entries(config).flatMap(([name, value]) => ['-c', `${name}=${value}`]),
    ...(model ? [`--model=${model}`] : []),
    ...(call.effort ? [`--effort=${call.effort}`] : []),
    `--output-schema=${schemaFile}`,
    '-',
  ];
}

const TOOLS_NOTE = `[이번 실행에서 파일을 읽는 방법]
- 파일은 셸 명령(rg, sed, cat, ls)으로 읽습니다. 글에 나오는 Read, Grep, Glob은 이것을 뜻합니다.
- 이미지는 view_image로 봅니다.
- 읽는 데 필요한 명령만 실행합니다. 빌드, 테스트, git은 실행하지 않습니다.
- `;
const READ_ONLY = '파일을 고치거나 인터넷에 접속할 수 없고, 비밀 파일은 막혀 있습니다. 막히면 돌아가지 말고 넘어가세요.';

/** 고칠 수 있는 파일을 알려준다. 막는 일은 샌드박스가 한다. */
export function editNote(call: Pick<ReadCall, 'cwd' | 'editOnly' | 'writeIn'>): string {
  const name = (path: string) => `  - ${relative(call.cwd, path)}`;
  return `아래 파일만 만들거나 고칠 수 있습니다. 다른 파일을 쓰거나 파일을 지우고 옮기는 일은 막혀 있습니다. 막히면 돌아가지 말고 답에 적으세요.
${[...(call.editOnly ?? []).map(name), ...(call.writeIn ?? []).map((path) => `${name(path)}/ 안의 새 파일`)].join('\n')}
- 인터넷에 접속할 수 없고, 비밀 파일은 막혀 있습니다.`;
}
/**
 * Codex는 `[id]`처럼 규칙 글자가 든 이름에 쓰기를 허락하지 못한다. 그런 파일은 임시 폴더의 사본을 고치게 하고, 끝나면 앱이 제자리에 넣는다.
 */
interface StandIn {
  path: string;
  copy: string;
  /** 사본을 만들 때의 내용. 없던 파일이면 비어 있다 */
  before?: Buffer;
}
const contents = (path: string) => (lstatSync(path, { throwIfNoEntry: false })?.isFile() ? readFileSync(path) : undefined);
const same = (a?: Buffer, b?: Buffer) => (a && b ? a.equals(b) : a === b);

function standIns(call: ReadCall, folder: string): StandIn[] {
  return (call.editOnly ?? []).filter((path) => /[*?[\]{}]/.test(path)).map((path, index) => {
    const copy = join(folder, `${index + 1}${extname(path)}`);
    const before = contents(path);
    if (before) writeFileSync(copy, before);
    return { path, copy, before };
  });
}

export const canWrite = (call: Pick<ReadCall, 'editOnly' | 'writeIn'>) => Boolean(call.editOnly?.length || call.writeIn?.length);

/** 고친 사본만 제자리에 넣는다. 그 사이 사용자가 저장한 파일은 덮어쓰지 않고 돌려준다. */
function putBack(copies: StandIn[]): string[] {
  const kept: string[] = [];
  for (const { path, copy, before } of copies) {
    // 사본을 링크로 바꿔 놓았으면 파일이 아니므로 넣지 않는다.
    const after = contents(copy);
    if (!after || same(after, before)) continue;
    if (same(contents(path), before)) writeFileSync(path, after);
    else kept.push(path);
  }
  return kept;
}

function codexPrompt(call: ReadCall, copies: StandIn[]): string {
  const rules = call.rulesFile ? `[지켜야 할 규칙]\n${readFileSync(call.rulesFile, 'utf8')}\n\n` : '';
  const note = TOOLS_NOTE + (canWrite(call) ? `파일은 apply_patch로 고칩니다. sed -i처럼 임시 파일을 만드는 명령은 막혀 있습니다.\n- ${editNote(call)}` : READ_ONLY);
  const moved = copies.length ? `\n- 아래 파일은 이름 때문에 제자리에서 고칠 수 없습니다. 화살표 뒤의 사본을 고치거나 만들면 앱이 제자리에 넣습니다.\n${copies.map(({ path, copy }) => `  - ${relative(call.cwd, path)} → ${copy}`).join('\n')}` : '';
  return `${rules}${note}${moved}\n\n[할 일]\n${call.prompt}`;
}

/** Codex는 빠져도 되는 항목을 받지 않는다. 대신 비워 둘 수 있게 바꾼다. */
export function strictSchema(schema: any): any {
  if (schema.type === 'array' && schema.items) return { ...schema, items: strictSchema(schema.items) };
  if (schema.type !== 'object' || !schema.properties) return schema;
  const needed = new Set(schema.required ?? []);
  const properties = Object.fromEntries(Object.entries<any>(schema.properties).map(([name, inner]) => {
    const strict = strictSchema(inner);
    return [name, needed.has(name) ? strict : { ...strict, type: [strict.type, 'null'] }];
  }));
  return { ...schema, properties, required: Object.keys(properties) };
}

/** 비워 둔 항목을 없던 것으로 되돌린다. */
function withoutNulls(value: any): any {
  if (Array.isArray(value)) return value.map(withoutNulls);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).filter(([, inner]) => inner !== null).map(([name, inner]) => [name, withoutNulls(inner)]));
}

/** 셸을 부르는 앞부분을 떼고 명령만 짧게 보여준다. 읽은 내용은 남기지 않는다. */
export function describeCommand(command: string): string {
  const inner = /^\S*sh -l?c (['"]?)([\s\S]*)\1$/.exec(command)?.[2] ?? command;
  return `${inner.replace(/\s+/g, ' ').slice(0, 160)} 실행 중`;
}

/** 단계를 통째로 맡겼을 때만 맞는 안내 */
export const HOW = '에이전트 설정에서 이 단계의 모델을 Claude로 바꾸고 이어서 실행할 수도 있습니다.';
const MESSAGES: Record<FailureReason, string> = {
  limit: 'Codex 사용 한도에 도달했습니다.',
  paused: `Codex 사용 한도에 도달했습니다. 한도가 풀린 뒤 이어서 실행해 주세요. ${HOW}`,
  login: `Codex 로그인이 필요합니다. 위쪽 메뉴의 LLM 연결을 눌러 로그인해 주세요. ${HOW}`,
  timeout: '정해진 시간을 넘겨 멈췄습니다.',
  idle: '오랫동안 응답이 없어 멈췄습니다.',
  cancelled: '사용자가 중지했습니다.',
  format: 'Codex가 정해진 형식으로 답하지 않았습니다.',
  tools: 'Codex가 허용하지 않은 도구를 써서 실행을 멈췄습니다.',
  other: `Codex 실행이 실패했습니다. ${HOW}`,
};
const MISSING = `Codex가 설치되어 있지 않습니다. 위쪽 메뉴의 LLM 연결에서 설치할 수 있습니다. ${HOW}`;

export async function callCodex<T>(call: ReadCall, binary = 'codex'): Promise<ClaudeOutcome<T>> {
  let sessionId = '';
  let answer = '';
  let problem = '';
  let finishedTurn = false;
  const usage: Usage = { calls: 1, inputTokens: 0, outputTokens: 0, costUsd: 0 };
  const fail = (reason: FailureReason, detail = ''): ClaudeOutcome<T> =>
    ({ ok: false, reason, message: detail ? `${MESSAGES[reason]} (${detail.slice(0, 300)})` : MESSAGES[reason], sessionId, usage });

  const onLine = (line: string, kill: (reason: string) => void) => {
    let event: any;
    try {
      event = JSON.parse(line);
    } catch {
      return;
    }
    const item = event.item ?? {};
    if (event.type === 'thread.started') sessionId = String(event.thread_id ?? '');
    else if (event.type === 'turn.completed') {
      finishedTurn = true;
      usage.inputTokens += event.usage?.input_tokens ?? 0;
      usage.outputTokens += event.usage?.output_tokens ?? 0;
    } else if (event.type === 'turn.failed' || event.type === 'error') problem = String(event.error?.message ?? event.message ?? '');
    // Codex에 들어 있는 목록 조회도 mcp_tool_call로 나온다.
    else if (item.type === 'file_change' && canWrite(call)) {
      if (event.type === 'item.completed') for (const change of item.changes ?? []) {
        const path = copies.find(({ copy }) => copy === change.path)?.path ?? String(change.path);
        call.onActivity?.('tool', `${relative(call.cwd, path).slice(0, 160)} 고치는 중`);
      }
    } else if (['file_change', 'web_search'].includes(item.type) || (item.type === 'mcp_tool_call' && item.server !== 'codex')) {
      problem = item.type;
      kill('tools');
    } else if (event.type === 'item.started' && item.type === 'command_execution') call.onActivity?.('tool', describeCommand(String(item.command)));
    else if (item.type === 'reasoning') call.onActivity?.('thinking', '생각하는 중');
    else if (event.type === 'item.completed' && item.type === 'agent_message') answer = String(item.text ?? '');
  };

  let copies: StandIn[] = [];
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'desk-crew-codex-')));
  const schemaFile = join(folder, 'schema.json');
  try {
    writeFileSync(schemaFile, JSON.stringify(strictSchema(call.schema)));
    copies = standIns(call, folder);
    const originals = copies.map(({ path }) => path);
    const allowed = { ...call, editOnly: call.editOnly && [...call.editOnly.filter((path) => !originals.includes(path)), ...copies.map(({ copy }) => copy)] };
    const finished = await runProcess({
      command: binary,
      args: codexArgs(allowed, schemaFile),
      cwd: call.cwd,
      env: cleanEnv(),
      stdin: codexPrompt(call, copies),
      timeoutMs: call.timeoutMs,
      idleMs: call.idleMs,
      signal: call.signal,
      onLine,
      onStart: call.onStart,
    });
    const kept = putBack(copies);
    if (finished.killed) return fail(finished.killed as FailureReason, finished.killed === 'tools' ? problem : '');
    if (kept.length) return { ok: false, reason: 'other', message: `Codex가 고치는 동안 다른 곳에서도 저장한 파일이라 Codex가 고친 내용을 넣지 않았습니다. 이어서 실행하면 지금 내용에서 다시 고칩니다: ${kept.map((path) => relative(call.cwd, path)).join(', ')}`, sessionId: '', usage };
    if (finished.code !== 0 || !finishedTurn) {
      const text = problem || finished.stderr.trim().split('\n').at(-1) || `종료 코드 ${finished.code}`;
      if (/not logged in|codex login|log ?in again|sign in again|unauthorized|\b401\b/i.test(text)) return fail('login');
      if (/usage limit|rate limit|quota|limit reached/i.test(text)) return fail('paused');
      return fail('other', text);
    }
    let data: unknown;
    try {
      data = JSON.parse(answer);
    } catch {
      return fail('format');
    }
    return data && typeof data === 'object' ? { ok: true, data: withoutNulls(data) as T, sessionId, usage } : fail('format');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { ok: false, reason: 'login', message: MISSING, sessionId, usage };
    throw error;
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

export interface CodexStatus {
  installed: boolean;
  ready: boolean;
  /** 이 계정에서 고를 수 있는 모델 */
  models: { id: string; name: string }[];
}

/** 에이전트 설정에 보여줄 상태. 계정 정보는 읽지 않는다. */
export async function codexStatus(binary = 'codex'): Promise<CodexStatus> {
  const run = (args: string[]) => new Promise<{ code: unknown; output: string }>((resolve) => {
    execFile(binary, args, { cwd: homedir(), env: cleanEnv(), timeout: 10_000, maxBuffer: 64 * 1024 * 1024 }, (error, output) => resolve({ code: error?.code ?? (error ? 1 : 0), output }));
  });
  const [login, catalog] = await Promise.all([run(['login', 'status']), run(['debug', 'models'])]);
  if (login.code === 'ENOENT') return { installed: false, ready: false, models: [] };
  let models: CodexStatus['models'] = [];
  try {
    models = JSON.parse(catalog.output).models
      .filter((model: any) => model.visibility === 'list' && /^[\w.-]+$/.test(model.slug))
      .map((model: any) => ({ id: `codex:${model.slug}`, name: String(model.display_name ?? model.slug) }));
  } catch {
    // 목록을 못 읽어도 Codex가 정하는 모델은 쓸 수 있다.
  }
  return { installed: true, ready: login.code === 0, models };
}
