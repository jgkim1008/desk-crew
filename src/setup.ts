import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { ConnectionError, claudeStatus } from './connection.ts';
import { cleanEnv, runProcess } from './process.ts';

/** 처음 쓰는 사람이 터미널 없이 준비를 끝내게 한다. 모두 사용자가 버튼을 눌렀을 때만 실행한다. */

export type SetupStep = 'tools' | 'claude' | 'login';
export const isStep = (value: unknown): value is SetupStep => ['tools', 'claude', 'login'].includes(value as string);

/** Claude Code 공식 설치 방법. 받다가 끊긴 스크립트를 실행하지 않게 다 받은 뒤에 실행한다. */
export const INSTALL_CLAUDE = 'script=$(/usr/bin/curl -fsSL https://claude.ai/install.sh) && exec /bin/bash -c "$script"';

const COMMANDS: Record<SetupStep, [string, ...string[]]> = {
  // Apple의 설치 창만 열고 바로 끝난다.
  tools: ['/usr/bin/xcode-select', '--install'],
  claude: ['/bin/bash', '-c', INSTALL_CLAUDE],
  // 브라우저를 열고 로그인이 끝날 때까지 기다린다.
  login: ['claude', 'auth', 'login'],
};
const FAILED: Record<SetupStep, string> = {
  tools: 'Apple 명령줄 도구의 설치 창을 열지 못했습니다.',
  claude: 'Claude Code를 설치하지 못했습니다. 인터넷 연결을 확인하고 다시 눌러주세요.',
  login: '로그인을 끝내지 못했습니다. 다시 눌러주세요.',
};
const MINUTES: Record<SetupStep, number> = { tools: 1, claude: 20, login: 10 };

/** 새 Mac의 /usr/bin/git은 설치를 권하는 창만 띄우는 껍데기라, 실행해 보지 않고 확인한다. */
function hasGit(path = cleanEnv().PATH ?? ''): Promise<boolean> {
  if (path.split(':').some((folder) => folder && folder !== '/usr/bin' && existsSync(join(folder, 'git')))) return Promise.resolve(true);
  return new Promise((resolve) => execFile('/usr/bin/xcode-select', ['-p'], (error) => resolve(!error)));
}

export interface SetupOptions {
  commands?: Record<SetupStep, [string, ...string[]]>;
  git?: () => Promise<boolean>;
  claude?: typeof claudeStatus;
}

export class Setup {
  private readonly options: SetupOptions;
  private running?: { step: SetupStep; controller: AbortController; done: Promise<void> };
  private problem?: { step: SetupStep; message: string };

  constructor(options: SetupOptions = {}) {
    this.options = options;
  }

  async describe() {
    // 확인하는 사이에 끝난 일은 다음 확인 때 알린다. 먼저 읽어야 끝난 단계가 잠깐 할 차례로 돌아가지 않는다.
    const { problem } = this;
    const running = this.running?.step;
    const [tools, claude] = await Promise.all([(this.options.git ?? hasGit)(), (this.options.claude ?? claudeStatus)()]);
    // 설치가 마무리되기 전에도 실행 파일은 먼저 생긴다.
    const installed = !claude.missing && running !== 'claude';
    return { tools, claude: installed, login: installed && claude.ok, unknown: installed && claude.unknown ? claude.message : '', running, problem };
  }

  /** 시작만 하고 돌아온다. 끝났는지는 describe로 확인한다. again은 브라우저 창을 잃어버려 로그인을 처음부터 다시 하는 것이다. */
  start(step: SetupStep, again = false): void {
    if (this.running && this.running.step !== step) throw new ConnectionError('다른 준비를 하는 중입니다. 끝난 뒤 다시 눌러주세요.');
    if (this.running && !(again && step === 'login')) return;
    this.running?.controller.abort();
    this.problem = undefined;
    const controller = new AbortController();
    const running = {
      step,
      controller,
      done: this.run(step, controller.signal).then((message) => {
        if (this.running !== running) return;
        this.running = undefined;
        if (message) this.problem = { step, message };
      }),
    };
    this.running = running;
  }

  private async run(step: SetupStep, signal: AbortSignal): Promise<string> {
    const [command, ...args] = (this.options.commands ?? COMMANDS)[step];
    try {
      const result = await runProcess({ command, args, cwd: homedir(), env: cleanEnv(), timeoutMs: MINUTES[step] * 60_000, signal });
      if (result.killed === 'timeout') return `${MINUTES[step]}분이 지나 멈췄습니다. 다시 눌러주세요.`;
      if (result.code === 0) return '';
      const reason = result.stderr.trim().split('\n').at(-1)?.slice(0, 200);
      return `${FAILED[step]}${reason ? ` (${reason})` : ''}`;
    } catch (error) {
      return `${FAILED[step]} (${(error as Error).message})`;
    }
  }

  /** 하던 일을 멈추고 끝날 때까지 기다린다. */
  async stop(): Promise<void> {
    this.running?.controller.abort();
    await this.running?.done;
  }
}
