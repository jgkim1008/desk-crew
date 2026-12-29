import { execFile } from 'node:child_process';
import { accessSync, constants, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, delimiter, dirname, join, normalize, relative, isAbsolute } from 'node:path';
import { SECRET_GLOBS } from './claude.ts';
import { canWrite, editNote, HOW } from './codex.ts';
import type { ClaudeOutcome, FailureReason, ReadCall } from './claude.ts';
import { cleanEnv, runProcess } from './process.ts';
import type { Usage } from './types.ts';

/** 설정에서 다른 모델과 구분한다. `gemini`는 Gemini가 정하는 모델, `gemini:이름`은 고른 모델이다. */
const PREFIX = /^gemini(?::(.+))?$/;
export const isGemini = (model: string) => PREFIX.test(model);

const TOOLS = ['read_file', 'read_many_files', 'glob', 'grep_search', 'list_directory'];
const EDIT_TOOLS = ['replace', 'write_file'];
const policyOf = (tools: string[]) => `[[rule]]
toolName = "*"
decision = "deny"
priority = 1

[[rule]]
toolName = ${JSON.stringify(tools)}
decision = "allow"
priority = 900
`;
/** 사용자와 저장소의 Gemini 설정보다 앞선다. */
const SETTINGS = {
  security: { auth: { selectedType: 'gemini-api-key' } },
  general: { enableAutoUpdate: false, enableAutoUpdateNotification: false },
  privacy: { usageStatisticsEnabled: false },
  telemetry: { enabled: false },
  hooksConfig: { enabled: false },
  skills: { enabled: false },
  experimental: { enableAgents: false },
  // 저장소의 .env가 보내는 주소나 키를 바꾸지 못하게 한다.
  advanced: { ignoreLocalEnv: true },
  // 저장소 규칙은 앱이 골라 준 것만 읽는다.
  context: { fileName: ['desk-crew-does-not-load-this.md'] },
};

export const quote = (path: string) => `"${path.replace(/["\\]/g, '\\$&')}"`;
export const real = (path: string) => {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
};

