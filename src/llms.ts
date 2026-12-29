import { execFile } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { antigravityStatus } from './antigravity.ts';
import { codexStatus } from './codex.ts';
import { ConnectionError, claudeStatus, keychain } from './connection.ts';
import type { TokenStore } from './connection.ts';
import { geminiKey, geminiStatus } from './gemini.ts';
import { cleanEnv } from './process.ts';
import { LLMS } from './lineup.ts';
import { INSTALL_CLAUDE } from './setup.ts';
import type { Llm } from './types.ts';

/** 위쪽 메뉴의 "LLM 연결" 창. 로그인은 사용자가 보는 터미널에서 하고, 앱은 끝났는지만 확인한다. */

export const isLlm = (value: unknown): value is Llm => LLMS.includes(value as Llm);

export interface LlmStatus {
  installed: boolean;
  ready: boolean;
  /** 답을 받지 못해 로그인했는지 알 수 없다 */
  unknown?: boolean;
  /** Gemini를 샌드박스에서 돌릴 수 없는 방식으로 설치했다 */
  unsupported?: boolean;
  /** Gemini 키를 이 앱에 저장해 두었다 */
  saved?: boolean;
}

const quote = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`;
const brewOrNpm = (brew: string, npm: string) => `if command -v brew >/dev/null; then ${brew}; elif command -v npm >/dev/null; then ${npm}; else echo '설치에 필요한 Homebrew가 없습니다. brew.sh에서 먼저 설치해 주세요.'; false; fi`;

const NAMES: Record<Llm, string> = { claude: 'Claude Code', codex: 'Codex', antigravity: 'Antigravity', gemini: 'Gemini CLI' };
const INSTALL: Record<Llm, string> = {
  claude: `/bin/bash -c ${quote(INSTALL_CLAUDE)}`,
  codex: brewOrNpm('brew install --cask codex', 'npm install -g @openai/codex'),
  // Google의 공식 설치 방법
  antigravity: `/bin/bash -c ${quote('script=$(/usr/bin/curl -fsSL https://antigravity.google/cli/install.sh) && exec /bin/bash -c "$script"')}`,
  gemini: brewOrNpm('brew install gemini-cli', 'npm install -g @google/gemini-cli'),
};
/** Gemini는 로그인 명령 대신 API 키로 연결한다. */
const LOGIN: Partial<Record<Llm, string>> = { claude: 'claude auth login', codex: 'codex login', antigravity: 'agy login' };

/** 터미널에서 실행할 글. 앱이 로그인을 확인할 때와 같은 환경에서 돌려, 다른 설정 폴더에 로그인하지 않게 한다. */
export function terminalScript(llm: Llm, install: boolean, env = cleanEnv()): string {
  const name = NAMES[llm];
  const login = LOGIN[llm];
  const lines = [
    'clear',
    "stop() { printf '\\n%s\\n' \"$1\"; exit 1; }",
    ...(install ? [`printf '%s\\n\\n' ${quote(`${name}를 설치합니다. 몇 분 걸릴 수 있습니다.`)}`, `{ ${INSTALL[llm]}; } || stop ${quote(`${name}를 설치하지 못했습니다. 위의 내용을 확인한 뒤 데스크 크루에서 버튼을 다시 눌러 주세요.`)}`] : []),
    ...(login ? [`printf '\\n%s\\n\\n' ${quote('브라우저가 열리면 로그인해 주세요.')}`, `${login} || stop '로그인을 끝내지 못했습니다. 데스크 크루에서 버튼을 다시 눌러 주세요.'`] : []),
    `printf '\\n%s\\n' '다 됐습니다. 이 창을 닫고 데스크 크루로 돌아가세요.'`,
  ];
  // 방금 설치한 Claude Code와 Antigravity도 찾을 수 있게 한다.
  const path = `${env.PATH ?? ''}:${join(homedir(), '.local/bin')}`;
  const variables = Object.entries({ ...env, PATH: path }).map(([key, value]) => `${key}=${quote(value)}`).join(' ');
  return `#!/bin/bash\n/bin/rm -f "$0"\ncd ~\nexec /usr/bin/env -i ${variables} TERM="$TERM" /bin/bash -c ${quote(lines.join('\n'))}\n`;
}

