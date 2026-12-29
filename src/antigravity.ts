import { execFile } from 'node:child_process';
import { closeSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, readSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ClaudeOutcome, FailureReason, ReadCall } from './claude.ts';
import { canWrite, editNote, HOW } from './codex.ts';
import { findAnswer, findProgram, geminiProfile, matches, programFolders, quote, real } from './gemini.ts';
import { cleanEnv, runProcess } from './process.ts';
import type { Usage } from './types.ts';

/** Google Antigravity의 명령어(agy). `antigravity`는 Antigravity가 정하는 모델, `antigravity:이름`은 고른 모델이다. */
const PREFIX = /^antigravity(?::(.+))?$/;
export const isAntigravity = (model: string) => PREFIX.test(model);

const SEARCH_TOOL = fileURLToPath(new URL('./search-tool.mjs', import.meta.url));
const SERVER = 'desk-crew';
const ALIASES = ['/System/Volumes', '/.nofollow', '/.vol'];
const LOGIN_KEYCHAIN = 'Library/Keychains/login.keychain-db';

function isScript(program: string): boolean {
  // agy는 300MB가 넘어 앞의 두 글자만 읽는다.
  const file = openSync(program, 'r');
  try {
    const start = Buffer.alloc(2);
    readSync(file, start, 0, 2, 0);
    return start.toString() === '#!';
  } finally {
    closeSync(file);
  }
}

/**
 * 뒤에 적은 규칙이 앞의 규칙을 이긴다. Gemini와 같은 규칙에 로그인을 확인하는 길만 더한다.
 * 로그인에 쓰는 security를 AI가 부르지 못하는 것은 셸이 막혀 있고, 다른 프로그램을 띄우는 설정을 고칠 수 없기 때문이다.
 */
function profile(call: ReadCall, home: string, program: string): string {
  const node = findProgram(process.execPath)!;
  return [
    geminiProfile(call, home, programFolders(node)),
    `(allow file-read-data ${[program, realpathSync(program), SEARCH_TOOL, join(homedir(), LOGIN_KEYCHAIN)].map((path) => `(literal ${quote(path)})`).join(' ')})`,
    // 설정, 확장, 훅은 다른 프로그램을 띄울 수 있다. 폴더째 바꿔치기하는 것도 막는다.
    `(deny file-write* (subpath ${quote(join(home, '.gemini/config'))}) (subpath ${quote(join(home, 'work'))}) (literal ${quote(join(home, '.gemini/antigravity-cli/settings.json'))}))`,
    `(deny file-write-unlink (literal ${quote(join(home, '.gemini'))}) (literal ${quote(join(home, '.gemini/antigravity-cli'))}))`,
    `(allow file-write* (subpath ${quote(join(home, '.gemini/config/projects'))}))`,
    '(allow process-exec* (literal "/usr/bin/security"))',
    '(allow mach-lookup (global-name "com.apple.SecurityServer"))',
    // 시험과 연습에 쓰는 가짜 프로그램만 env로 켠다.
    ...(isScript(program) ? [] : ['(deny process-exec* (literal "/usr/bin/env"))']),
  ].join('\n');
}

/**
 * 읽을 곳의 바깥에 있는 폴더들. agy는 허용도 금지도 하지 않은 파일을 만나면 답 없이 끝내고, 금지한 파일이면 막힌 채 이어서 한다.
 * 그래서 AI가 흔히 열어 볼 만한 바깥을 미리 금지로 적어 둔다.
 */
function around(readable: string[]): string[] {
  const holds = (folder: string) => readable.some((path) => path === folder || path.startsWith(folder === '/' ? '/' : `${folder}/`));
  const outside = new Set<string>();
  for (const path of readable) {
    for (let folder = dirname(path); ; folder = dirname(folder)) {
      try {
        for (const name of readdirSync(folder)) if (!holds(real(join(folder, name)))) outside.add(join(folder, name));
      } catch {
        // 목록을 볼 수 없는 폴더는 건너뛴다.
      }
      if (folder === '/') break;
    }
  }
  return [...outside];
}

