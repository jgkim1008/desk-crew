import { execFile, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { areAdvisors } from './advice.ts';
import { DEFAULT_SETTINGS, expandHome, loadSettings, saveSettings } from './config.ts';
import { Jira } from './jira.ts';
import { EFFORTS } from './claude.ts';
import { cleanEnv, runtimeEnv } from './process.ts';
import { customGuide, guideSource, JOBS, MAX_AGENTS } from './crew.ts';
import type { AgentJob, ClaudeStage, CustomAgent, RepoConfig, Settings } from './types.ts';

const SERVICE = 'desk-crew';
const TOKEN = /^[\w.=+/:-]{20,1000}$/;

export class ConnectionError extends Error {}

export interface TokenStore {
  read(): Promise<string>;
  write(token: string): Promise<void>;
}

/** macOS 키체인. 토큰이 프로세스 목록에 보이지 않게 저장 명령은 표준 입력으로 넘긴다. */
export function keychain(service = SERVICE, account = 'jira'): TokenStore {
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
        child.stdin.end(`add-generic-password -U -a ${account} -s ${service} -w "${token}"\n`);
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

/** 화면과 기록에서 다른 것과 헷갈리는 이름 */
const TAKEN = ['Claude', 'Codex', 'Gemini', 'Antigravity', '분석', '계획', '구현', '검증', '리뷰', '커밋'];

const plain = (name: string) => name.replace(/\s/g, '').toLowerCase();

function checkModel(model: string, effort: string): void {
  if (!/^[A-Za-z][\w.:[\]-]{0,99}$/.test(model)) throw new ConnectionError('모델 이름이 올바르지 않습니다.');
  if (effort && !EFFORTS.includes(effort)) throw new ConnectionError('노력 값이 올바르지 않습니다.');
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
  choices(): Pick<Settings, 'models' | 'efforts' | 'advisors' | 'autoAdvise' | 'together'> & { crew: (CustomAgent & { guide: string; path: string })[] } {
    const { models, efforts, advisors, autoAdvise, together, agents } = this.settings() ?? DEFAULT_SETTINGS;
    const { dataDir } = this.options;
    return { models, efforts, advisors, autoAdvise, together, crew: agents.map((agent) => ({ ...agent, guide: guideSource(dataDir, agent.id), path: customGuide(dataDir, agent.id).replace(homedir(), '~') })) };
  }

  private save(changes: Partial<Settings>): void {
    saveSettings(this.options.dataDir, changes);
    const live = this.options.live();
    if (live) Object.assign(live.settings, changes);
  }

  choose(stage: string, model: string, effort: string): Pick<Settings, 'models' | 'efforts'> {
    if (!Object.hasOwn(DEFAULT_SETTINGS.models, stage)) throw new ConnectionError('모델을 고를 수 없는 에이전트입니다.');
    // 검증 에이전트는 비워 두면 쓰지 않는다.
    if (model || stage !== 'verify') checkModel(model, effort);
    const { models, efforts } = structuredClone(this.choices());
    models[stage as ClaudeStage] = model;
    efforts[stage as ClaudeStage] = effort;
    this.save({ models, efforts });
    return { models, efforts };
  }

  /** 계획을 함께 고민할 다른 회사의 AI. auto면 계획을 쓸 때마다 의견을 받는다. */
  chooseAdvisors(models: unknown, auto: boolean): Pick<Settings, 'advisors' | 'autoAdvise'> {
    if (!areAdvisors(models)) throw new ConnectionError('함께 고민할 AI는 Codex, Gemini, Antigravity에서 하나씩 고를 수 있습니다.');
    const changes = { advisors: models, autoAdvise: auto && models.length > 0 };
    this.save(changes);
    return changes;
  }

  /** 분석이나 리뷰를 함께 볼 다른 회사의 AI. 비우면 맡은 에이전트 혼자 한다. */
  chooseTogether(stage: string, models: unknown): Pick<Settings, 'together'> {
    if (stage !== 'analyze' && stage !== 'review') throw new ConnectionError('함께 볼 수 없는 에이전트입니다.');
    if (!areAdvisors(models)) throw new ConnectionError('함께 볼 AI는 Codex, Gemini, Antigravity에서 하나씩 고를 수 있습니다.');
    const together = { ...this.choices().together, [stage]: models };
    this.save({ together });
    return { together };
  }

  /** 에이전트를 만들거나 고친다. before는 고치기 시작할 때의 지침이다. */
  saveAgent(input: { id: string; name: string; job: string; model: string; effort: string; on: boolean; guide: string; before: string }) {
    const { dataDir } = this.options;
    const agents = this.settings()?.agents ?? [];
    const old = agents.find((agent) => agent.id === input.id);
    if (input.id && !old) throw new ConnectionError('지운 에이전트입니다. 창을 닫고 다시 열어 주세요.');
    if (!old && agents.length >= MAX_AGENTS) throw new ConnectionError(`에이전트는 ${MAX_AGENTS}개까지 만들 수 있습니다.`);
    const name = input.name.trim().replace(/\s+/g, ' ');
    if (!name || name.length > 20) throw new ConnectionError('이름을 20자 안으로 적어 주세요.');
    if ([...TAKEN, ...agents.filter((agent) => agent !== old).map((agent) => agent.name)].some((taken) => plain(taken) === plain(name))) throw new ConnectionError('이미 쓰고 있는 이름입니다. 다른 이름을 적어 주세요.');
    if (!JOBS.includes(input.job as AgentJob)) throw new ConnectionError('할 일을 골라 주세요.');
    checkModel(input.model, input.effort);
    if (!input.guide.trim()) throw new ConnectionError('지침을 적어 주세요.');
    const id = old?.id ?? `my-${randomBytes(4).toString('hex')}`;
    if (old && guideSource(dataDir, id) !== input.before) throw new ConnectionError('고치는 동안 지침 파일이 다른 곳에서 바뀌어 저장하지 않았습니다. 쓴 내용을 복사해 두고 "쓴 내용 버리기"를 누른 뒤 다시 고쳐 주세요.');
    const file = customGuide(dataDir, id);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(`${file}.tmp`, `${input.guide.replaceAll('\r\n', '\n').trimEnd()}\n`);
    renameSync(`${file}.tmp`, file);
    const agent: CustomAgent = { id, name, job: input.job as AgentJob, model: input.model, effort: input.effort, on: input.on };
    this.save({ agents: old ? agents.map((item) => (item === old ? agent : item)) : [...agents, agent] });
    return { ...this.choices(), saved: id };
  }

  removeAgent(id: string) {
    const agents = this.settings()?.agents ?? [];
    if (!agents.some((agent) => agent.id === id)) throw new ConnectionError('이미 지운 에이전트입니다.');
    this.save({ agents: agents.filter((agent) => agent.id !== id) });
    rmSync(dirname(customGuide(this.options.dataDir, id)), { recursive: true, force: true });
    return this.choices();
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
