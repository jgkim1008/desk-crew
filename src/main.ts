import { execFile } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { antigravityStatus } from './antigravity.ts';
import { expandHome, loadRepos, loadSettings, saveSettings } from './config.ts';
import { Connection, ConnectionError, keychain } from './connection.ts';
import { openInDesktop } from './desktop.ts';
import { createDemoRepos, createDemoSessions, DemoTickets, FAKE_ADVISOR, FAKE_CLAUDE } from './demo/demo.ts';
import { Folders } from './folder.ts';
import { INSTALLED, loginPath, REAL_DIR, ROOT } from './installed.ts';
import { makeInstaller } from './installer.ts';
import { Jira } from './jira.ts';
import { Llms } from './llms.ts';
import { Pipeline } from './pipeline.ts';
import { cleanEnv, runtimeEnv } from './process.ts';
import { createApp } from './server.ts';
import { Sessions } from './sessions.ts';
import { Setup } from './setup.ts';
import { Store } from './store.ts';
import type { RepoConfig, Settings } from './types.ts';

const quiet = process.argv.includes('--no-open');
const REPOS = join(ROOT, 'config/repos.json');
// 안내 화면에서 Claude Code를 설치하면 이 폴더에 들어간다. 앱을 다시 켜지 않아도 찾을 수 있게 넣어 둔다.
process.env.PATH = INSTALLED ? loginPath() : `${process.env.PATH}:${join(homedir(), '.local/bin')}`;
const pipelines: Pipeline[] = [];
const setup = new Setup();
const llms = new Llms();
/** 이 앱이 쓰는 포트. 검증 명령이 접속하지 못하게 막는다 */
const ports: number[] = [];

function notify(title: string, message: string): void {
  // 티켓 제목 같은 외부 글자가 스크립트로 해석되지 않게 인자로 넘긴다.
  const script = ['on run argv', 'display notification (item 2 of argv) with title (item 1 of argv)', 'end run'];
  execFile('/usr/bin/osascript', [...script.flatMap((line) => ['-e', line]), title, message.slice(0, 200)], () => {});
}

/** 저장소 목록 파일. 설치한 앱은 저장소에서 켠 앱이 적어 둔 파일이나 데이터 폴더의 파일을 쓴다. */
function reposFile(): string {
  if (!INSTALLED) return REPOS;
  const saved = existsSync(join(REAL_DIR, 'settings.json')) ? loadSettings(REAL_DIR).reposFile : '';
  return saved && existsSync(saved) ? saved : join(REAL_DIR, 'repos.json');
}

let reposProblem = '';
/** 저장소를 등록하지 않아도 폴더를 골라 일할 수 있으므로, 설치한 앱은 목록이 없거나 잘못돼도 켜고 이유를 알린다. */
function realRepos(): RepoConfig[] {
  const file = reposFile();
  if (!INSTALLED) return loadRepos(file);
  reposProblem = '';
  try {
    return existsSync(file) ? loadRepos(file) : [];
  } catch (error) {
    reposProblem = (error as Error).message;
    return [];
  }
}

/** Finder에서 파일을 골라 보여준다. */
const reveal = (file: string): void => void execFile('/usr/bin/open', ['-R', file], () => {});

/** 켜져 있는 실제 모드의 설정. 연습 화면에서 연결해도 바로 반영한다 */
let live: { settings: Settings; env: Record<string, string> } | undefined;

class AlreadyRunning extends Error {}