/** 사용자의 설정, 확장, 지난 대화가 섞이지 않게 빈 홈 폴더에서 돌린다. 로그인은 키체인에 있어 그대로 쓴다. */
function fillHome(call: ReadCall, home: string, cwd: string): { work: string; schema: string } {
  // 작업 폴더에서 바로 켜면 그 안의 지침, 훅, 확장을 스스로 읽는다. 저장소 규칙은 앱이 골라 준 것만 읽는다.
  const work = join(home, 'work');
  for (const folder of [work, join(home, 'Library/Keychains'), join(home, '.gemini/antigravity-cli'), join(home, '.gemini/config')]) mkdirSync(folder, { recursive: true });
  symlinkSync(join(homedir(), LOGIN_KEYCHAIN), join(home, LOGIN_KEYCHAIN));
  // 로그인 키체인은 agy가 읽어야 해서 샌드박스로 막지 못한다. 금지 규칙은 대소문자만 바꿔도 비껴가므로, 읽을 곳만 적어 둔다.
  const readable = [cwd, ...(call.readAlso ?? []).map(real)];
  // 맡기지 않은 파일을 고치려 할 때 끝나지 않고 막힌 것을 알게, 작업 폴더의 쓰기는 여기서 열고 샌드박스가 파일마다 막는다.
  const writable = canWrite(call) ? [cwd, ...(call.writeIn ?? []).map(real)] : [];
  const allow = [...readable, join(home, '.gemini/antigravity-cli/mcp')].map((path) => `read_file(${path})`)
    .concat(writable.map((path) => `write_file(${path})`), `mcp(${SERVER}/*)`);
  const deny = [
    'command(*)', 'read_url(*)', 'execute_url(*)', 'download_url(*)', ...(canWrite(call) ? [] : ['write_file(*)']),
    ...[join(homedir(), 'Library'), join(home, 'Library'), ...ALIASES, ...around([...readable, home])].map((path) => `read_file(${path})`),
  ];
  writeFileSync(join(home, '.gemini/antigravity-cli/settings.json'), JSON.stringify({ trustedWorkspaces: [work], allowNonWorkspaceAccess: false, permissions: { allow, deny } }));
  const args = [SEARCH_TOOL, ...readable];
  writeFileSync(join(home, '.gemini/config/mcp_config.json'), JSON.stringify({ mcpServers: { [SERVER]: { command: process.execPath, args } } }));
  const schema = join(home, 'schema.json');
  writeFileSync(schema, JSON.stringify(call.schema));
  return { work, schema };
}

function promptOf(call: ReadCall, cwd: string): string {
  const rules = call.rulesFile ? `[지켜야 할 규칙]\n${readFileSync(call.rulesFile, 'utf8')}\n\n` : '';
  const write = canWrite(call) ? `글에 나오는 Edit, Write는 파일을 고치고 만드는 도구를 뜻합니다.\n- ${editNote(call)}` : '파일을 고치거나 인터넷에 접속할 수 없고, 비밀 파일은 막혀 있습니다. 막히면 돌아가지 말고 넘어가세요.';
  return `${rules}[이번 실행에서 파일을 읽는 방법]
- 작업 폴더는 ${cwd} 입니다. 지금 열린 빈 폴더가 아닙니다. 파일을 열 때는 이 경로를 앞에 붙이고, 답에는 작업 폴더 기준의 짧은 경로를 링크 없이 적으세요.
- 글에 나오는 Read는 read_file을 뜻합니다. 이미지도 read_file로 봅니다.
- 글에 나오는 Grep, Glob은 ${SERVER} 서버의 search_text, list_files를 뜻합니다. 파일을 찾을 때는 이 두 도구만 쓰세요.
- 명령 실행과 서브에이전트는 쓰지 않습니다. 막혀 있어 시간만 걸립니다.
- ${write}

[할 일]
${call.prompt}

[답하는 형식]
문장은 한국어로 씁니다. 일을 모두 끝낸 뒤 정해진 형식으로 한 번만 답하세요.`;
}

