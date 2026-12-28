import { execFile, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { DEFAULT_SETTINGS, expandHome, loadSettings, saveSettings } from './config.ts';
import { Jira } from './jira.ts';
import { EFFORTS } from './claude.ts';
import { isCodex } from './codex.ts';
import { isGemini } from './gemini.ts';
import { cleanEnv, runtimeEnv } from './process.ts';
import type { ClaudeStage, RepoConfig, Settings } from './types.ts';

const SERVICE = 'desk-crew';
const TOKEN = /^[\w.=+/:-]{20,1000}$/;

export class ConnectionError extends Error {}

export interface TokenStore {
  read(): Promise<string>;
  write(token: string): Promise<void>;
}

/** macOS 키체인. 토큰이 프로세스 목록에 보이지 않게 저장 명령은 표준 입력으로 넘긴다. */
export function keychain(service = SERVICE): TokenStore {
  return {
    read: () =>
      new Promise((resolve) => {
        execFile('/usr/bin/security', ['find-generic-password', '-s', service, '-w'], (error, stdout) => resolve(error ? '' : stdout.trim()));
      }),
    write(token) {
      if (!TOKEN.test(token)) throw new ConnectionError('토큰 형식이 올바르지 않습니다. 토큰 전체를 다시 복사해 주세요.');
      return new Promise((resolve, reject) => {
        const child = spawn('/usr/bin/security', ['-i'], { stdio: ['pipe', 'ignore', 'ignore'] });
        child.on('error', reject);
        child.on('close', async () => {
          if ((await this.read()) === token) resolve();
          else reject(new ConnectionError('키체인에 토큰을 저장하지 못했습니다. 키체인이 잠겨 있는지 확인해 주세요.'));
        });
        child.stdin.end(`add-generic-password -U -a jira -s ${service} -w "${token}"\n`);
      });
    },
  };
}

/** `회사`, `회사.atlassian.net`, 티켓 주소를 모두 `https://회사.atlassian.net`으로 맞춘다. */
export function siteOrigin(input: string): string {
  const text = input.trim();
  let host = '';
  try {
    host = new URL(/^https?:\/\//.test(text) ? text : `https://${text}`).hostname.toLowerCase();
  } catch {
    // 아래에서 같은 오류로 알린다.
  }
  if (/^[a-z0-9-]+$/.test(host)) host += '.atlassian.net';
  if (!/^[a-z0-9-]+\.atlassian\.net$/.test(host)) throw new ConnectionError('Jira 주소를 확인해 주세요. 예: https://회사이름.atlassian.net');
  return `https://${host}`;
}

async function findCloudId(site: string): Promise<string> {
  try {
    const response = await fetch(`${site}/_edge/tenant_info`, { redirect: 'error', signal: AbortSignal.timeout(15_000) });
    const { cloudId } = (await response.json()) as { cloudId?: unknown };
    if (typeof cloudId === 'string' && /^[\w-]+$/.test(cloudId)) return cloudId;
  } catch {
    // 아래에서 같은 오류로 알린다.
  }
  throw new ConnectionError(`${site}에서 Jira를 찾지 못했습니다. 주소와 인터넷 연결을 확인해 주세요.`);
}

export interface ClaudeStatus {
  ok: boolean;
  /** Claude Code가 설치되어 있지 않다 */
  missing?: boolean;
  /** 답을 받지 못해 로그인했는지 알 수 없다 */
  unknown?: boolean;
  message: string;
}

export function claudeStatus(): Promise<ClaudeStatus> {
  return new Promise((resolve) => {
    execFile('claude', ['auth', 'status'], { env: cleanEnv(), timeout: 15_000 }, (error, stdout) => {
      if ((error as NodeJS.ErrnoException | null)?.code === 'ENOENT') return resolve({ ok: false, missing: true, message: 'Claude Code가 설치되어 있지 않습니다.' });
      let loggedIn: unknown;
      try {
        // 계정 정보도 함께 오지만 로그인 여부만 쓴다.
        loggedIn = JSON.parse(stdout).loggedIn;
      } catch {
        return resolve({ ok: false, unknown: true, message: '로그인 상태를 확인하지 못했습니다.' });
      }
      resolve(loggedIn === true ? { ok: true, message: '로그인되어 있습니다.' } : { ok: false, message: '로그인이 필요합니다.' });
    });
  });
}

export interface ConnectionOptions {
  /** 실제 모드의 데이터 폴더. 연습 모드에서 연결해도 여기에 저장한다 */
  dataDir: string;
  /** 실제 모드로 실행 중이면 쓰고 있는 설정과 환경. 저장하면 다시 켜지 않아도 바로 적용한다 */
  live: () => { settings: Settings; env: Record<string, string> } | undefined;
  repos: () => RepoConfig[];
  /** 저장소를 더할 때 고칠 파일. 화면에 알려준다 */
  reposFile: string;
  /** 저장소 목록을 읽지 못한 이유. 없으면 빈 글 */
  reposProblem?: () => string;
  tokens?: TokenStore;
  claude?: typeof claudeStatus;
}

export class Connection {
  private readonly options: ConnectionOptions;
  private readonly tokens: TokenStore;

  constructor(options: ConnectionOptions) {
    this.options = options;
    this.tokens = options.tokens ?? keychain();
  }

  private settings(): Settings | undefined {
    const live = this.options.live();
    if (live) return live.settings;
    // 연습 모드만 쓰는 동안에는 실제 모드의 폴더를 만들지 않는다.
    return existsSync(join(this.options.dataDir, 'settings.json')) ? loadSettings(this.options.dataDir) : undefined;
  }

  async ready(): Promise<boolean> {
    const jira = this.settings()?.jira;
    return Boolean(jira?.email && jira.cloudId && (await this.tokens.read()));
  }

  async describe() {
    const settings = this.settings();
    const repos = this.options.repos();
    const [ready, token, claude] = await Promise.all([this.ready(), this.tokens.read(), (this.options.claude ?? claudeStatus)()]);
    const suggested = [...new Set(repos.map((repo) => join(dirname(repo.path), '.runtime', 'runtime.env')))].find((file) => existsSync(file));
    return {
      jira: { ready, email: settings?.jira.email ?? '', site: settings?.jira.siteUrl ?? '', hasToken: Boolean(token) },
      claude,
      runtimeEnv: settings?.runtimeEnv || (suggested?.replace(homedir(), '~') ?? ''),
      repos: repos.map(({ id, path, description }) => ({ id, path, description, found: existsSync(join(path, '.git')) })),
      reposFile: this.options.reposFile.replace(homedir(), '~'),
      reposProblem: this.options.reposProblem?.() ?? '',
    };
  }

  /** 에이전트마다 쓰는 모델과 노력. 연습 모드에서도 실제 모드의 값을 보여주고 고친다 */
  choices(): Pick<Settings, 'models' | 'efforts'> {
    const { models, efforts } = this.settings() ?? DEFAULT_SETTINGS;
    return { models, efforts };
  }

  choose(stage: string, model: string, effort: string): Pick<Settings, 'models' | 'efforts'> {
    if (!Object.hasOwn(DEFAULT_SETTINGS.models, stage)) throw new ConnectionError('모델을 고를 수 없는 에이전트입니다.');
    if (!/^[A-Za-z][\w.:[\]-]{0,99}$/.test(model)) throw new ConnectionError('모델 이름이 올바르지 않습니다.');
    if ((isCodex(model) || isGemini(model)) && stage !== 'review') throw new ConnectionError('Codex와 Gemini는 리뷰 에이전트에서만 고를 수 있습니다.');
    if (effort && !EFFORTS.includes(effort)) throw new ConnectionError('노력 값이 올바르지 않습니다.');
    const { models, efforts } = structuredClone(this.choices());
    models[stage as ClaudeStage] = model;
    efforts[stage as ClaudeStage] = effort;
    saveSettings(this.options.dataDir, { models, efforts });
    const live = this.options.live();
    if (live) Object.assign(live.settings, { models, efforts });
    return { models, efforts };
  }

  /** 실제로 티켓을 읽어 본 뒤에만 저장한다. 토큰을 비워 두면 저장된 토큰을 쓴다. */
  async connect(input: { email: string; site: string; token: string; runtimeEnv: string }): Promise<{ tickets: number }> {
    const email = input.email.trim();
    if (!/^[^\s@:]+@[^\s@:]+$/.test(email)) throw new ConnectionError('Atlassian에 로그인할 때 쓰는 이메일을 적어 주세요.');
    const siteUrl = siteOrigin(input.site);
    const typed = input.token.trim();
    if (typed && !TOKEN.test(typed)) throw new ConnectionError('토큰 형식이 올바르지 않습니다. 토큰 전체를 다시 복사해 주세요.');
    const token = typed || (await this.tokens.read());
    if (!token) throw new ConnectionError('API 토큰을 붙여넣어 주세요.');
    const runtime = input.runtimeEnv.trim();
    let env: Record<string, string>;
    try {
      env = runtimeEnv(expandHome(runtime));
    } catch {
      throw new ConnectionError(`Node·Java 경로 파일을 읽지 못했습니다: ${runtime}`);
    }

    const cloudId = await findCloudId(siteUrl);
    const current = this.settings()?.jira;
    const jira = { ...(current ?? DEFAULT_SETTINGS.jira), email, siteUrl, cloudId };
    const tickets = await new Jira(jira, async () => token).list();

    if (typed) await this.tokens.write(typed);
    saveSettings(this.options.dataDir, { jira, runtimeEnv: runtime });
    const live = this.options.live();
    if (live) {
      Object.assign(live.settings.jira, jira);
      live.settings.runtimeEnv = runtime;
      Object.assign(live.env, env);
    }
    return { tickets: tickets.length };
  }
}
