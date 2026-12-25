import { execFileSync, spawn } from 'node:child_process';
import type { ActiveProcess } from './types.ts';

const ALLOWED_ENV = ['HOME', 'USER', 'LOGNAME', 'PATH', 'SHELL', 'TMPDIR', 'LANG'];
const RUNTIME_ENV = ['PATH', 'JAVA_HOME', 'NODE_HOME', 'COREPACK_HOME'];

/** 셸에 등록된 API 키가 자식 프로세스로 넘어가지 않도록 허용한 변수만 고른다. */
export function cleanEnv(source: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const env: Record<string, string> = {};
  for (const name of ALLOWED_ENV) if (source[name]) env[name] = source[name]!;
  env.LANG ??= 'ko_KR.UTF-8';
  return env;
}

/** workspace의 runtime.env를 적용한 뒤 버전 관련 변수만 가져온다. */
export function runtimeEnv(file: string): Record<string, string> {
  const env = cleanEnv();
  if (!file) return env;
  let output = '';
  try {
    output = execFileSync('/bin/bash', ['-c', '. "$1" >/dev/null && /usr/bin/env -0', 'bash', file], { env, encoding: 'utf8', stdio: 'pipe' });
  } catch (error) {
    throw new Error(`settings.json의 runtimeEnv 파일을 읽지 못했습니다: ${file}\n${String((error as { stderr?: string }).stderr ?? '').trim()}`);
  }
  for (const pair of output.split('\0')) {
    const at = pair.indexOf('=');
    if (at > 0 && RUNTIME_ENV.includes(pair.slice(0, at))) env[pair.slice(0, at)] = pair.slice(at + 1);
  }
  return env;
}

/** 실행 중인 프로세스에 글을 더 보내거나, 사용자의 답을 기다리는 동안 시간을 세지 않게 한다. */
export interface ProcessIo {
  write: (text: string) => void;
  end: () => void;
  hold: (waiting: boolean) => void;
}

export interface SpawnOptions {
  command: string;
  args: string[];
  cwd: string;
  env: Record<string, string>;
  stdin?: string;
  timeoutMs: number;
  idleMs?: number;
  signal?: AbortSignal;
  onLine?: (line: string, kill: (reason: string) => void) => void;
  onStart?: (active: Omit<ActiveProcess, 'label'>) => void;
  /** 있으면 입력을 닫지 않는다. 끝나면 end를 불러야 한다 */
  onOpen?: (io: ProcessIo) => void;
}

export interface SpawnResult {
  code: number | null;
  output: string;
  stderr: string;
  seconds: number;
  /** 앱이 스스로 멈춘 경우의 이유 */
  killed?: 'timeout' | 'idle' | 'cancelled' | string;
}

const KEEP = 200_000;

/** 프로세스 그룹으로 실행해 손자 프로세스까지 함께 끝낼 수 있게 한다. */
export function runProcess(options: SpawnOptions): Promise<SpawnResult> {
  return new Promise((resolvePromise, reject) => {
    if (options.signal?.aborted) {
      resolvePromise({ code: null, output: '', stderr: '', seconds: 0, killed: 'cancelled' });
      return;
    }
    const started = Date.now();
    const child = spawn(options.command, options.args, {
      cwd: options.cwd,
      env: options.env,
      detached: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let output = '';
    let stderr = '';
    let buffer = '';
    let killed: string | undefined;
    let held = false;
    let ended = false;
    let idleTimer: NodeJS.Timeout | undefined;
    let forceTimer: NodeJS.Timeout | undefined;
    let closeTimer: NodeJS.Timeout | undefined;

    const kill = (reason: string) => {
      if (killed) return;
      killed = reason;
      signalGroup(child.pid, 'SIGTERM');
      forceTimer = setTimeout(() => signalGroup(child.pid, 'SIGKILL'), 5000);
    };
    const touch = () => {
      if (!options.idleMs || held) return;
      clearTimeout(idleTimer);
      idleTimer = setTimeout(() => kill('idle'), options.idleMs);
    };
    let timer = setTimeout(() => kill('timeout'), options.timeoutMs);
    const hold = (waiting: boolean) => {
      held = waiting;
      clearTimeout(timer);
      clearTimeout(idleTimer);
      if (held || ended) return;
      timer = setTimeout(() => kill('timeout'), options.timeoutMs);
      touch();
    };
    const abort = () => kill('cancelled');
    options.signal?.addEventListener('abort', abort, { once: true });
    const finish = () => {
      ended = true;
      clearTimeout(timer);
      clearTimeout(idleTimer);
      options.signal?.removeEventListener('abort', abort);
    };

    child.once('spawn', () => {
      touch();
      if (options.onStart && child.pid) options.onStart({ pid: child.pid, startedAt: processStart(child.pid) });
    });
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      touch();
      output = (output + chunk).slice(-KEEP);
      if (!options.onLine) return;
      buffer += chunk;
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) if (line.trim()) options.onLine(line, kill);
    });
    child.stderr.on('data', (chunk: string) => {
      touch();
      stderr = (stderr + chunk).slice(-KEEP);
    });
    child.stdin.on('error', () => {});
    if (options.onOpen) options.onOpen({ write: (text) => void child.stdin.write(text), end: () => void child.stdin.end(), hold });
    else child.stdin.end(options.stdin ?? '');
    child.once('error', (error) => {
      finish();
      reject(error);
    });
    child.once('exit', () => {
      // 부모만 먼저 끝나고 남은 프로세스가 파일을 계속 고치거나 출력을 붙잡아 끝나지 않는 일을 막는다.
      signalGroup(child.pid, 'SIGKILL');
      closeTimer = setTimeout(() => {
        child.stdout.destroy();
        child.stderr.destroy();
      }, 3000);
    });
    child.once('close', (code) => {
      finish();
      clearTimeout(forceTimer);
      clearTimeout(closeTimer);
      if (buffer.trim() && options.onLine) options.onLine(buffer, kill);
      resolvePromise({ code, output, stderr, seconds: (Date.now() - started) / 1000, killed });
    });
  });
}

function signalGroup(pid: number | undefined, signal: NodeJS.Signals): void {
  if (!pid) return;
  try {
    process.kill(-pid, signal);
  } catch {
    // 이미 끝난 그룹이다.
  }
}

export function processStart(pid: number): string {
  try {
    return execFileSync('/bin/ps', ['-o', 'lstart=', '-p', String(pid)], {
      encoding: 'utf8',
      env: { LC_ALL: 'C' },
    }).trim();
  } catch {
    return '';
  }
}

/** 앱이 꺼진 사이에도 살아남은 프로세스를 끝낸다. 시작 시각이 다르면 남의 프로세스이므로 건드리지 않는다. */
export async function killOrphan(active: ActiveProcess): Promise<boolean> {
  if (!active.startedAt || processStart(active.pid) !== active.startedAt) return false;
  signalGroup(active.pid, 'SIGTERM');
  for (let waited = 0; waited < 5000; waited += 200) {
    if (processStart(active.pid) !== active.startedAt) return true;
    await new Promise((done) => setTimeout(done, 200));
  }
  signalGroup(active.pid, 'SIGKILL');
  await new Promise((done) => setTimeout(done, 300));
  return true;
}