/** 연습 모드나 실제 모드를 켜고 주소를 돌려준다. */
async function launch(demo: boolean): Promise<string> {
  const dataDir = demo ? join(homedir(), '.desk-crew-demo') : REAL_DIR;
  const settings = loadSettings(dataDir);
  const port = demo ? settings.port + 1 : settings.port;
  const url = `http://127.0.0.1:${port}`;
  // 다른 창에서 따로 켠 반대쪽 모드의 포트도 함께 막는다.
  ports.push(port, demo ? port - 1 : port + 1);

  if (demo) mkdirSync(join(dataDir, 'repos'), { recursive: true });
  const repos = demo ? createDemoRepos(join(dataDir, 'repos')) : realRepos();
  const env = runtimeEnv(demo ? '' : expandHome(settings.runtimeEnv));
  if (!demo) live = { settings, env };
  const tokens = keychain();
  const tickets = demo ? new DemoTickets() : new Jira(settings.jira, tokens.read);
  const connection = new Connection({
    dataDir: REAL_DIR,
    live: () => live,
    repos: demo ? realRepos : () => repos,
    reposFile: reposFile(),
    reposProblem: () => reposProblem,
    tokens,
  });
  const store = new Store(dataDir);
  const openSession = demo ? undefined : (session: string, cwd: string) => openInDesktop(session, cwd, cleanEnv());
  const claudeDir = expandHome(env.CLAUDE_CONFIG_DIR || '~/.claude');
  const sessions = new Sessions(demo ? createDemoSessions(dataDir) : join(claudeDir, 'projects'), join(dataDir, 'sessions.json'));
  const pipeline = new Pipeline({
    store, settings, repos, tickets, dataDir, env, notify, ports,
    claudeBinary: demo ? FAKE_CLAUDE : undefined,
    codexBinary: demo ? FAKE_ADVISOR : undefined,
    antigravityBinary: demo ? FAKE_ADVISOR : undefined,
    gemini: demo ? { binary: FAKE_ADVISOR, key: async () => 'demo' } : { key: llms.geminiKey },
    openSession,
    pastTurns: async (session) => {
      await sessions.refresh();
      return (await sessions.turns(session, 20)).turns;
    },
  });
  // 연습 모드의 가짜 Claude가 사용자의 파일을 건드리지 않게 연습용 폴더만 고르게 한다.
  const folders = new Folders({ dataDir, settings, root: demo ? join(dataDir, 'repos') : homedir(), rootAllowed: demo });
  const server = createApp({ folders, sessions, openSession, store, pipeline, tickets, repos, dataDir, demo, connection, llms, setup, openReal: demo ? openReal : undefined, makeInstaller, reveal });

  await new Promise<void>((resolve, reject) => {
    server.once('error', (error: NodeJS.ErrnoException) => reject(error.code === 'EADDRINUSE' ? new AlreadyRunning(url) : error));
    server.listen(port, '127.0.0.1', resolve);
  });
  pipelines.push(pipeline);
  if (!demo && !INSTALLED && settings.reposFile !== REPOS) saveSettings(dataDir, { reposFile: REPOS });
  if (!demo && reposProblem) notify('저장소 목록을 읽지 못했습니다', 'Jira 연결 창에서 이유를 볼 수 있습니다. 폴더를 골라서 하는 일은 그대로 됩니다.');
  // 포트를 잡은 뒤에 복구해야 먼저 켜진 앱의 작업을 끝내지 않는다.
  await pipeline.recover();
  // 모델 목록을 받는 데 몇 초 걸려, 에이전트 설정을 열기 전에 받아 둔다.
  if (!demo) void antigravityStatus();
  console.log(`${demo ? '연습 모드로 ' : ''}실행했습니다: ${url}\n끝내려면 Ctrl+C를 누르세요.`);
  return url;
}

let real: Promise<string> | undefined;
function openReal(): Promise<string> {
  real ??= launch(false).catch((error) => {
    if (error instanceof AlreadyRunning) return error.message;
    real = undefined;
    throw new ConnectionError(`실제 모드를 켜지 못했습니다. ${(error as Error).message}`);
  });
  return real;
}

// 터미널 창을 닫은 뒤에는 글을 쓸 곳이 없다. 그 오류로 아래 정리가 끊기지 않게 한다.
for (const stream of [process.stdout, process.stderr]) stream.on('error', () => {});

/** npm으로 켜면 Ctrl+C 한 번이 두 번 전달된다. 이만큼 지난 뒤에 다시 누른 것만 바로 끄라는 뜻으로 본다. */
const REPEAT_MS = 1500;
/** 설치한 앱에서 정리를 기다리는 시간. Claude를 강제로 끝내는 데 걸리는 5초보다 길어야 한다 */
const STOP_MS = 12_000;
let stopping = 0;
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
  process.on(signal, () => {
    if (stopping && Date.now() - stopping > REPEAT_MS) process.exit(1);
    void stop();
  });
}

async function stop(): Promise<void> {
  if (stopping) return;
  stopping = Date.now();
  // 창에는 Ctrl+C를 다시 누르는 길이 없어, 네트워크 명령이 멈춰 있어도 끝나게 시간을 정해 둔다.
  if (INSTALLED) setTimeout(() => process.exit(1), STOP_MS);
  await Promise.all([setup.stop(), ...pipelines.map((pipeline) => pipeline.shutdown())]);
  process.exit(0);
}

// 설치한 앱의 창이 갑자기 꺼지면 입력이 끊긴다. 이쪽만 남아 있지 않게 함께 끝낸다.
if (INSTALLED) process.stdin.on('end', stop).on('error', stop).resume();

try {
  const url = await launch(process.argv.includes('--demo'));
  if (!quiet) execFile('/usr/bin/open', [url], () => {});
} catch (error) {
  // 설정 오류는 긴 내부 기록 없이 이유만 보여준다.
  console.error(error instanceof AlreadyRunning ? `이미 실행 중입니다: ${error.message}` : (error as Error).message);
  process.exit(1);
}