const MESSAGES: Record<FailureReason, string> = {
  limit: 'Antigravity 사용 한도에 도달했습니다.',
  paused: `Antigravity 사용 한도에 도달했습니다. 한도가 풀린 뒤 이어서 실행해 주세요. ${HOW}`,
  login: `Antigravity 로그인이 필요합니다. 위쪽 메뉴의 LLM 연결을 눌러 로그인해 주세요. ${HOW}`,
  timeout: '정해진 시간을 넘겨 멈췄습니다.',
  idle: '오랫동안 응답이 없어 멈췄습니다.',
  cancelled: '사용자가 중지했습니다.',
  format: `Antigravity가 정해진 형식으로 답하지 않았습니다. ${HOW}`,
  tools: 'Antigravity가 허용하지 않은 도구를 써서 실행을 멈췄습니다.',
  other: `Antigravity 실행이 실패했습니다. ${HOW}`,
};
const MISSING = `Antigravity가 설치되어 있지 않습니다. 위쪽 메뉴의 LLM 연결에서 설치할 수 있습니다. ${HOW}`;

const VERBS: Record<string, string> = { read_file: '읽는 중', edit_file: '고치는 중', write_file: '쓰는 중' };

/** 화면에 보여줄 짧은 글. 보여줄 것이 없는 도구는 비운다. */
function describe(tool: { name?: string; parameters?: Record<string, any> }, cwd: string, home: string): string {
  const { name = '', parameters = {} } = tool;
  const input = parameters.Arguments ?? {};
  if (parameters.ToolName === 'search_text') return `${String(input.text ?? '').slice(0, 160)} 검색 중`;
  if (parameters.ToolName === 'list_files') return `${String(input.name || input.folder || '.').slice(0, 160)} 파일 찾는 중`;
  const raw = String(parameters.Path ?? '');
  // 도구의 설명서처럼 앱이 만든 폴더의 파일을 읽는 것은 알리지 않는다.
  if (raw.startsWith(home)) return '';
  const target = isAbsolute(raw) ? relative(cwd, raw) || '.' : raw;
  return `${target.slice(0, 160)} ${VERBS[name] ?? `${name} 시도`}`.trim();
}

function run(binary: string, args: string[], timeout: number, signal?: AbortSignal): Promise<{ code: unknown; output: string; late: boolean }> {
  return new Promise((resolve) => {
    execFile(binary, args, { cwd: homedir(), env: cleanEnv(), timeout, signal }, (error, output) => resolve({ code: error?.code ?? (error ? 1 : 0), output, late: Boolean(error?.killed) })).stdin?.end();
  });
}