const literal = (text: string) => text.replace(/[a-z]|[.+*?^${}()|[\]\\"]/gi, (char) => {
  // 맥의 파일 이름은 대소문자를 가리지 않는다.
  if (/[a-z]/i.test(char)) return `[${char.toLowerCase()}${char.toUpperCase()}]`;
  return char === '"' ? '.' : `[${'^\\]'.includes(char) ? '\\' : ''}${char}]`;
});
const wild = (text: string) => text.replace(/\/\*\*\/|\*\*|\*|\?|\[!?[^\]/\\^]+\]|[^*?[/]+|[[/]/g, (part) => {
  if (part === '/**/') return '/(.*/)?';
  if (part === '**') return '.*';
  if (part === '*') return '[^/]*';
  if (part === '?') return '[^/]';
  if (part.length < 3 || !part.startsWith('[')) return literal(part);
  // [id]는 글자 묶음일 수도, Next.js의 폴더 이름일 수도 있어 둘 다 막는다.
  const group = part.slice(1, -1).replace(/^!/, '^');
  return `([${group.toLowerCase()}]|[${group.toUpperCase()}]|${literal(part)})`;
});

/** Claude Code의 규칙 글자를 샌드박스의 정규식으로 바꾼다. 폴더에 걸리면 그 안의 파일도 막는다. */
export function globPatterns(glob: string, cwd: string): string[] {
  const rule = glob.replace(/\/+$/, '');
  let base = cwd;
  let rest = rule.includes('/') ? rule : `**/${rule}`;
  if (rule.startsWith('~/')) [base, rest] = [homedir(), rule.slice(2)];
  else if (rule.startsWith('/')) [base, rest] = ['/', rule.replace(/^\/+/, '')];
  // 앞쪽의 정해진 폴더는 링크를 따라간 실제 위치로도 막는다.
  const parts = normalize(rest).split('/');
  const first = parts.findIndex((part) => /[*?[]/.test(part));
  const fixed = join(base, ...(first < 0 ? parts : parts.slice(0, first)));
  const tail = first < 0 ? '' : `/${parts.slice(first).join('/')}`;
  return [...new Set([fixed, real(fixed)])].map((path) => `^${path === '/' ? '' : literal(path)}${wild(tail)}(/.*)?$`);
}

/** 실행 파일을 읽는 데 필요한 폴더. 홈 폴더에 설치한 Node나 Gemini도 읽을 수 있어야 한다. */
export function programFolders(path: string): string[] {
  const file = real(path);
  const modules = file.indexOf('/node_modules/');
  if (modules > 0) return [file.slice(0, modules + '/node_modules'.length)];
  return basename(dirname(file)) === 'bin' ? [dirname(file), join(dirname(dirname(file)), 'lib')] : [dirname(file)];
}

/** 뒤에 적은 규칙이 앞의 규칙을 이긴다. Gemini의 도구 제한이 뚫려도 파일은 이 규칙이 지킨다. */
export function geminiProfile(call: Pick<ReadCall, 'cwd' | 'readAlso' | 'denyRead' | 'editOnly' | 'writeIn'>, home: string, programs: string[] = []): string {
  const cwd = real(call.cwd);
  const folders = (paths: string[]) => paths.map((path) => `(subpath ${quote(path)})`).join(' ');
  // git 기록에는 지금은 지운 비밀 파일도 남아 있을 수 있다. 저장소의 Gemini 설정은 다른 프로그램을 띄울 수 있다.
  // 이름만 적은 규칙을 모든 곳에 걸면 시스템 인증서(.pem)까지 막혀 접속하지 못한다.
  const also = (call.readAlso ?? []).map(real);
  const hidden = [cwd, ...also].flatMap((folder) => [...SECRET_GLOBS, '**/.git', '**/.gemini', ...(call.denyRead ?? [])].flatMap((glob) => globPatterns(glob, folder)));
  return [
    '(version 1)',
    '(allow default)',
    '(deny file-write*)',
    `(allow file-write* ${folders([home, '/dev', ...(call.writeIn ?? []).map(real)])})`,
    // 아직 없는 파일은 폴더의 실제 위치로 적는다.
    ...(call.editOnly ?? []).map((path) => `(allow file-write* (literal ${quote(join(real(dirname(path)), basename(path)))}))`),
    `(deny file-read-data ${folders(['/Users', '/Volumes', '/private/tmp', '/private/var/folders', homedir()])})`,
    `(allow file-read-data ${folders([cwd, home, ...also, ...programs])})`,
    // file-read*로 막으면 위의 file-read-data 허용이 이긴다. 있는지도 모르게 해야 Gemini가 설정을 찾다 멈추지 않는다.
    `(deny file-read-data file-read-metadata file-test-existence file-write* ${[...new Set(hidden)].map((pattern) => `(regex #"${pattern}")`).join(' ')})`,
    `(deny process-exec* ${folders(['/bin', '/sbin', '/usr/bin', '/usr/sbin', '/System'])})`,
    '(allow process-exec* (literal "/usr/bin/env"))',
    '(deny network-outbound (remote ip "localhost:*"))',
    // Docker 같은 프로그램의 소켓에 닿으면 샌드박스 밖의 파일을 읽을 수 있다. 주소를 찾는 데 쓰는 것만 연다.
    '(deny network-outbound (remote unix-socket))',
    '(allow network-outbound (literal "/private/var/run/mDNSResponder"))',
    '(deny mach-lookup (global-name "com.apple.SecurityServer") (global-name "com.apple.securityd.xpc") (global-name "com.apple.coreservices.launchservicesd"))',
    '(deny appleevent-send)',
  ].join('\n');
}

const TOOLS_NOTE = `[이번 실행에서 파일을 읽는 방법]
- 글에 나오는 Read, Grep, Glob은 read_file, grep_search, glob을 뜻합니다. 이미지도 read_file로 봅니다.
- 이 글의 \\@는 @를 뜻합니다. 앱이 붙인 표시이니 잘못으로 지적하거나 파일에 옮겨 적지 마세요.
- `;
const READ_ONLY = '파일을 고치거나 명령을 실행하거나 인터넷에 접속할 수 없고, 비밀 파일은 막혀 있습니다. 막히면 돌아가지 말고 넘어가세요.';

function geminiPrompt(call: ReadCall): string {
  const rules = call.rulesFile ? `[지켜야 할 규칙]\n${readFileSync(call.rulesFile, 'utf8')}\n\n` : '';
  const note = TOOLS_NOTE + (canWrite(call) ? `글에 나오는 Edit, Write는 replace, write_file을 뜻합니다. 명령은 실행할 수 없습니다.\n- ${editNote(call)}` : READ_ONLY);
  const body = `${rules}${note}\n\n[할 일]\n${call.prompt}\n\n[답하는 형식]\n설명이나 코드 표시 없이, 아래 JSON 스키마에 맞는 JSON 하나만 답하세요. 문장은 한국어로 씁니다.\n${JSON.stringify(call.schema)}`;
  // Gemini는 @ 뒤의 글을 파일 이름으로 보고 그 내용을 붙인다.
  return body.replace(/(?<!\\)@/g, '\\@');
}

/** 답이 형식에 맞는지 확인한다. Gemini에는 형식을 강제하는 기능이 없다. prompts.ts에서 쓰는 만큼만 안다. */
export function matches(schema: any, value: unknown): boolean {
  if (schema.enum && !schema.enum.includes(value)) return false;
  if (schema.type === 'array') return Array.isArray(value) && value.every((item) => matches(schema.items ?? {}, item));
  if (schema.type === 'object') {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    return (schema.required ?? []).every((name: string) => Object.hasOwn(value, name))
      && Object.entries(schema.properties ?? {}).every(([name, inner]) => !Object.hasOwn(value, name) || matches(inner, (value as any)[name]));
  }
  if (schema.type === 'integer') return Number.isInteger(value);
  return !schema.type || typeof value === schema.type;
}

const VERBS: Record<string, string> = { replace: '고치는 중', write_file: '쓰는 중', read_file: '읽는 중', read_many_files: '읽는 중', glob: '파일 찾는 중', grep_search: '검색 중', list_directory: '폴더 보는 중' };

function describe(name: string, input: Record<string, unknown>, cwd: string): string {
  const raw = String(input.file_path ?? input.pattern ?? input.dir_path ?? '');
  const target = isAbsolute(raw) ? relative(cwd, raw) || '.' : raw;
  return `${target.slice(0, 160)} ${VERBS[name] ?? `${name} 시도`}`.trim();
}

const MESSAGES: Record<FailureReason, string> = {
  limit: 'Gemini 사용 한도에 도달했습니다.',
  paused: `Gemini 사용 한도에 도달했거나, 이 API 키로는 쓸 수 없는 모델입니다. 한도가 풀린 뒤 이어서 실행하거나 다른 모델을 골라 주세요. ${HOW}`,
  login: `Gemini API 키가 없거나 올바르지 않습니다. 위쪽 메뉴의 LLM 연결에서 키를 넣어 주세요. ${HOW}`,
  timeout: '정해진 시간을 넘겨 멈췄습니다.',
  idle: '오랫동안 응답이 없어 멈췄습니다.',
  cancelled: '사용자가 중지했습니다.',
  format: `Gemini가 정해진 형식으로 답하지 않았습니다. ${HOW}`,
  tools: 'Gemini가 허용하지 않은 도구를 써서 실행을 멈췄습니다.',
  other: `Gemini 실행이 실패했습니다. ${HOW}`,
};
const UNSUPPORTED = `이 방식으로 설치한 Gemini CLI는 쓸 수 없습니다. 위쪽 메뉴의 LLM 연결에서 다시 설치해 주세요. ${HOW}`;
const MISSING = `Gemini CLI가 설치되어 있지 않습니다. 위쪽 메뉴의 LLM 연결에서 설치할 수 있습니다. ${HOW}`;

export function findProgram(name: string): string | undefined {
  const paths = name.includes('/') ? [name] : (cleanEnv().PATH ?? '').split(delimiter).filter(Boolean).map((folder) => join(folder, name));
  return paths.find((path) => {
    try {
      accessSync(path, constants.X_OK);
      return true;
    } catch {
      return false;
    }
  });
}

/** 샌드박스 안에서는 셸을 막으므로, 셸 스크립트로 된 실행 파일은 쓸 수 없다. */
const isShellScript = (path: string) => /^#!.*\b(ba|da|k|z)?sh\b/.test(readFileSync(path).subarray(0, 200).toString().split('\n')[0]);

/**
 * 다른 곳에 저장하거나 화면과 기록에 남기지 않는다.
 * 사용자가 무료 키를 유료 키로 바꾸면 바로 쓰도록, 앱이 켜질 때 받은 값보다 로그인 셸에 적힌 값을 먼저 쓴다.
 */
export async function geminiKey(shell = process.env.SHELL || '/bin/zsh'): Promise<string> {
  const mark = '__DESK_CREW_KEY__';
  const output = await new Promise<string>((resolve) => {
    const child = execFile(shell, ['-ilc', `printf '\\n${mark}%s\\n' "$GEMINI_API_KEY"`], { env: cleanEnv(), timeout: 10_000, killSignal: 'SIGKILL' }, (_, stdout) => resolve(stdout));
    child.stdin?.end();
  });
  return output.split('\n').find((line) => line.startsWith(mark))?.slice(mark.length).trim() || process.env.GEMINI_API_KEY || '';
}

/** 답에서 형식에 맞는 JSON을 찾는다. 앞뒤에 설명이 붙거나 문장 안에 줄바꿈이 그대로 들어 있을 때가 있다. */
export function findAnswer(schema: object, answer: string): object | undefined {
  // 할 일을 보낼 때 붙인 표시를 그대로 옮겨 적기도 한다.
  const text = answer.replace(/\\{1,2}@/g, '@');
  for (let start = text.indexOf('{'); start >= 0; start = text.indexOf('{', start + 1)) {
    let depth = 0;
    let quoted = false;
    let json = '';
    for (let at = start; at < text.length; at += 1) {
      const char = text[at];
      if (quoted && char === '\\') {
        json += char + (text[at += 1] ?? '');
        continue;
      }
      if (char === '"') quoted = !quoted;
      json += quoted && char < ' ' ? JSON.stringify(char).slice(1, -1) : char;
      if (!quoted && char === '{') depth += 1;
      if (!quoted && char === '}' && (depth -= 1) === 0) break;
    }
    try {
      const data = JSON.parse(json);
      if (matches(schema, data)) return data;
    } catch {
      // 다음 중괄호부터 다시 찾는다.
    }
  }
  return undefined;
}

export interface GeminiOptions {
  binary?: string;
  key?: () => Promise<string>;
}

export async function callGemini<T>(call: ReadCall, { binary = 'gemini', key = geminiKey }: GeminiOptions = {}): Promise<ClaudeOutcome<T>> {
  let sessionId = '';
  let answer = '';
  let result: any;
  const usage: Usage = { calls: 1, inputTokens: 0, outputTokens: 0, costUsd: 0 };
  const fail = (reason: FailureReason, detail = ''): ClaudeOutcome<T> =>
    ({ ok: false, reason, message: detail ? `${MESSAGES[reason]} (${detail.slice(0, 300)})` : MESSAGES[reason], sessionId, usage });

  const program = findProgram(binary);
  if (!program) return { ok: false, reason: 'login', message: MISSING, sessionId, usage };
  if (isShellScript(program)) return { ok: false, reason: 'login', message: UNSUPPORTED, sessionId, usage };
  const secret = await key();
  if (!secret) return fail('login');

  const onLine = (line: string) => {
    let event: any;
    try {
      event = JSON.parse(line);
    } catch {
      return;
    }
    if (event.type === 'init') sessionId = String(event.session_id ?? '');
    else if (event.type === 'message' && event.role === 'assistant') answer = event.delta ? answer + event.content : String(event.content);
    else if (event.type === 'tool_use') {
      // 도구를 쓰기 전에 한 말은 답이 아니다.
      answer = '';
      // 제목을 바꾸는 도구다. 막혀 있고, 보여줄 내용도 없다.
      if (event.tool_name !== 'update_topic') call.onActivity?.('tool', describe(String(event.tool_name), event.parameters ?? {}, call.cwd));
    } else if (event.type === 'result') {
      result = event;
      usage.inputTokens = event.stats?.input_tokens ?? 0;
      usage.outputTokens = event.stats?.output_tokens ?? 0;
    }
  };

  const home = realpathSync(mkdtempSync(join(tmpdir(), 'desk-crew-gemini-')));
  try {
    const settings = join(home, 'settings.json');
    const policy = join(home, 'policy.toml');
    writeFileSync(settings, JSON.stringify(SETTINGS));
    writeFileSync(policy, policyOf(canWrite(call) ? [...TOOLS, ...EDIT_TOOLS] : TOOLS));
    const programs = [program, findProgram('node')].flatMap((path) => (path ? programFolders(path) : []));
    const finished = await runProcess({
      command: '/usr/bin/sandbox-exec',
      args: [
        '-p', geminiProfile(call, home, programs), program,
        '--output-format', 'stream-json', '--skip-trust', '--admin-policy', policy, '--extensions', 'none', '--allowed-mcp-server-names', 'none',
        '--model', PREFIX.exec(call.model)?.[1] ?? 'auto',
        ...(call.readAlso ?? []).flatMap((path) => ['--include-directories', path]),
      ],
      cwd: call.cwd,
      env: { ...cleanEnv(), TMPDIR: home, GEMINI_CLI_HOME: home, GEMINI_CLI_SYSTEM_SETTINGS_PATH: settings, GEMINI_API_KEY: secret },
      stdin: geminiPrompt(call),
      timeoutMs: call.timeoutMs,
      idleMs: call.idleMs,
      signal: call.signal,
      onLine,
      onStart: call.onStart,
    });
    if (finished.killed) return fail(finished.killed as FailureReason);
    if (finished.code !== 0 || result?.status !== 'success') {
      const text = `${finished.stderr}\n${result?.error?.message ?? ''}`.replaceAll(secret, '');
      if (/api key not valid|API_KEY_INVALID|PERMISSION_DENIED|UNAUTHENTICATED|must specify the GEMINI_API_KEY/i.test(text)) return fail('login');
      if (/free_tier[^\n]*limit: 0\b/i.test(text)) {
        return { ok: false, reason: 'other', message: '연결된 Gemini API 키가 무료 키라 이 모델을 쓸 수 없습니다. aistudio.google.com에서 이 키에 결제를 연결하거나, 위쪽 메뉴의 LLM 연결에서 유료 키로 바꾸거나, 에이전트 설정에서 다른 모델을 골라 주세요.', sessionId, usage };
      }
      if (/quota|RESOURCE_EXHAUSTED|rate limit/i.test(text)) return fail('paused');
      return fail('other', /\b\w*Error: ([^\n{]+)/.exec(text)?.[1]?.trim() ?? `종료 코드 ${finished.code}`);
    }
    const data = findAnswer(call.schema, answer);
    return data ? { ok: true, data: data as T, sessionId, usage } : fail('format');
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

export interface GeminiStatus {
  installed: boolean;
  ready: boolean;
  /** 샌드박스에서 돌릴 수 없는 방식으로 설치했다 */
  unsupported?: boolean;
}

/** 에이전트 설정에 보여줄 상태. 키가 맞는지는 실행할 때 확인한다. */
export async function geminiStatus({ binary = 'gemini', key = geminiKey }: GeminiOptions = {}): Promise<GeminiStatus> {
  const program = findProgram(binary);
  const installed = Boolean(program);
  if (program && isShellScript(program)) return { installed, ready: false, unsupported: true };
  return { installed, ready: installed && Boolean(await key()) };
}