/** 맥의 터미널 앱에서 새 창을 열어 실행한다. */
export function openTerminal(script: string): Promise<void> {
  const file = join(mkdtempSync(join(tmpdir(), 'desk-crew-login-')), 'login.command');
  writeFileSync(file, script, { mode: 0o700 });
  return new Promise((resolve, reject) => execFile('/usr/bin/open', ['-a', 'Terminal', file], (error) => (error ? reject(new ConnectionError('터미널을 열지 못했습니다.')) : resolve())));
}

/** 저장하기 전에 Google에 물어본다. 모델 목록만 읽으므로 사용량이 들지 않는다. */
async function checkGeminiKey(key: string): Promise<void> {
  let status = 0;
  try {
    status = (await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1', { headers: { 'x-goog-api-key': key }, redirect: 'error', signal: AbortSignal.timeout(15_000) })).status;
  } catch {
    throw new ConnectionError('Google에 접속하지 못했습니다. 인터넷 연결을 확인해 주세요.');
  }
  if ([400, 401, 403].includes(status)) throw new ConnectionError('Google이 이 키를 받아 주지 않았습니다. 키 전체를 다시 복사해 주세요.');
  if (status !== 200) throw new ConnectionError(`키를 확인하지 못했습니다. 잠시 뒤 다시 해 주세요. (${status})`);
}

export interface LlmOptions {
  keys?: TokenStore;
  shellKey?: () => Promise<string>;
  terminal?: (script: string) => Promise<void>;
  checkKey?: (key: string) => Promise<void>;
  claude?: typeof claudeStatus;
  codex?: () => Promise<{ installed: boolean; ready: boolean }>;
  antigravity?: () => Promise<{ installed: boolean; ready: boolean; unknown?: boolean }>;
  geminiBinary?: string;
}

export class Llms {
  private readonly options: LlmOptions;
  private readonly keys: TokenStore;

  constructor(options: LlmOptions = {}) {
    this.options = options;
    this.keys = options.keys ?? keychain('desk-crew-gemini', 'gemini');
  }

  /** 창에서 저장한 키를 먼저 쓰고, 없으면 로그인 셸에 적힌 키를 쓴다. */
  readonly geminiKey = async (): Promise<string> => (await this.keys.read()) || (this.options.shellKey ?? geminiKey)();

  gemini = () => geminiStatus({ binary: this.options.geminiBinary, key: this.geminiKey });

  async describe(llm: Llm): Promise<LlmStatus> {
    if (llm === 'claude') {
      const { ok, missing, unknown } = await (this.options.claude ?? claudeStatus)();
      return { installed: !missing, ready: ok, unknown };
    }
    if (llm === 'codex') {
      const { installed, ready } = await (this.options.codex ?? codexStatus)();
      return { installed, ready };
    }
    if (llm === 'antigravity') {
      const { installed, ready, unknown } = await (this.options.antigravity ?? antigravityStatus)();
      return { installed, ready, unknown };
    }
    const [status, saved] = await Promise.all([this.gemini(), this.keys.read()]);
    return { ...status, saved: Boolean(saved) };
  }

  async openLogin(llm: Llm): Promise<void> {
    const { installed, unsupported } = await this.describe(llm);
    const install = !installed || Boolean(unsupported);
    if (llm === 'gemini' && !install) throw new ConnectionError('Gemini는 로그인 대신 API 키로 연결합니다.');
    await (this.options.terminal ?? openTerminal)(terminalScript(llm, install));
  }

  async saveGeminiKey(typed: string): Promise<LlmStatus> {
    const key = typed.trim();
    if (!/^[\w.-]{20,200}$/.test(key)) throw new ConnectionError('API 키 형식이 올바르지 않습니다. 키 전체를 다시 복사해 주세요.');
    await (this.options.checkKey ?? checkGeminiKey)(key);
    await this.keys.write(key);
    return this.describe('gemini');
  }
}
