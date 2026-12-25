import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { runProcess } from './process.ts';
import { sandboxProfile } from './sandbox.ts';
import type { ActiveProcess, CheckResult, RepoConfig, RepoState } from './types.ts';

export interface CommandContext {
  workspace: string;
  dataDir: string;
  env: Record<string, string>;
  timeoutMs: number;
  ports?: number[];
  privateFolders?: string[];
  signal?: AbortSignal;
  onStart?: (active: Omit<ActiveProcess, 'label'>) => void;
}

export interface CommandResult {
  ok: boolean;
  /** 명령 자체를 찾지 못했거나 실행할 수 없는 경우 */
  missing: boolean;
  killed?: string;
  output: string;
  seconds: number;
}

/** 바뀐 파일에 맞춰 검증 명령을 정한다. 모듈이 없는 변경(문서 등)이면 모듈 명령은 빠진다. */
export function expandCommands(repo: RepoConfig, kind: 'verify' | 'warmup', files: string[]): string[] {
  const pattern = repo.modulePattern ? new RegExp(repo.modulePattern) : undefined;
  const modules = pattern
    ? [...new Set(files.filter((file) => file.includes('/')).map((file) => file.split('/')[0]))]
        .filter((name) => /^[\w-]+$/.test(name) && pattern.test(name))
        .sort()
    : [];
  const expanded = repo[kind].flatMap((command) => {
    if (!command.includes('{module}')) return [command];
    return modules.flatMap((module) =>
      kind === 'verify' && repo.moduleVerify[module]
        ? repo.moduleVerify[module]
        : [command.replaceAll('{module}', module)],
    );
  });
  return [...new Set(expanded)];
}

export async function runCommand(
  command: string,
  worktree: string,
  context: CommandContext,
  options: { network?: boolean; files?: string[] } = {},
): Promise<CommandResult> {
  const script = options.files ? `${command} "$@"` : command;
  const { workspace, dataDir, ports, privateFolders } = context;
  const result = await runProcess({
    command: '/usr/bin/sandbox-exec',
    args: [
      '-p',
      sandboxProfile({ workspace, dataDir, ports, privateFolders, network: options.network }),
      ...['/bin/bash', '-c', script, 'bash', ...(options.files ?? [])],
    ],
    cwd: worktree,
    // 샌드박스는 IPv6로 매핑된 loopback을 허용하지 않아 Gradle이 자기 프로세스에 접속하지 못한다.
    env: { ...context.env, CI: '1', NO_COLOR: '1', JAVA_TOOL_OPTIONS: '-Djava.net.preferIPv4Stack=true' },
    timeoutMs: context.timeoutMs,
    signal: context.signal,
    onStart: context.onStart,
  });
  return {
    ok: result.code === 0 && !result.killed,
    missing: !result.killed && (result.code === 126 || result.code === 127),
    killed: result.killed,
    output: stripAnsi(`${result.output}\n${result.stderr}`).trim(),
    seconds: Math.round(result.seconds),
  };
}

// eslint 등 일부 도구는 NO_COLOR를 무시한다.
const stripAnsi = (value: string) => value.replace(/\u001b\[[0-9;]*[A-Za-z]/g, '');

/** 줄 번호와 시간은 수정만 해도 달라지므로 숫자를 지우고 비교한다. 오류로 보이는 줄이 없으면 출력 전체를 쓴다. */
export function errorLines(output: string): string[] {
  const lines = stripAnsi(output)
    .split('\n')
    .map((line) => line.trim().replace(/\d+/g, '#'))
    .filter(Boolean);
  const errors = lines.filter((line) => /error|fail|✗|×|✖|exception/i.test(line));
  return errors.length ? errors : lines;
}

/** 원래 있던 오류를 같은 개수만큼 빼고 남은 줄. 같은 모양의 오류가 늘어난 경우도 잡는다. */
function addedErrors(before: string[], after: string[]): string[] {
  const left = new Map<string, number>();
  for (const line of before) left.set(line, (left.get(line) ?? 0) + 1);
  return after.filter((line) => {
    const count = left.get(line) ?? 0;
    left.set(line, count - 1);
    return count <= 0;
  });
}

interface Baseline {
  ok: boolean;
  errors: string[];
}

function baselineFile(dataDir: string, repo: string, sha: string, command: string): string {
  const hash = createHash('sha256').update(`v2 ${command}`).digest('hex').slice(0, 16);
  return join(dataDir, 'baseline', `${repo}-${sha}-${hash}.json`);
}

function readBaseline(file: string): Baseline | undefined {
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : undefined;
}

/** 수정 전 상태에서 같은 명령을 돌려, 원래 깨져 있던 실패를 구분할 기준을 만든다. */
export async function ensureBaseline(
  state: RepoState,
  commands: string[],
  context: CommandContext,
  onCommand: (command: string) => void,
): Promise<void> {
  mkdirSync(join(context.dataDir, 'baseline'), { recursive: true, mode: 0o700 });
  for (const command of commands) {
    const file = baselineFile(context.dataDir, state.id, state.baseSha, command);
    if (existsSync(file)) continue;
    onCommand(command);
    const result = await runCommand(command, state.worktree, context);
    if (result.killed === 'cancelled') return;
    if (result.killed || result.missing) continue;
    const baseline: Baseline = { ok: result.ok, errors: errorLines(result.output) };
    writeFileSync(file, JSON.stringify(baseline), { mode: 0o600 });
  }
}

export async function check(
  state: RepoState,
  command: string,
  context: CommandContext,
): Promise<{ result: CheckResult; missing: boolean; cancelled: boolean }> {
  const baseline = readBaseline(baselineFile(context.dataDir, state.id, state.baseSha, command));
  const run = await runCommand(command, state.worktree, context);
  const current = run.ok ? 'pass' : run.killed ? 'timeout' : 'fail';
  let newFailure = !run.ok;
  let output = run.output;
  if (!run.ok && !run.killed && !run.missing && baseline && !baseline.ok) {
    const errors = errorLines(run.output);
    const added = addedErrors(baseline.errors, errors);
    newFailure = added.length > 0 || (errors.length === 0 && baseline.errors.length > 0);
    if (added.length) output = `[이번 변경으로 새로 생긴 오류]\n${added.join('\n')}\n\n${run.output}`;
  }
  return {
    result: {
      command,
      baseline: baseline ? (baseline.ok ? 'pass' : 'fail') : 'not_run',
      current,
      newFailure,
      tail: newFailure && output.startsWith('[이번') ? output.slice(0, 6000) : output.slice(-6000),
      seconds: run.seconds,
    },
    missing: run.missing,
    cancelled: run.killed === 'cancelled',
  };
}