export async function callAntigravity<T>(call: ReadCall, binary = 'agy'): Promise<ClaudeOutcome<T>> {
  let sessionId = '';
  let result: any;
  const usage: Usage = { calls: 1, inputTokens: 0, outputTokens: 0, costUsd: 0 };
  const fail = (reason: FailureReason, detail = ''): ClaudeOutcome<T> =>
    ({ ok: false, reason, message: detail ? `${MESSAGES[reason]} (${detail.slice(0, 300)})` : MESSAGES[reason], sessionId, usage });

  const program = findProgram(binary);
  if (!program) return { ok: false, reason: 'login', message: MISSING, sessionId, usage };
  // 로그인이 풀린 채로 부르면 브라우저를 열려고 기다리기만 한다.
  const login = await run(program, ['login', '--status'], 15_000, call.signal);
  if (call.signal?.aborted) return fail('cancelled');
  if (login.late) return fail('other', '로그인했는지 확인하는 데 너무 오래 걸렸습니다. 잠시 뒤 이어서 실행해 주세요.');
  if (login.code !== 0) return fail('login');

  const cwd = realpathSync(call.cwd);
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'desk-crew-antigravity-')));
  const onLine = (line: string) => {
    let event: any;
    try {
      event = JSON.parse(line);
    } catch {
      return;
    }
    const step = event.step_update;
    if (event.event === 'init') sessionId = String(event.conversation_id ?? '');
    else if (step?.step_type === 'tool' && step.state === 'ACTIVE') {
      const text = describe(step.tool_info ?? { name: step.tool_name }, cwd, home);
      if (text) call.onActivity?.('tool', text);
    } else if (event.event === 'result') {
      result = event.result ?? {};
      usage.inputTokens = result.usage?.input_tokens ?? 0;
      usage.outputTokens = result.usage?.output_tokens ?? 0;
    }
  };
  try {
    const { work, schema } = fillHome(call, home, cwd);
    const model = PREFIX.exec(call.model)?.[1];
    const effort = call.effort === 'max' ? 'xhigh' : call.effort;
    const finished = await runProcess({
      command: '/usr/bin/sandbox-exec',
      args: [
        '-p', profile(call, home, program), program,
        '--no-server', '--input-format', 'stream-json', '--output-format', 'stream-json', '--json-schema', schema,
        '--disable-slash-commands', '--mode', 'accept-edits', '--log-file', join(home, 'agy.log'),
        ...(model ? ['--model', model] : []),
        ...(effort ? ['--effort', effort] : []),
      ],
      cwd: work,
      env: { ...cleanEnv(), HOME: home, TMPDIR: home },
      stdin: `${JSON.stringify({ event: 'user', message: { content: promptOf(call, cwd) } })}\n`,
      timeoutMs: call.timeoutMs,
      idleMs: call.idleMs,
      signal: call.signal,
      onLine,
      onStart: call.onStart,
    });
    if (finished.killed) return fail(finished.killed as FailureReason);
    if (finished.code !== 0 || result?.status !== 'SUCCESS') {
      const text = `${result?.error ?? ''}\n${finished.stderr}`.trim();
      if (/authentication required|not signed in|not logged in|UNAUTHENTICATED/i.test(text)) return fail('login');
      if (/quota|RESOURCE_EXHAUSTED|rate limit|limit reached/i.test(text)) return fail('paused');
      if (/invalid model selection/i.test(text)) return fail('other', '이 계정에서 쓸 수 없는 모델이나 노력입니다. 에이전트 설정에서 다시 골라 주세요.');
      return fail('other', text.split('\n')[0] || `종료 코드 ${finished.code}`);
    }
    const data = result.structured_output && matches(call.schema, result.structured_output) ? result.structured_output : findAnswer(call.schema, String(result.response ?? ''));
    if (!data && result.denied_actions?.length) return fail('other', '허용하지 않은 파일이나 도구를 쓰려다 답 없이 끝났습니다. 이어서 실행하면 다시 합니다.');
    return data ? { ok: true, data: data as T, sessionId, usage } : fail('format');
  } finally {
    try {
      rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch {
      // 임시 폴더를 못 지웠다고 받은 답을 버리지 않는다.
    }
  }
}

export interface AntigravityStatus {
  installed: boolean;
  ready: boolean;
  /** 답이 늦어 로그인했는지 알 수 없다 */
  unknown?: boolean;
  /** 이 계정에서 고를 수 있는 모델 */
  models: { id: string; name: string }[];
}

/** `agy models`의 답. 노력마다 나뉜 이름을 하나로 모은다. 노력은 화면에서 따로 고른다. */
export function parseModels(output: string): AntigravityStatus['models'] {
  const models = new Map<string, string>();
  for (const line of output.split('\n')) {
    const [, id, name] = /^([a-z][\w.-]*)\t(.+)$/.exec(line.trim()) ?? [];
    if (id) models.set(`antigravity:${id.replace(/-(low|medium|high|xhigh)$/, '')}`, name.replace(/ \((Low|Medium|High|XHigh)\)$/, ''));
  }
  return [...models].map(([id, name]) => ({ id, name }));
}

/** 모델 목록은 받는 데 몇 초가 걸려, 받아 둔 것을 먼저 보여주고 뒤에서 새로 받는다. */
const lists = new Map<string, AntigravityStatus['models']>();

/** 에이전트 설정에 보여줄 상태. 계정 정보는 읽지 않는다. */
export async function antigravityStatus(binary = 'agy'): Promise<AntigravityStatus> {
  const program = findProgram(binary);
  if (!program) return { installed: false, ready: false, models: [] };
  const { code, late } = await run(program, ['login', '--status'], 15_000);
  const ready = code === 0;
  if (!ready) return { installed: true, ready, ...(late && { unknown: true }), models: [] };
  const fresh = run(program, ['models'], 20_000).then(({ output }) => {
    const models = parseModels(output);
    if (models.length) lists.set(program, models);
    return models;
  });
  return { installed: true, ready, models: lists.get(program) ?? await fresh };
}
