import { randomBytes } from 'node:crypto';
import { copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path';
import { callClaude, EDIT_TOOLS, READ_TOOLS } from './claude.ts';
import { callCodex, isCodex } from './codex.ts';
import { callGemini, isGemini } from './gemini.ts';
import type { GeminiOptions } from './gemini.ts';
import type { ClaudeCall, FailureReason, Permission, UsageLimit } from './claude.ts';
import { COMMAND_TOOLS, FREE_TOOLS, listCommands, MAX_ASK, screen } from './commands.ts';
import type { Command, ToolRequest } from './commands.ts';
import { expandHome } from './config.ts';
import * as folders from './folder.ts';
import * as folderPrompts from './folder-prompts.ts';
import * as git from './git.ts';
import { allowedPaths, applyFileOperations, runsCode, safePath, unplannedFiles } from './guard.ts';
import { TICKET_KEY } from './jira.ts';
import type { TicketSource } from './jira.ts';
import { killOrphan } from './process.ts';
import * as prompts from './prompts.ts';
import { writeFolderRules, writeRules } from './rules.ts';
import type { Store } from './store.ts';
import type { ActiveProcess, Analysis, Asking, ClaudeStage, Plan, RepoConfig, RepoState, ReviewFinding, Run, RunStatus, Settings, Stage, TicketMaterial } from './types.ts';
import { check, ensureBaseline, expandCommands, runCommand as runShell } from './verify.ts';
import type { CommandContext } from './verify.ts';

export interface PipelineOptions {
  store: Store;
  settings: Settings;
  repos: RepoConfig[];
  tickets: TicketSource;
  dataDir: string;
  env: Record<string, string>;
  claudeBinary?: string;
  codexBinary?: string;
  gemini?: GeminiOptions;
  notify?: (title: string, message: string) => void;
  /** Claude 앱에서 대화를 연다. 연습 모드에는 없다 */
  openSession?: (sessionId: string, cwd: string) => Promise<void>;
  /** 앱의 포트. 검증 명령이 앱에 요청을 보내지 못하게 막는 데 쓴다 */
  ports?: number[];
}

/** 사용자의 요청을 지금 처리할 수 없을 때 화면에 그대로 보여줄 오류 */
export class ActionError extends Error {}

/** 단계를 멈추고 상태를 바꿔야 할 때 던진다 */
class Stop extends Error {
  readonly status: RunStatus;
  readonly resumeAt?: number;
  constructor(status: RunStatus, message: string, resumeAt?: number) {
    super(message);
    this.status = status;
    this.resumeAt = resumeAt;
  }
}

const MAX_DIFF = 300_000;
/** 한꺼번에 답하는 대화 수 */
const MAX_TALKS = 3;
const MAX_TICKETS = 3;
const STOPPED: RunStatus[] = ['failed', 'interrupted', 'paused'];
const SETTLED: RunStatus[] = [...STOPPED, 'needs_attention', 'done'];

/** 사용자가 이어받을 대화. 코드를 고친 대화가 가장 많은 것을 안다 */
export const lastSession = (run: Run) => run.sessions?.implement ?? run.sessions?.plan ?? run.sessions?.analyze;

interface ImplementResult {
  summary: string;
  deletes: { repo: string; path: string }[];
  renames: { repo: string; from: string; to: string }[];
  notes: string[];
  commits: { repo: string; title: string; body: string }[];
}

/** 앱이 대화에 안내를 넣지 않았지만 사용자가 직접 고쳤을 수 있는 작업의 handoff 값 */
const BY_USER = 'by-user';
/** 이보다 오래된 사용량은 멈추기 전에 다시 확인한다 */
const LIMIT_FRESH_MS = 60_000;
const COMMANDS_FRESH_MS = 5 * 60_000;

/** 허락을 물어볼 때 보여줄 내용. 무엇을 하는지 빠짐없이 담는다. */
function describeRequest({ tool, input }: ToolRequest, path?: string): Asking {
  const text = (value: unknown) => (typeof value === 'string' ? value : value === undefined ? '' : JSON.stringify(value, null, 2));
  const base = { id: randomBytes(6).toString('hex'), tool, path, text: '', why: '', before: '', after: '' };
  if (path) return { ...base, before: text(input.old_string), after: text(input.new_string ?? input.content ?? input.new_source), why: input.replace_all ? '같은 부분을 모두 바꿉니다' : '' };
  if (tool === 'Bash') return { ...base, text: text(input.command), why: text(input.description) };
  return { ...base, text: text(input.file_path ?? input.url ?? input.query ?? input.path ?? input) };
}

const brief = (asking: Asking, { tool, input }: ToolRequest) => String(asking.path ?? (asking.text || (input.file_path ?? tool))).split('\n')[0].slice(0, 160);

export class Pipeline {
  private readonly options: PipelineOptions;
  private readonly store: Store;
  private readonly running = new Map<string, { talk: boolean; controller: AbortController; done: Promise<void> }>();
  private busy = new Set<string>();
  private stopping = false;
  limit?: UsageLimit;
  /** 허락을 기다리는 작업마다 답을 넘겨줄 함수 */
  private readonly answering = new Map<string, (answer: { allow: boolean; always: boolean }) => void>();
  private readonly commandLists = new Map<string, { at: number; list: Promise<Command[]> }>();

  constructor(options: PipelineOptions) {
    this.options = options;
    this.store = options.store;
    try {
      this.limit = JSON.parse(readFileSync(join(options.dataDir, 'limit.json'), 'utf8'));
    } catch {
      // 없거나 깨졌으면 다음 호출 때 다시 채워진다.
    }
  }

  /** 지난번에 앱이 꺼진 사이 남은 프로세스를 끝낸 뒤 대기열을 다시 돌린다. */
  async recover(): Promise<void> {
    for (const run of this.store.all()) {
      if (run.status !== 'running') continue;
      if (run.active && (await killOrphan(run.active))) this.store.log(run, 'info', '남아 있던 프로세스를 종료했습니다');
      run.active = undefined;
      run.asking = undefined;
      if (run.folder) folders.recordEdits(run);
      this.setStatus(run, 'interrupted', '앱이 꺼져 작업이 중단됐습니다. 이어서 실행할 수 있습니다.');
    }
    this.pump();
  }

  private config(id: string): RepoConfig {
    const config = this.options.repos.find((repo) => repo.id === id);
    if (!config) throw new ActionError(`등록되지 않은 저장소입니다: ${id}`);
    return config;
  }

  private find(id: string): Run {
    const run = this.store.get(id);
    if (!run) throw new ActionError('작업을 찾을 수 없습니다.');
    if (this.busy.has(id)) throw new ActionError('이 작업의 다른 요청을 처리하고 있습니다. 잠시 뒤 다시 눌러주세요.');
    this.noticeMissingFolders(run);
    return run;
  }

  /** 작업 폴더를 사용자가 직접 지웠으면 정리한 것으로 본다. */
  private noticeMissingFolders(run: Run): void {
    for (const state of run.repos) if (!state.worktreeRemoved && !existsSync(state.worktree)) this.forgetFolder(state);
  }

  private forgetFolder(state: RepoState): void {
    state.worktreeRemoved = true;
    state.prepared = false;
    state.uncommitted = false;
  }

  private setStatus(run: Run, status: RunStatus, message: string): void {
    run.status = status;
    run.message = message;
    this.store.save(run);
  }

  private expect(run: Run, statuses: RunStatus[], action: string): void {
    if (!statuses.includes(run.status)) throw new ActionError(`지금 상태에서는 ${action}할 수 없습니다.`);
  }

  /** 여러 git 명령을 쓰는 요청이 겹치지 않게 한다. */
  private async exclusive<T>(run: Run, action: () => Promise<T>): Promise<T> {
    this.busy.add(run.id);
    try {
      return await action();
    } catch (error) {
      if (error instanceof ActionError) throw error;
      throw new ActionError((error as Error).message);
    } finally {
      this.busy.delete(run.id);
      this.pump();
    }
  }

  // ── 사용자 요청 ───────────────────────────────────────────

  /** 티켓 없이 사용자가 적은 일을 고른 폴더에서 한다. folder는 확인을 마친 실제 경로여야 한다. */
  async startRequest(request: string, folder: string, tickets: string[] = [], from?: { id: string; title: string; last: string }, command?: Command): Promise<Run> {
    if (!request.trim()) throw new ActionError('할 일을 적어주세요.');
    const title = from?.title ?? request.trim().split('\n')[0];
    const run = this.create({ key: '', summary: title.length > 80 ? `${title.slice(0, 80)}…` : title, status: '', type: '', priority: '', updated: '', url: '' }, folder);
    run.request = request.trim();
    run.talk = [{ at: run.createdAt, ask: run.request, answer: '' }];
    run.tickets = tickets.slice(0, MAX_TICKETS);
    if (from) Object.assign(run, { from: from.id, fromLast: from.last });
    if (command) run.command = { text: run.request, builtin: command.builtin };
    this.enqueue(run, 'plan');
    return run;
  }

  /**
   * 폴더에서 하는 작업에 이어서 말한다. 답만 하거나 새 계획을 세우며, 고치려면 다시 승인받는다.
   * fromLast는 이어받은 원래 대화의 마지막 시각이다. 그 사이 원래 대화가 늘었으면 거기까지 다시 이어받는다.
   */
  async say(id: string, input: { text: string; answers?: Record<string, string>; tickets?: string[]; fromLast?: string; command?: Command }): Promise<void> {
    const run = this.find(id);
    if (!run.folder) throw new ActionError('폴더를 고른 작업에서만 대화할 수 있습니다.');
    this.expect(run, [...SETTLED, 'awaiting_approval'], '이어서 말');
    const text = input.text.trim();
    if (!text) throw new ActionError('할 말을 적어주세요.');
    const { command } = input;
    if (command && run.status === 'awaiting_approval') throw new ActionError('승인을 기다리는 계획이 있습니다. 계획을 승인하거나 바꿀 점을 말한 뒤에 명령어를 써 주세요.');
    const talk = (run.talk ??= [{ at: run.createdAt, ask: run.request ?? `${run.ticket.key} 티켓을 처리해 주세요.`, answer: run.answer ?? '' }]);
    const last = talk.at(-1)!;
    last.answer ||= run.message;
    talk.push({ at: new Date().toISOString(), ask: text, answer: '' });
    run.tickets = [...new Set([...(input.tickets ?? []), ...(run.tickets ?? [])])].slice(0, MAX_TICKETS);
    run.command = command && { text, builtin: command.builtin };
    // 명령어는 지금까지의 대화에 하는 일이므로, 여기서 나눈 대화를 두고 다시 이어받지 않는다.
    if (run.from && !(command && run.planSessionId) && input.fromLast && input.fromLast > (run.fromLast ?? run.createdAt)) Object.assign(run, { fromLast: input.fromLast, planSessionId: undefined });
    Object.assign(run, { feedback: text, answers: input.answers ?? {}, answer: '', approvedPlanVersion: 0, acceptedFiles: [], unplannedFiles: [] });
    this.enqueue(run, 'plan');
  }

  /** 이 폴더에서 쓸 수 있는 명령어. 입력할 때마다 묻지 않게 잠시 기억한다. */
  commands(folder: string): Promise<Command[]> {
    const known = this.commandLists.get(folder);
    if (known && Date.now() - known.at < COMMANDS_FRESH_MS) return known.list;
    const list = listCommands(folder, this.options.claudeBinary);
    this.commandLists.set(folder, { at: Date.now(), list });
    list.catch(() => this.commandLists.delete(folder));
    return list;
  }

  /** 명령어가 하려는 일을 허락하거나 거절한다. always면 이번 명령어가 끝날 때까지 파일 수정을 다시 묻지 않는다. */
  answer(id: string, input: { ask: string; allow: boolean; always: boolean }): void {
    const answer = this.answering.get(id);
    if (!answer || this.store.get(id)?.asking?.id !== input.ask) throw new ActionError('이미 지나간 요청입니다.');
    answer(input);
  }

  async start(ticketKey: string, folder?: string): Promise<Run> {
    if (!TICKET_KEY.test(ticketKey)) throw new ActionError('티켓 번호 형식이 올바르지 않습니다.');
    const open = this.store.all().find((run) => run.ticket.key === ticketKey && !['done', 'discarded'].includes(run.status));
    if (open) throw new ActionError(`${ticketKey}는 이미 진행 중인 작업이 있습니다.`);
    const run = this.create({ key: ticketKey, summary: '', status: '', type: '', priority: '', updated: '', url: '' }, folder);
    this.enqueue(run, folder ? 'plan' : 'analyze');
    return run;
  }

  private create(ticket: Run['ticket'], folder?: string): Run {
    const id = `${new Date().toISOString().slice(0, 10).replaceAll('-', '')}-${randomBytes(3).toString('hex')}`;
    return {
      id,
      ticket,
      ...(folder && { folder }),
      createdAt: new Date().toISOString(),
      updatedAt: '',
      status: 'queued',
      stage: 'analyze',
      message: '순서를 기다리고 있습니다.',
      workspace: join(this.options.dataDir, 'worktrees', `${ticket.key || 'folder'}-${id}`),
      answers: {},
      feedback: '',
      approvedPlanVersion: 0,
      acceptedFiles: [],
      unplannedFiles: [],
      repos: [],
      snapshots: {},
      fixAttempts: 0,
      failureLog: '',
      findings: [],
      reviewSummary: '',
      notes: [],
      outputs: [],
      usage: { calls: 0, inputTokens: 0, outputTokens: 0, costUsd: 0 },
      unreadable: [],
    };
  }

  async approve(
    id: string,
    input: { planVersion: number; answers: Record<string, string>; ignoreTicketChange?: boolean },
  ): Promise<void> {
    const run = this.find(id);
    this.expect(run, ['awaiting_approval'], '승인');
    if (!run.plan || input.planVersion !== run.plan.version) throw new ActionError('계획이 바뀌었습니다. 새 계획을 확인한 뒤 승인해 주세요.');
    const missing = run.plan.questions.filter((question) => question.required && !input.answers[question.id]?.trim());
    if (missing.length) throw new ActionError('답이 필요한 질문이 남아 있습니다.');
    await this.exclusive(run, async () => {
      if (!input.ignoreTicketChange && run.ticket.key) {
        const updated = await this.options.tickets.updated(run.ticket.key);
        if (updated !== run.ticket.updated) {
          throw new ActionError('TICKET_CHANGED: 계획을 쓴 뒤 티켓이 바뀌었습니다. 다시 계획하거나, 바뀐 내용을 확인하고 그대로 승인해 주세요.');
        }
      }
      run.answers = input.answers;
      run.feedback = '';
      run.approvedPlanVersion = run.plan!.version;
      this.enqueue(run, 'implement');
    });
  }

  async replan(id: string, input: { feedback: string; repos: string[]; answers: Record<string, string> }): Promise<void> {
    const run = this.find(id);
    if (run.folder) return this.say(id, { text: input.feedback, answers: input.answers });
    if (run.approvedPlanVersion || run.status === 'running' || run.status === 'queued' || run.status === 'discarded') {
      throw new ActionError('승인하기 전에만 계획을 다시 쓸 수 있습니다.');
    }
    for (const repo of input.repos) this.config(repo);
    if (!run.analysis) throw new ActionError('분석이 끝나지 않았습니다. 다시 실행을 눌러주세요.');
    const known = new Map(run.analysis.repos.map((repo) => [repo.id, repo]));
    if (run.analysis.kind === 'not_dev') run.analysis.kind = 'code';
    // SQL이나 조사 티켓에 저장소를 더했다면 코드도 고치겠다는 뜻이다.
    else if (!this.wantsCode(run) && input.repos.some((repo) => !known.has(repo))) run.analysis.kind = 'both';
    if (this.wantsCode(run) && !input.repos.length) throw new ActionError('저장소를 하나 이상 골라주세요.');
    const before = run.analysis.repos.map((repo) => repo.id).join();
    run.analysis.repos = input.repos.map((repo) => known.get(repo) ?? { id: repo, reason: '사용자가 추가' });
    // 재개한 세션에는 새 저장소의 규칙이 들어가지 않으므로 대상이 바뀌면 새로 시작한다.
    if (before !== input.repos.join()) run.planSessionId = undefined;
    run.feedback = input.feedback.trim() || '대상 저장소를 바꿨습니다. 다시 계획해 주세요.';
    run.answers = input.answers;
    this.enqueue(run, 'plan');
  }

  async revise(id: string, feedback: string): Promise<void> {
    const run = this.find(id);
    this.expect(run, ['done', 'failed', 'needs_attention'], '수정 요청');
    if (!run.approvedPlanVersion) throw new ActionError('승인된 계획이 없습니다.');
    if (!feedback.trim()) throw new ActionError('무엇을 고칠지 적어주세요.');
    await this.exclusive(run, async () => {
      for (const state of run.repos) {
        if (state.worktreeRemoved && state.branch) await git.assertReattachable(this.config(state.id), state.branch);
      }
      run.feedback = feedback.trim();
      run.fixAttempts = 0;
      run.findings = [];
      run.reviewSummary = '';
      this.enqueue(run, 'implement');
    });
  }

  async accept(id: string): Promise<void> {
    const run = this.find(id);
    this.expect(run, ['needs_attention'], '파일을 허용');
    run.acceptedFiles = [...new Set([...run.acceptedFiles, ...run.unplannedFiles])];
    run.unplannedFiles = [];
    // 폴더 작업은 허용받기 전에는 고칠 수 없으므로 구현을 이어서 한다.
    this.enqueue(run, run.folder ? 'implement' : 'verify');
  }

  /** 계획에 없이 바뀐 파일을 되돌리고 이어서 한다. */
  async revert(id: string): Promise<void> {
    const run = this.find(id);
    this.expect(run, ['needs_attention'], '파일을 되돌리기');
    await this.exclusive(run, async () => {
      for (const state of run.repos) {
        const files = run.unplannedFiles.filter((file) => file.startsWith(`${state.id}/`)).map((file) => file.slice(state.id.length + 1));
        if (!files.length || state.worktreeRemoved) continue;
        git.assertWorktree(this.config(state.id), state.worktree);
        await git.revertFiles(state.worktree, files);
      }
      this.store.log(run, 'info', `${run.folder ? '계획에 없는 파일은 고치지 않기로 했습니다' : '계획에 없던 파일을 되돌렸습니다'}: ${run.unplannedFiles.join(', ')}`);
      run.unplannedFiles = [];
      this.enqueue(run, 'verify');
    });
  }

  async resume(id: string): Promise<void> {
    const run = this.find(id);
    this.expect(run, STOPPED, '다시 실행');
    this.enqueue(run, run.stage);
  }

  /** 자동 실행이 쓰던 대화를 Claude Code에서 연다. */
  async handOff(id: string): Promise<void> {
    const run = this.find(id);
    this.expect(run, [...SETTLED, 'awaiting_approval'], 'Claude Code에서 열기');
    const { openSession } = this.options;
    if (!openSession) throw new ActionError('연습 모드에는 진짜 Claude 대화가 없어 열 수 없습니다. 실제 티켓에서 쓸 수 있습니다.');
    let session = lastSession(run);
    if (!session) throw new ActionError('이어갈 Claude 대화가 없습니다.');
    if (!existsSync(run.folder ?? run.workspace) || (run.repos.length && run.repos.every((state) => state.worktreeRemoved))) {
      throw new ActionError('작업 폴더를 정리해 이어갈 수 없습니다.');
    }
    await this.exclusive(run, async () => {
      const note = run.folder ? folderPrompts.folderHandoffPrompt(run) : prompts.handoffPrompt(run, [...new Set(run.repos.flatMap((state) => this.config(state.id).rules))]);
      if (note !== run.handoff) {
        const stage = (Object.keys(run.sessions!) as ClaudeStage[]).find((name) => run.sessions![name] === session)!;
        // 앞서 연 대화가 Claude 앱에 떠 있을 수 있어, 거기에 쓰지 않고 사본을 만든다.
        const outcome = await this.claude<string>(run, { tools: READ_TOOLS, prompt: note, resume: session, forkName: `${run.ticket.key || run.ticket.summary.slice(0, 30)} 이어하기` }, stage);
        if (!outcome.ok) {
          run.sessions![stage] = session;
          throw new ActionError(`Claude에 지금 상태를 알리지 못해 열지 않았습니다. ${outcome.message}`);
        }
        session = outcome.sessionId;
        if (stage === 'plan') run.planSessionId = session;
      }
      // 이어서 실행할 때 사용자가 고친 파일을 옛 상태로 되돌리지 않게 한다.
      run.snapshots = {};
      run.handoff = note;
      this.store.save(run);
      try {
        await openSession(session!, run.folder ?? run.workspace);
      } catch (error) {
        throw new ActionError(`Claude 앱을 열지 못했습니다. "터미널 명령 복사"로 열어주세요. (${(error as Error).message})`);
      }
      this.store.log(run, 'info', 'Claude Code에서 대화를 열었습니다');
    });
  }

  /** 터미널 명령을 복사해 사용자가 직접 이어받는다. 이어서 실행할 때 고친 파일을 옛 상태로 되돌리지 않게 한다. */
  async takeOver(id: string): Promise<void> {
    const run = this.find(id);
    this.expect(run, [...SETTLED, 'awaiting_approval'], 'Claude Code에서 이어받기');
    run.snapshots = {};
    run.handoff ||= BY_USER;
    this.store.save(run);
  }

  /** Claude Code에서 고친 내용을 검증, 리뷰, 커밋한다. */
  async recheck(id: string): Promise<void> {
    const run = this.find(id);
    this.expect(run, SETTLED, '다시 검증');
    if (run.folder || !run.handoff || !run.approvedPlanVersion) throw new ActionError('Claude Code에서 이어받은 작업이 아닙니다.');
    if (run.repos.some((state) => state.worktreeRemoved)) throw new ActionError('작업 폴더를 정리해 검증할 수 없습니다.');
    if (this.wantsCode(run) && run.repos.some((state) => !state.branch)) throw new ActionError('아직 구현을 시작하지 않았습니다. "이어서 실행"을 눌러주세요.');
    Object.assign(run, { fixAttempts: 0, findings: [], reviewSummary: '', feedback: '', snapshots: {} });
    this.enqueue(run, 'verify');
  }

  /** 폴더 작업이 고친 파일을 원본으로 되돌린다. */
  async undo(id: string): Promise<void> {
    const run = this.find(id);
    this.expect(run, SETTLED, '되돌리기');
    if (!run.folder) throw new ActionError('원본 폴더에서 한 작업이 아닙니다.');
    await this.exclusive(run, async () => {
      const { restored, skipped, kept } = folders.restoreOriginals(run, this.store.runDir(run.id));
      if (!restored.length && !skipped.length) throw new ActionError('되돌릴 파일이 없습니다.');
      const message = [
        restored.length ? `파일 ${restored.length}개를 고치기 전으로 되돌렸습니다.` : '되돌린 파일이 없습니다.',
        skipped.length ? `그 뒤에 다른 곳에서도 고친 파일은 그대로 두었습니다: ${skipped.join(', ')}.` : '',
        restored.length && kept ? `되돌리기 전 내용을 보관했습니다: ${kept}` : '',
      ];
      Object.assign(run, { findings: [], reviewSummary: '', checks: [], unplannedFiles: [], failureLog: '' });
      this.store.log(run, 'info', message[0]);
      this.setStatus(run, 'done', message.filter(Boolean).join(' '));
    });
  }

  async cancel(id: string): Promise<void> {
    const run = this.find(id);
    if (run.status === 'queued') {
      this.setStatus(run, 'interrupted', '사용자가 중지했습니다.');
    } else if (this.running.has(id)) {
      const { controller, done } = this.running.get(id)!;
      controller.abort();
      await done;
    } else throw new ActionError('실행 중인 작업이 아닙니다.');
  }

  async commitManually(id: string, repoId: string): Promise<void> {
    const run = this.find(id);
    this.expect(run, ['done'], '커밋');
    await this.exclusive(run, async () => {
      const state = this.repo(run, repoId);
      if (state.worktreeRemoved) throw new ActionError('작업 폴더가 없어 커밋할 변경이 없습니다.');
      git.assertWorktree(this.config(repoId), state.worktree);
      if ((await git.snapshot(state.worktree)) !== state.verifiedTree) {
        this.enqueue(run, 'verify');
        throw new ActionError('검증한 뒤 작업 폴더의 파일이 바뀌어 검증부터 다시 합니다.');
      }
      await this.commitRepo(run, state);
      this.store.save(run);
    });
  }

  async open(id: string, repoId: string): Promise<void> {
    const run = this.find(id);
    this.expect(run, ['done'], '폴더에서 열기');
    await this.exclusive(run, async () => {
      const state = this.repo(run, repoId);
      const config = this.config(repoId);
      if (!state.branch) throw new ActionError('이 저장소에는 만든 브랜치가 없습니다.');
      await git.assertCanSwitch(config, state.branch);
      if (!state.worktreeRemoved) await this.removeFolder(run, state, false);
      await git.switchCheckout(config, state.branch);
      this.store.log(run, 'info', `${repoId}: 원래 폴더를 ${state.branch} 브랜치로 바꿨습니다`);
      this.store.save(run);
    });
  }

  /** 여러 저장소 중간에 실패해도 기록이 맞도록 지울 때마다 저장한다. */
  private async removeFolder(run: Run, state: RepoState, force: boolean): Promise<void> {
    await git.removeWorktree(this.config(state.id), state.worktree, force);
    this.forgetFolder(state);
    this.store.save(run);
  }

  async cleanup(id: string): Promise<void> {
    const run = this.find(id);
    this.expect(run, ['done'], '작업 폴더를 정리');
    await this.exclusive(run, async () => {
      for (const state of run.repos) if (!state.worktreeRemoved) await this.removeFolder(run, state, false);
      this.store.log(run, 'info', '작업 폴더를 정리했습니다. 브랜치와 커밋은 남아 있습니다');
      this.store.save(run);
    });
  }

  async discard(id: string): Promise<void> {
    const run = this.find(id);
    if (run.status === 'running') throw new ActionError('먼저 작업을 중지해 주세요.');
    if (run.status === 'discarded') return;
    await this.exclusive(run, async () => {
      // 일부만 지운 채 멈추지 않도록 먼저 모두 확인한다.
      for (const state of run.repos.filter((repo) => repo.branch)) {
        const holder = await git.branchHolder(this.config(state.id), state.branch);
        if (!holder || (existsSync(state.worktree) && realpathSync(state.worktree) === holder)) continue;
        throw new ActionError(`${state.id}: ${state.branch} 브랜치가 ${holder}에서 열려 있습니다. 그 폴더를 다른 브랜치로 바꾼 뒤 다시 눌러주세요.`);
      }
      const kept: string[] = [];
      for (const state of run.repos) {
        if (!state.worktreeRemoved) await this.removeFolder(run, state, true);
        if (!state.branch) continue;
        const deleted = await git.deleteBranch(this.config(state.id), state.branch, state.baseSha, state.made ?? state.commits);
        if (!deleted) kept.push(`${state.id}의 ${state.branch}`);
        state.branch = '';
        this.store.save(run);
      }
      rmSync(run.workspace, { recursive: true, force: true });
      this.setStatus(run, 'discarded', kept.length ? `폐기했습니다. 직접 더한 커밋이 있는 브랜치는 남겼습니다: ${kept.join(', ')}` : '폐기했습니다.');
    });
  }

  private repo(run: Run, id: string): RepoState {
    const state = run.repos.find((repo) => repo.id === id);
    if (!state) throw new ActionError('이 작업에 없는 저장소입니다.');
    return state;
  }

  // ── 대기열 ────────────────────────────────────────────────

  private enqueue(run: Run, stage: Stage): void {
    run.stage = stage;
    run.resumeAt = undefined;
    this.setStatus(run, 'queued', '순서를 기다리고 있습니다.');
    this.pump();
  }

  /** 파일을 고치는 작업은 하나씩 한다. 읽고 답하는 대화는 그 작업을 기다리지 않는다. */
  private pump(): void {
    const waiting = this.store
      .all()
      .filter((run) => run.status === 'queued' && !this.busy.has(run.id) && !this.running.has(run.id))
      .sort((a, b) => a.updatedAt.localeCompare(b.updatedAt));
    for (const run of waiting) {
      const talk = Boolean(run.folder) && run.stage === 'plan' && !run.command;
      const same = [...this.running.values()].filter((other) => other.talk === talk).length;
      if (this.stopping || same >= (talk ? MAX_TALKS : 1)) continue;
      const controller = new AbortController();
      const done = this.execute(run, controller.signal).finally(() => {
        this.running.delete(run.id);
        this.pump();
      });
      this.running.set(run.id, { talk, controller, done });
    }
  }

  /** 실행 중인 작업이 모두 끝날 때까지 기다린다. 종료와 테스트에 쓴다. */
  async idle(): Promise<void> {
    while (this.running.size) await Promise.all([...this.running.values()].map(({ done }) => done));
  }

  async shutdown(): Promise<void> {
    this.stopping = true;
    for (const { controller } of this.running.values()) controller.abort();
    await this.idle();
  }

  private async execute(run: Run, signal: AbortSignal): Promise<void> {
    const stages: Record<Stage, (run: Run, signal: AbortSignal) => Promise<Stage>> = {
      analyze: (r, s) => this.analyze(r, s),
      plan: (r, s) => (r.command ? this.runCommand(r, s) : r.folder ? this.planFolder(r, s) : this.plan(r, s)),
      implement: (r, s) => (r.folder ? this.implementFolder(r, s) : this.implement(r, s)),
      verify: (r, s) => (r.folder ? this.verifyFolder(r, s) : this.verify(r, s)),
      review: (r, s) => (r.folder ? this.reviewFolder(r, s) : this.review(r, s)),
      commit: (r) => this.commit(r),
    };
    const messages: Record<Stage, string> = {
      analyze: '티켓을 읽고 있습니다.',
      plan: '코드를 보며 계획을 쓰고 있습니다.',
      implement: '코드를 고치고 있습니다.',
      verify: '검증 명령을 돌리고 있습니다.',
      review: '변경 전체를 검토하고 있습니다.',
      commit: '로컬 커밋을 만들고 있습니다.',
    };
    this.noticeMissingFolders(run);
    // 고친 파일이 폴더와 함께 사라졌으면 구현부터 다시 한다.
    if (['verify', 'review', 'commit'].includes(run.stage) && run.repos.some((state) => state.worktreeRemoved)) run.stage = 'implement';
    try {
      if (run.folder && !existsSync(run.folder)) throw new Stop('failed', `작업할 폴더가 없습니다: ${run.folder}`);
      for (;;) {
        this.setStatus(run, 'running', run.command ? '명령어를 실행하고 있습니다.' : messages[run.stage]);
        run.stage = await stages[run.stage](run, signal);
        run.active = undefined;
        if (signal.aborted) throw new Stop('interrupted', '사용자가 중지했습니다.');
      }
    } catch (error) {
      run.active = undefined;
      const stop = error instanceof Stop ? error : undefined;
      const status = signal.aborted ? 'interrupted' : (stop?.status ?? 'failed');
      const message = signal.aborted ? '중지했습니다. 이어서 실행할 수 있습니다.' : (error as Error).message;
      run.resumeAt = stop?.resumeAt;
      this.store.log(run, ['done', 'awaiting_approval'].includes(status) ? 'info' : 'error', message);
      this.setStatus(run, status, message);
      if (!signal.aborted) this.options.notify?.(`${run.ticket.key || run.ticket.summary.slice(0, 30)} ${NOTICE[status] ?? ''}`.trim(), message);
    }
  }

  // ── 공통 ──────────────────────────────────────────────────

  /** 멈춰야 할 만큼 쓴 사용량 */
  private overLimit() {
    return [this.limit?.fiveHour, this.limit?.sevenDay].find(
      (window) => window && window.resetsAt * 1000 > Date.now() && window.utilization >= this.options.settings.usageStopAt,
    );
  }

  private async checkLimit(signal?: AbortSignal): Promise<void> {
    if (!this.overLimit()) return;
    // 사용량은 예정된 시각보다 먼저 초기화되기도 한다. 부르지 않으면 알 수 없으므로 아주 작은 호출로 다시 확인한다.
    if (Date.now() - this.limit!.at > LIMIT_FRESH_MS) {
      await callClaude(
        { model: 'haiku', tools: [], prompt: '1', cwd: this.options.dataDir, unsaved: true, timeoutMs: 60_000, idleMs: 60_000, signal, onLimit: (limit) => this.setLimit(limit) },
        this.options.claudeBinary,
      );
    }
    const over = this.overLimit();
    if (over) throw new Stop('paused', `Claude 사용량이 ${Math.round(over.utilization * 100)}%라 새 단계를 시작하지 않았습니다.`, over.resetsAt * 1000);
  }

  private setLimit(limit: UsageLimit): void {
    this.limit = limit;
    const file = join(this.options.dataDir, 'limit.json');
    writeFileSync(`${file}.tmp`, JSON.stringify(limit), { mode: 0o600 });
    renameSync(`${file}.tmp`, file);
    this.store.emit('limit', limit);
  }

  private async claude<T>(run: Run, call: Pick<ClaudeCall, 'tools' | 'schema' | 'prompt' | 'rulesFile' | 'resume' | 'forkName' | 'signal' | 'onEdit' | 'editOnly' | 'readAlso' | 'onAsk' | 'onDone' | 'builtin'>, stage: ClaudeStage) {
    const { timeouts, models, efforts } = this.options.settings;
    // 파일을 고치는 단계의 안전장치는 Claude Code에만 맞춰져 있다.
    const other = stage !== 'review' || !call.schema ? undefined : isCodex(models[stage]) ? 'Codex' : isGemini(models[stage]) ? 'Gemini' : undefined;
    if (!other) await this.checkLimit(call.signal);
    let last = '';
    const common = {
      ...call,
      model: models[stage],
      effort: efforts[stage],
      cwd: run.folder ?? run.workspace,
      denyRead: run.folder ? this.options.settings.privateFiles : [],
      timeoutMs: timeouts.stageMinutes * 60_000,
      idleMs: timeouts.idleMinutes * 60_000,
      onActivity: (kind: 'tool' | 'thinking' | 'error', text: string) => {
        if (kind === 'thinking' && last === text) return;
        last = text;
        this.store.log(run, kind, text);
      },
      onStart: (active: Omit<ActiveProcess, 'label'>) => {
        run.active = { ...active, label: other?.toLowerCase() ?? 'claude' };
        this.store.save(run);
      },
    };
    if (other) this.store.log(run, 'info', `${other}가 검토합니다`);
    // 다른 회사로 나가므로, 저장소 복사본에서도 막고 준비·검증 명령에만 막던 폴더도 막는다.
    const reading = { ...common, denyRead: [...this.options.settings.privateFiles, ...this.options.settings.privateFolders], schema: call.schema! };
    const outcome = other === 'Codex' ? await callCodex<T>(reading, this.options.codexBinary) : other ? await callGemini<T>(reading, this.options.gemini) : await callClaude<T>(
      {
        ...common,
        onSession: (session) => {
          const old = run.sessions?.[stage];
          if (run.from && old && old !== session) run.oldSessions = [...(run.oldSessions ?? []), old];
          run.sessions = { ...run.sessions, [stage]: session };
          this.store.save(run);
        },
        onLimit: (limit) => this.setLimit(limit),
      },
      this.options.claudeBinary,
    );
    run.active = undefined;
    run.usage.calls += outcome.usage.calls;
    run.usage.inputTokens += outcome.usage.inputTokens;
    run.usage.outputTokens += outcome.usage.outputTokens;
    run.usage.costUsd += outcome.usage.costUsd;
    this.store.save(run);
    return outcome;
  }

  private stopFor(reason: FailureReason, message: string): Stop {
    if (reason === 'limit') {
      const windows = [this.limit?.fiveHour, this.limit?.sevenDay].filter((window) => window !== undefined);
      const fullest = windows.sort((a, b) => b.utilization - a.utilization)[0];
      return new Stop('paused', message, fullest ? fullest.resetsAt * 1000 : undefined);
    }
    if (reason === 'login' || reason === 'paused') return new Stop('paused', message);
    if (reason === 'cancelled') return new Stop('interrupted', message);
    return new Stop('failed', message);
  }

  private commandContext(run: Run, signal: AbortSignal, label: string): CommandContext {
    return {
      workspace: run.workspace,
      dataDir: this.options.dataDir,
      env: this.options.env,
      ports: this.options.ports,
      privateFolders: this.options.settings.privateFolders.map(expandHome),
      timeoutMs: this.options.settings.timeouts.commandMinutes * 60_000,
      signal,
      onStart: (active) => {
        run.active = { ...active, label };
        this.store.save(run);
      },
    };
  }

  /** 명령이 바꾼 파일을 되돌린다. 실패하거나 중지해도 되돌린다. */
  private async keepingFiles<T>(run: Run, state: RepoState, action: () => Promise<T>): Promise<T> {
    const before = await git.snapshot(state.worktree);
    try {
      return await action();
    } finally {
      git.assertWorktree(this.config(state.id), state.worktree);
      if ((await git.snapshot(state.worktree)) !== before) this.store.log(run, 'info', `${state.id}: 명령이 바꾼 파일을 되돌렸습니다${await this.rewind(run, state, before)}`);
    }
  }

  /** 저장해 둔 시점으로 되돌린다. 그 사이 사용자가 저장한 것이 섞여 있을 수 있어 지금 내용을 따로 남기고, 그 위치를 알리는 말을 돌려준다. */
  private async rewind(run: Run, state: RepoState, before: string): Promise<string> {
    const files = await git.changedBetween(state.worktree, before, await git.snapshot(state.worktree));
    const kept = folders.putAside(this.store.runDir(run.id), state.worktree, files);
    await git.restore(state.worktree, before);
    return kept && `. 되돌리기 전 내용을 보관했습니다: ${kept}`;
  }

  /** 멈춘 때와 달라졌는지 비교할 값. 고친 내용을 그대로 커밋만 한 것도 알아챈다. */
  private async mark(state: RepoState): Promise<string> {
    return `${(await git.git(state.worktree, ['rev-parse', 'HEAD'])).trim()} ${await git.snapshot(state.worktree)}`;
  }

  private rules(run: Run): string {
    const configs = run.repos.map((repo) => this.config(repo.id));
    return writeRules(join(this.store.runDir(run.id), 'rules.md'), configs, run.repos);
  }

  private async loadTicket(run: Run): Promise<TicketMaterial> {
    const directory = join(run.workspace, '_ticket');
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    mkdirSync(join(run.workspace, '_output'), { recursive: true, mode: 0o700 });
    const ticket = await this.options.tickets.load(run.ticket.key, directory);
    run.ticket = {
      key: ticket.key,
      summary: ticket.summary,
      status: ticket.status,
      type: ticket.type,
      priority: ticket.priority,
      updated: ticket.updated,
      url: ticket.url,
    };
    run.unreadable = ticket.unreadable;
    writeFileSync(join(this.store.runDir(run.id), 'ticket.json'), JSON.stringify(ticket), { mode: 0o600 });
    return ticket;
  }

  private savedTicket(run: Run): TicketMaterial {
    return JSON.parse(readFileSync(join(this.store.runDir(run.id), 'ticket.json'), 'utf8'));
  }

  private wantsCode(run: Run): boolean {
    return run.analysis?.kind === 'code' || run.analysis?.kind === 'both';
  }

  // ── 단계 ──────────────────────────────────────────────────

  private async analyze(run: Run, signal: AbortSignal): Promise<Stage> {
    const ticket = await this.loadTicket(run);
    this.store.save(run);
    const outcome = await this.claude<Analysis>(
      run,
      {
        tools: READ_TOOLS,
        schema: prompts.ANALYSIS_SCHEMA,
        prompt: prompts.analysisPrompt(ticket, this.options.repos),
        rulesFile: writeRules(join(this.store.runDir(run.id), 'rules.md'), [], []),
        signal,
      },
      'analyze',
    );
    if (!outcome.ok) throw this.stopFor(outcome.reason, outcome.message);
    const known = new Set(this.options.repos.map((repo) => repo.id));
    const unknown = outcome.data.repos.filter((repo) => !known.has(repo.id)).map((repo) => repo.id);
    if (unknown.length) run.notes.push(`등록되지 않은 저장소가 필요할 수 있습니다: ${unknown.join(', ')}`);
    run.analysis = { ...outcome.data, repos: outcome.data.repos.filter((repo) => known.has(repo.id)) };
    if (run.analysis.kind === 'not_dev') throw new Stop('done', `개발 건이 아니라고 판단했습니다. ${run.analysis.reason}`);
    if (this.wantsCode(run) && run.analysis.repos.length === 0) {
      throw new Stop('done', `등록된 저장소에서 할 수 있는 작업을 찾지 못했습니다. ${run.analysis.reason}`);
    }
    return 'plan';
  }

  private async setUpWorktrees(run: Run): Promise<void> {
    const wanted = run.analysis!.repos.map((repo) => repo.id);
    for (const state of run.repos.filter((repo) => !wanted.includes(repo.id) && !repo.worktreeRemoved)) {
      await git.removeWorktree(this.config(state.id), state.worktree, true);
    }
    run.repos = run.repos.filter((repo) => wanted.includes(repo.id) && !repo.worktreeRemoved);
    for (const id of wanted) {
      if (run.repos.some((repo) => repo.id === id)) continue;
      const config = this.config(id);
      const worktree = join(run.workspace, id);
      this.store.log(run, 'info', `${id}: origin/${config.trunk} 최신 상태로 작업 폴더를 만듭니다`);
      if (existsSync(worktree)) await git.removeWorktree(config, worktree, true);
      const baseSha = await git.createWorktree(config, worktree);
      run.repos.push({
        id,
        worktree,
        baseSha,
        branch: '',
        existingBranches: await git.findTicketBranches(config.path, run.ticket.key),
        prepared: false,
        checks: [],
        verdict: 'pending',
        commitTitle: '',
        commitBody: '',
        commits: [],
        made: [],
        changedFiles: [],
        worktreeRemoved: false,
      });
      this.store.save(run);
    }
  }

  private async plan(run: Run, signal: AbortSignal): Promise<Stage> {
    const ticket = await this.loadTicket(run);
    await this.setUpWorktrees(run);
    const call = { tools: READ_TOOLS, schema: prompts.PLAN_SCHEMA, rulesFile: this.rules(run), signal };
    const fresh = () =>
      prompts.planPrompt(ticket, run.analysis!, run, this.options.repos) + (run.feedback ? `\n\n${prompts.replanPrompt(run)}` : '');
    let outcome = run.planSessionId && run.feedback
      ? await this.claude<Omit<Plan, 'version'>>(run, { ...call, prompt: prompts.replanPrompt(run), resume: run.planSessionId }, 'plan')
      : await this.claude<Omit<Plan, 'version'>>(run, { ...call, prompt: fresh() }, 'plan');
    if (!outcome.ok && outcome.reason === 'other' && run.planSessionId) {
      this.store.log(run, 'info', '이전 대화를 이어가지 못해 새로 계획합니다');
      outcome = await this.claude<Omit<Plan, 'version'>>(run, { ...call, prompt: fresh() }, 'plan');
    }
    if (!outcome.ok) throw this.stopFor(outcome.reason, outcome.message);
    const plan: Plan = { ...outcome.data, version: (run.plan?.version ?? 0) + 1 };
    const selected = new Set(run.repos.map((repo) => repo.id));
    const invalid = plan.changes.filter(
      (change) => !selected.has(change.repo) || !safePath(change.path) || (change.to !== undefined && change.to !== '' && !safePath(change.to)),
    );
    plan.changes = plan.changes.filter((change) => !invalid.includes(change));
    for (const change of invalid) plan.risks.push(`대상 저장소가 아니거나 경로가 잘못돼 계획에서 뺐습니다: ${change.repo}/${change.path}`);
    for (const state of run.repos) {
      const paths = plan.changes.filter((change) => change.repo === state.id).map((change) => change.to || change.path);
      const ignored = new Set(await git.ignoredFiles(state.worktree, paths.map((path) => safePath(path)!)));
      plan.changes = plan.changes.filter((change) => change.repo !== state.id || !ignored.has(safePath(change.to || change.path)!));
      for (const path of ignored) plan.risks.push(`.gitignore 대상이라 커밋할 수 없어 계획에서 뺐습니다. 필요하면 직접 고쳐주세요: ${state.id}/${path}`);
    }
    // 분석 때는 코드 수정이 아니라고 봤어도 계획에 파일이 있으면 브랜치와 검증이 필요하다.
    if (plan.changes.length && !this.wantsCode(run)) run.analysis!.kind = 'both';
    run.plan = plan;
    run.planSessionId = outcome.sessionId;
    run.feedback = '';
    throw new Stop('awaiting_approval', '계획을 확인하고 승인해 주세요.');
  }

  private async prepare(run: Run, state: RepoState, files: string[], signal: AbortSignal): Promise<void> {
    const config = this.config(state.id);
    const context = this.commandContext(run, signal, 'prepare');
    await this.keepingFiles(run, state, async () => {
      for (const command of [...config.prepare, ...expandCommands(config, 'warmup', files)]) {
        this.store.log(run, 'info', `${state.id}: 준비 ${command}`);
        const result = await runShell(command, state.worktree, context, { network: true });
        if (signal.aborted) throw new Stop('interrupted', '중지했습니다.');
        if (!result.ok) throw new Stop('failed', `${state.id}: 준비 명령이 실패했습니다. (${command})\n${result.output.slice(-1500)}`);
      }
    });
    state.prepared = true;
  }

  private async implement(run: Run, signal: AbortSignal): Promise<Stage> {
    const plan = run.plan!;
    if (run.feedback) {
      const { updated } = run.ticket;
      await this.loadTicket(run);
      if (updated !== run.ticket.updated) run.notes = [...new Set([...run.notes, '수정 요청을 처리할 때 Jira 티켓이 바뀌어 있어 새 내용으로 진행했습니다.'])];
    }
    const ticket = this.savedTicket(run);
    mkdirSync(join(run.workspace, '_output'), { recursive: true, mode: 0o700 });
    for (const state of run.repos) {
      const config = this.config(state.id);
      if (state.worktreeRemoved) {
        await git.reattachWorktree(config, state.worktree, state.branch, state.baseSha);
        state.worktreeRemoved = false;
      }
      // 지난번 결과가 이번 수정의 결과처럼 보이지 않게 비운다.
      Object.assign(state, { checks: [], verdict: 'pending', verifiedTree: undefined, uncommitted: false });
      this.store.save(run);
      git.assertWorktree(config, state.worktree);
      const planned = plan.changes.filter((change) => change.repo === state.id).flatMap((change) => [change.path, change.to ?? '']);
      if (this.wantsCode(run) && !state.prepared) {
        await this.prepare(run, state, planned, signal);
        if (state.commits.length === 0 && (await git.changedFiles(state.worktree)).length === 0) {
          const commands = expandCommands(config, 'verify', planned);
          await this.keepingFiles(run, state, () =>
            ensureBaseline(state, commands, this.commandContext(run, signal, 'baseline'), (command) =>
              this.store.log(run, 'info', `${state.id}: 수정 전 상태 확인 ${command}`),
            ),
          );
          if (signal.aborted) throw new Stop('interrupted', '중지했습니다.');
        }
        this.store.save(run);
      }
      if (this.wantsCode(run) && !state.branch) {
        state.branch = await git.startBranch(config, state.worktree, `${run.ticket.key}-${slug(run.analysis!.branchSlug)}`);
        this.store.log(run, 'info', `${state.id}: ${state.branch} 브랜치를 만들었습니다`);
        this.store.save(run);
      }
      await this.startFrom(run, state);
      this.store.save(run);
    }
    run.left = undefined;

    const diff = await this.diff(run);
    const edited = new Set<string>();
    try {
      const outcome = await this.claude<ImplementResult>(
        run,
        {
          tools: EDIT_TOOLS,
          schema: prompts.IMPLEMENT_SCHEMA,
          prompt: prompts.implementPrompt(ticket, run, this.options.repos, diff),
          rulesFile: this.rules(run),
          signal,
          onEdit: (path) => edited.add(path),
        },
        'implement',
      );
      if (!outcome.ok) throw this.stopFor(outcome.reason, outcome.message);
      for (const state of run.repos) {
        git.assertWorktree(this.config(state.id), state.worktree);
        const rejected = applyFileOperations(state.worktree, allowedPaths(plan, state.id, [...run.acceptedFiles, ...run.unplannedFiles]), {
          deletes: outcome.data.deletes.filter((item) => item.repo === state.id).map((item) => item.path),
          renames: outcome.data.renames.filter((item) => item.repo === state.id),
        });
        for (const path of rejected) run.notes.push(`계획에 없어 처리하지 않은 삭제·이동: ${state.id}/${path}`);
        const message = outcome.data.commits.find((commit) => commit.repo === state.id);
        if (message) {
          state.commitTitle = message.title;
          state.commitBody = message.body;
        }
      }
      run.notes = [...new Set([...run.notes, ...outcome.data.notes, ...(await this.uncommittable(run, edited))])];
    } catch (error) {
      // 이어서 할 때 그 사이 사용자가 고쳤는지 알 수 있게 남긴다.
      for (const state of run.repos) (run.left ??= {})[state.id] = await this.mark(state).catch(() => '');
      throw error;
    }
    run.snapshots = {};
    return 'verify';
  }

  /** 지난번에 고치다 멈췄으면 시작 전으로 되돌린다. 그 사이 사용자가 고쳤거나 알 수 없으면 지우지 않고 이어서 한다. */
  private async startFrom(run: Run, state: RepoState): Promise<void> {
    const before = run.snapshots[state.id];
    const now = await git.snapshot(state.worktree);
    if (before && before !== now) {
      const left = run.left?.[state.id];
      if (left === (await this.mark(state))) {
        this.store.log(run, 'info', `${state.id}: 고치다 멈춘 파일을 되돌리고 다시 시작합니다${await this.rewind(run, state, before)}`);
        return;
      }
      if (left) run.handoff ||= BY_USER;
      this.store.log(run, 'info', `${state.id}: ${left ? '멈춘 뒤 직접 고친 내용이 있어' : '어디까지 고쳤는지 기록이 없어'} 지금 파일 그대로 이어서 합니다`);
    }
    run.snapshots[state.id] = now;
  }

  /** 고쳤지만 git이 알아채지 못해 커밋에 들어가지 않는 파일을 알린다. */
  private async uncommittable(run: Run, edited: Set<string>): Promise<string[]> {
    const root = realpathSync(run.workspace);
    const paths = [...edited].map((path) => (isAbsolute(path) ? relative(path.startsWith(root + sep) ? root : run.workspace, path) : path));
    const outside = paths.filter((path) => !['_output', ...run.repos.map((state) => state.id)].includes(path.split(sep)[0]));
    const ignored: string[] = [];
    for (const state of run.repos) {
      const own = paths.filter((path) => path.startsWith(`${state.id}/`)).map((path) => path.slice(state.id.length + 1));
      ignored.push(...(await git.ignoredFiles(state.worktree, own)).map((path) => `${state.id}/${path}`));
    }
    return [...outside, ...ignored].map((path) => `커밋에 들어가지 않는 위치의 파일을 고쳤습니다: ${path}`);
  }

  private async verify(run: Run, signal: AbortSignal): Promise<Stage> {
    const plan = run.plan!;
    run.unplannedFiles = [];
    for (const state of run.repos) {
      git.assertWorktree(this.config(state.id), state.worktree);
      const pending = await git.changedFiles(state.worktree);
      run.unplannedFiles.push(...unplannedFiles(plan, state.id, pending, run.acceptedFiles).map((file) => `${state.id}/${file}`));
      state.changedFiles = await git.changedFiles(state.worktree, state.baseSha);
    }
    if (run.unplannedFiles.length) {
      throw new Stop('needs_attention', '계획에 없는 파일이 바뀌어 검증을 실행하지 않고 멈췄습니다.');
    }
    this.collectOutputs(run);
    if (run.repos.every((state) => state.changedFiles.length === 0) && run.outputs.length === 0) {
      throw new Stop('failed', '바뀐 파일이 없습니다. 수정 요청에 원하는 내용을 더 자세히 적어주세요.');
    }

    for (const state of run.repos) Object.assign(state, { checks: [], verdict: 'pending', verifiedTree: undefined });
    let failures = '';
    for (const state of run.repos) {
      if (state.changedFiles.length === 0) state.verdict = 'unchanged';
      else failures += await this.verifyRepo(run, state, signal);
      this.store.save(run);
    }
    run.failureLog = failures.trim();
    if (run.failureLog) {
      if (run.fixAttempts >= this.options.settings.maxFixAttempts) {
        throw new Stop('failed', `자동 수정 ${run.fixAttempts}번 뒤에도 검증이 실패했습니다. 커밋하지 않았습니다.`);
      }
      run.fixAttempts += 1;
      this.store.log(run, 'info', `검증 실패를 고칩니다 (${run.fixAttempts}/${this.options.settings.maxFixAttempts})`);
      return 'implement';
    }
    return 'review';
  }

  /** 새로 생긴 실패의 출력을 돌려준다. */
  private async verifyRepo(run: Run, state: RepoState, signal: AbortSignal): Promise<string> {
    const config = this.config(state.id);
    const context = this.commandContext(run, signal, 'verify');
    if (state.changedFiles.some((file) => runsCode(file))) {
      this.store.log(run, 'info', `${state.id}: 빌드 설정이 바뀌어 준비 명령을 다시 실행합니다`);
      await this.prepare(run, state, state.changedFiles, signal);
    }
    const pending = (await git.changedFiles(state.worktree)).filter((file) => existsSync(join(state.worktree, file)));
    for (const command of pending.length ? config.format : []) {
      this.store.log(run, 'info', `${state.id}: 형식 정리 ${command}`);
      const formatted = await runShell(command, state.worktree, context, { files: pending });
      git.assertWorktree(config, state.worktree);
      if (signal.aborted) throw new Stop('interrupted', '중지했습니다.');
      if (!formatted.ok) run.notes = [...new Set([...run.notes, `${state.id}: 형식 정리 명령이 실패했습니다 (${command})`])];
    }
    const tree = await git.snapshot(state.worktree);
    const commands = expandCommands(config, 'verify', state.changedFiles);
    let failures = '';
    await this.keepingFiles(run, state, async () => {
      for (const command of commands) {
        this.store.log(run, 'info', `${state.id}: ${command}`);
        const { result, missing, cancelled } = await check(state, command, context);
        if (cancelled || signal.aborted) throw new Stop('interrupted', '중지했습니다.');
        state.checks.push(result);
        if (result.newFailure) {
          state.verdict = 'fail';
          failures += `\n## ${state.id}: ${command}\n${result.tail}\n`;
          this.store.log(run, 'error', `${state.id}: 실패 ${command}`);
        }
        this.store.save(run);
        if (result.current === 'timeout') throw new Stop('failed', `${state.id}: 검증이 제한 시간을 넘겼습니다. (${command})`);
        if (missing) throw new Stop('failed', `${state.id}: 검증 명령을 실행할 수 없습니다. 설정이나 설치 상태를 확인해 주세요. (${command})`);
      }
    });
    state.verifiedTree = tree;
    state.changedFiles = await git.changedFiles(state.worktree, state.baseSha);
    if (!failures) state.verdict = !commands.length ? 'none' : state.checks.some((item) => item.current === 'fail') ? 'baseline_failed' : 'pass';
    return failures;
  }

  private collectOutputs(run: Run): void {
    const source = join(run.workspace, '_output');
    const target = join(this.store.runDir(run.id), 'outputs');
    rmSync(target, { recursive: true, force: true });
    // 링크를 따라가면 작업 폴더 밖의 파일이 결과물로 복사될 수 있다.
    const real = lstatSync(source, { throwIfNoEntry: false })?.isDirectory();
    run.outputs = real ? readdirSync(source, { recursive: true, encoding: 'utf8' }).filter((name) => lstatSync(join(source, name)).isFile()).sort() : [];
    for (const name of run.outputs) {
      mkdirSync(dirname(join(target, name)), { recursive: true, mode: 0o700 });
      copyFileSync(join(source, name), join(target, name));
    }
  }

  /** 모든 저장소의 변경을 하나로 잇는다. */
  async diff(run: Run): Promise<string> {
    if (run.folder) return folders.folderDiff(run, this.store.runDir(run.id));
    const parts: string[] = [];
    for (const state of run.repos) {
      if (state.worktreeRemoved) {
        const text = state.branch
          ? await git.git(this.config(state.id).path, ['diff', '--no-ext-diff', '--no-textconv', state.baseSha, state.branch], { quiet: true })
          : '';
        if (text) parts.push(`# 저장소: ${state.id}\n${text}`);
        continue;
      }
      const text = await git.diffFrom(state.worktree, state.baseSha);
      if (text) parts.push(`# 저장소: ${state.id}\n${text}`);
    }
    return parts.join('\n');
  }

  private async review(run: Run, signal: AbortSignal): Promise<Stage> {
    let text = await this.diff(run);
    for (const name of run.outputs) {
      text += `\n# 결과물: _output/${name}\n${readFileSync(join(this.store.runDir(run.id), 'outputs', name), 'utf8')}\n`;
    }
    if (text.length > MAX_DIFF) {
      const files = run.repos.flatMap((state) => state.changedFiles.map((file) => `${state.id}/${file}`));
      text = `${text.slice(0, MAX_DIFF)}\n\n(길어서 잘렸습니다. 아래 목록 중 위에 없는 파일은 Read로 직접 확인하세요)\n${files.join('\n')}`;
    }
    const outcome = await this.claude<{ summary: string; findings: ReviewFinding[] }>(
      run,
      { tools: READ_TOOLS, schema: prompts.REVIEW_SCHEMA, prompt: prompts.reviewPrompt(this.savedTicket(run), run, text), rulesFile: this.rules(run), signal },
      'review',
    );
    if (!outcome.ok) throw this.stopFor(outcome.reason, outcome.message);
    this.setReview(run, outcome.data.summary, outcome.data.findings);
    return 'commit';
  }

  // ── 고른 폴더의 원본에서 하는 단계 ────────────────────────

  /** 첨부 이미지는 사용자 폴더에 섞이지 않게 앱의 폴더에 받는다. */
  private async folderTickets(run: Run, said: string): Promise<{ tickets: TicketMaterial[]; readAlso: string[] }> {
    const tickets = run.ticket.key ? [await this.loadTicket(run)] : [];
    const directory = join(run.workspace, '_ticket');
    for (const key of (run.tickets ?? []).filter((item) => item !== run.ticket.key && said.includes(item))) {
      mkdirSync(directory, { recursive: true, mode: 0o700 });
      try {
        tickets.push(await this.options.tickets.load(key, directory));
      } catch (error) {
        // 티켓 하나를 못 읽어도 대화는 이어간다. Claude에게도 읽지 못했다고 알린다.
        this.store.log(run, 'error', `${key}: ${(error as Error).message}`);
        const empty = { summary: '', status: '', type: '', priority: '', updated: '', url: '', description: '', reporter: '', comments: [], related: [], attachments: [] };
        tickets.push({ ...empty, key, unreadable: [`티켓 전체: ${(error as Error).message}`] });
      }
    }
    for (const file of tickets.flatMap((ticket) => ticket.attachments)) if (file.localPath) file.localPath = join(run.workspace, file.localPath);
    return { tickets, readAlso: tickets.length ? [directory] : [] };
  }

  /** 지금까지 사용자가 한 말 */
  private said(run: Run): string {
    return (run.talk ?? []).map(({ ask }) => ask).join('\n');
  }

  private reply(run: Run, text: string): void {
    const last = run.talk?.at(-1);
    if (last) last.answer = text;
  }

  private folderRules(run: Run): string {
    const paths = (run.plan?.changes ?? []).map((change) => change.path);
    const files = [...folders.byRepo(run.folder!, paths, this.options.repos).flatMap(({ repo }) => repo.rules), ...folders.ruleFiles(run.folder!, paths)];
    return writeFolderRules(join(this.store.runDir(run.id), 'rules.md'), [...new Set(files)]);
  }

  private async planFolder(run: Run, signal: AbortSignal): Promise<Stage> {
    type Result = Omit<Plan, 'version' | 'changes'> & { answer: string; changes: Omit<Plan['changes'][number], 'repo'>[] };
    // 지금까지 명령어만 썼으면 읽기만 하는 방식과 답변 형식을 아직 모르는 대화다.
    const untold = !run.plan;
    const resuming = Boolean(run.planSessionId && run.feedback);
    const { tickets, readAlso } = await this.folderTickets(run, resuming ? run.feedback : this.said(run));
    this.store.save(run);
    const call = { tools: READ_TOOLS, schema: folderPrompts.FOLDER_PLAN_SCHEMA, rulesFile: this.folderRules(run), readAlso, signal };
    const fresh = () =>
      [folderPrompts.folderPlanPrompt(tickets, run, this.options.repos), ...(run.feedback ? [folderPrompts.folderHistory(run), folderPrompts.folderReplanPrompt(run, [])] : [])].filter(Boolean).join('\n\n');
    const first = () => ({ ...call, prompt: fresh(), ...(run.from && { prompt: folderPrompts.RESUMED + fresh(), resume: run.from, forkName: run.ticket.summary }) });
    let outcome = await this.claude<Result>(
      run,
      resuming ? { ...call, prompt: untold ? folderPrompts.RESUMED + folderPrompts.folderPlanPrompt(tickets, run, this.options.repos) : folderPrompts.folderReplanPrompt(run, tickets), resume: run.planSessionId } : first(),
      'plan',
    );
    if (!outcome.ok && outcome.reason === 'other' && resuming) {
      this.store.log(run, 'info', '이전 대화를 이어가지 못해 새로 시작합니다');
      outcome = await this.claude<Result>(run, first(), 'plan');
    }
    if (!outcome.ok) throw this.stopFor(outcome.reason, outcome.message);
    const { answer, changes, ...rest } = outcome.data;
    const plan: Plan = { ...rest, version: (run.plan?.version ?? 0) + 1, changes: [] };
    const repo = basename(run.folder!);
    for (const change of changes) {
      const checked = [change.path, ...(change.to ? [change.to] : [])].map((path) => ({ path, ...folders.editablePath(run.folder!, path) }));
      const bad = checked.find((item) => 'problem' in item);
      if (bad && 'problem' in bad) plan.risks.push(`계획에서 뺐습니다: ${bad.path} (${bad.problem})`);
      else plan.changes.push({ ...change, repo });
    }
    run.plan = plan;
    run.planSessionId = outcome.sessionId;
    run.feedback = '';
    // 새로 고칠 때만 지난 결과를 비운다. 답만 했으면 앞서 고친 결과를 계속 보여준다.
    if (plan.changes.length) Object.assign(run, { findings: [], reviewSummary: '', failureLog: '', fixAttempts: 0, checks: [], notes: [] });
    run.analysis = { kind: plan.changes.length ? 'code' : 'investigate', reason: '', branchSlug: '', repos: [] };
    // 고칠 파일을 모두 뺐다면 왜 고칠 수 없는지도 함께 알린다.
    const dropped = changes.length ? `\n\n${plan.risks.map((risk) => `- ${risk}`).join('\n')}` : '';
    run.answer = plan.changes.length ? '' : (answer.trim() || plan.summary) + dropped;
    this.reply(run, run.answer || plan.summary);
    if (run.answer) throw new Stop('done', '답을 정리했습니다. 이번에 고친 파일은 없습니다.');
    run.places = await folders.findPlaces(run.folder!, plan.changes.map((change) => change.path));
    throw new Stop('awaiting_approval', '계획을 확인하고 승인해 주세요.');
  }

  /** 대화 칸에 적은 Claude Code 명령어를 실행한다. */
  private async runCommand(run: Run, signal: AbortSignal): Promise<Stage> {
    const { text, builtin } = run.command!;
    const resume = run.planSessionId ?? run.from;
    try {
      const outcome = await this.claude<string>(
        run,
        {
          tools: COMMAND_TOOLS,
          prompt: text,
          resume,
          ...(!run.planSessionId && run.from && { forkName: run.ticket.summary }),
          signal,
          builtin,
          ...this.asker(run, signal),
        },
        'plan',
      );
      if (!outcome.ok) throw this.stopFor(outcome.reason, outcome.message);
      run.planSessionId = outcome.sessionId;
      run.feedback = '';
      run.answer = /^Shell command .*failed for pattern/.test(outcome.data)
        ? `이 명령어는 시작할 때 셸 명령을 실행하는데, 이 폴더에서는 되지 않아 멈췄습니다.\n\n\`\`\`\n${outcome.data}\n\`\`\``
        : outcome.data.trim() || (/^\/compact\b/.test(text) ? '앞의 대화를 짧게 요약했습니다. 요약한 내용을 기억한 채로 이어서 말할 수 있습니다.' : '명령어를 실행했습니다.');
      this.reply(run, run.answer);
    } finally {
      // 허락받아 고친 파일도 되돌릴 수 있게 남긴다.
      folders.recordEdits(run);
      this.store.save(run);
    }
    throw new Stop('done', '명령어를 실행했습니다.');
  }

  /** 명령어가 고치거나 실행하려 할 때 하나씩 차례로 허락을 받는다. */
  private asker(run: Run, signal: AbortSignal): Required<Pick<ClaudeCall, 'onAsk' | 'onDone'>> {
    /** 허락한 뒤 아직 끝나지 않은 도구와 고칠 파일. 명령은 어떤 파일을 고칠지 모른다 */
    const working = new Map<string, string | undefined>();
    let editsAllowed = false;
    let line: Promise<unknown> = Promise.resolve();

    const decide = async (request: ToolRequest, cancelled: AbortSignal): Promise<Permission> => {
      if (FREE_TOOLS.includes(request.tool)) return { allow: true };
      const checked = screen(run.folder!, request);
      const asking = describeRequest(request, 'path' in checked ? checked.path : undefined);
      const problem = 'problem' in checked ? checked.problem : asking.text.length + asking.before.length + asking.after.length > MAX_ASK ? '내용이 너무 길어 화면에서 확인할 수 없습니다' : '';
      if (problem) {
        this.store.log(run, 'error', `막았습니다: ${brief(asking, request)} (${problem})`);
        return { allow: false, message: `${problem}. 필요하면 사용자가 직접 할 일로 적어 주세요.` };
      }
      if (!(asking.path && editsAllowed)) {
        const { allow, always } = await this.wait(run, asking, AbortSignal.any([signal, cancelled]));
        this.store.log(run, 'info', `${allow ? '허락' : '거절'}: ${brief(asking, request)}`);
        if (!allow) return { allow: false, message: '사용자가 화면에서 거절했습니다. 같은 일을 다른 방법으로 다시 시도하지 마세요.' };
        editsAllowed ||= always && Boolean(asking.path);
      }
      if (asking.path) {
        // 물어보는 사이에 바뀌었을 수 있으므로 원본을 보관하기 직전에 다시 확인한다.
        const again = folders.editablePath(run.folder!, asking.path);
        if ('problem' in again) return { allow: false, message: again.problem };
        folders.keepOriginals(run, this.store.runDir(run.id), [asking.path]);
      } else if (request.tool === 'Bash') folders.expectEdits(run, this.store.runDir(run.id));
      if (asking.path || request.tool === 'Bash') {
        if (request.id) working.set(request.id, asking.path);
        this.store.save(run);
      }
      return { allow: true };
    };
    return {
      onAsk: (request, cancelled) => {
        const next = line.then(() => decide(request, cancelled));
        line = next.catch(() => {});
        return next;
      },
      // 다음 허락을 기다리는 동안 사용자가 고칠 수 있으므로 끝날 때마다 적는다.
      onDone: (id) => {
        if (!working.has(id)) return;
        working.delete(id);
        // 명령이 아직 돌고 있으면 방금 고친 파일도 다시 바뀔 수 있다. 그 명령이 끝날 때 함께 적는다.
        const busy = [...working.values()];
        if (!busy.includes(undefined)) folders.recordEdits(run, busy);
        this.store.save(run);
      },
    };
  }

  /** 화면에서 답할 때까지 기다린다. 중지하면 거절로 본다. */
  private async wait(run: Run, asking: Asking, signal: AbortSignal): Promise<{ allow: boolean; always: boolean }> {
    if (signal.aborted) return { allow: false, always: false };
    this.options.notify?.(`${run.ticket.key || run.ticket.summary.slice(0, 30)} 허락 필요`, asking.path ? `${asking.path} 파일을 고치려고 합니다.` : '명령어가 허락을 기다립니다.');
    run.asking = asking;
    this.store.save(run);
    try {
      return await new Promise((resolve) => {
        this.answering.set(run.id, resolve);
        signal.addEventListener('abort', () => resolve({ allow: false, always: false }), { once: true });
      });
    } finally {
      this.answering.delete(run.id);
      run.asking = undefined;
      this.store.save(run);
    }
  }

  /** 승인했거나 추가로 허용한 파일 */
  private folderFiles(run: Run): Set<string> {
    const allowed = allowedPaths(run.plan!, basename(run.folder!), run.acceptedFiles);
    return new Set([...allowed].filter((path) => 'path' in folders.editablePath(run.folder!, path)));
  }

  private async implementFolder(run: Run, signal: AbortSignal): Promise<Stage> {
    type Result = { summary: string; deletes: { path: string }[]; renames: { from: string; to: string }[]; notes: string[]; moreFiles: { path: string; why: string }[] };
    const folder = run.folder!;
    const repo = basename(folder);
    const runDir = this.store.runDir(run.id);
    const { tickets, readAlso } = await this.folderTickets(run, this.said(run));
    const allowed = this.folderFiles(run);
    run.checks = [];
    this.store.save(run);
    let more: Result['moreFiles'] = [];
    try {
      // 고치기 전에 한 번 돌려 두어야 사용자가 작업하던 코드의 원래 실패와 구분할 수 있다.
      const edited = folders.byRepo(folder, folders.changedFiles(run).map((file) => file.path), this.options.repos).map((target) => target.root);
      for (const target of folders.byRepo(folder, [...allowed], this.options.repos)) {
        if (edited.includes(target.root)) continue;
        const commands = expandCommands(target.repo, 'verify', target.files);
        await ensureBaseline(this.folderState(run, target), commands, { ...this.commandContext(run, signal, 'baseline'), workspace: target.root }, (command) =>
          this.store.log(run, 'info', `${target.repo.id}: 수정 전 상태 확인 ${command}`),
        );
        if (signal.aborted) throw new Stop('interrupted', '중지했습니다.');
      }
      const diff = await this.diff(run);
      // 위의 확인은 오래 걸린다. 그동안 사용자가 저장한 내용도 원본에 들어가게 고치기 직전에 보관한다.
      folders.keepOriginals(run, runDir, allowed);
      this.store.save(run);
      const outcome = await this.claude<Result>(
        run,
        {
          tools: EDIT_TOOLS,
          schema: folderPrompts.FOLDER_IMPLEMENT_SCHEMA,
          prompt: folderPrompts.folderImplementPrompt(tickets, run, diff),
          rulesFile: this.folderRules(run),
          // 한글 파일 이름은 자모가 나뉜 형태로 저장돼 있을 수 있다.
          editOnly: [...new Set([...allowed].flatMap((path) => [path, path.normalize('NFD')]))].map((path) => join(folder, path)),
          readAlso,
          signal,
        },
        'implement',
      );
      if (!outcome.ok) throw this.stopFor(outcome.reason, outcome.message);
      const rejected = applyFileOperations(folder, allowed, {
        deletes: outcome.data.deletes.map((item) => item.path),
        renames: outcome.data.renames,
      });
      run.notes = [...new Set([...run.notes, ...outcome.data.notes, ...rejected.map((path) => `계획에 없어 처리하지 않은 삭제·이동: ${path}`)])];
      more = outcome.data.moreFiles;
      this.reply(run, outcome.data.summary);
    } finally {
      // 중간에 멈춰도 어디까지 앱이 고쳤는지 남겨야 되돌릴 수 있다.
      folders.recordEdits(run);
      this.store.save(run);
    }
    run.unplannedFiles = [];
    for (const { path, why } of more) {
      const checked = folders.editablePath(folder, path);
      if ('problem' in checked) run.notes = [...new Set([...run.notes, `고쳐야 하지만 고칠 수 없는 파일: ${path} (${checked.problem})`])];
      else if (!allowed.has(checked.path.normalize('NFC'))) {
        run.unplannedFiles.push(`${repo}/${checked.path}`);
        this.store.log(run, 'info', `계획에 없는 파일이 더 필요합니다: ${checked.path}. ${why}`);
      }
    }
    if (run.unplannedFiles.length) throw new Stop('needs_attention', '계획에 없는 파일도 고쳐야 한다고 합니다. 아직 고치지 않았습니다.');
    return 'verify';
  }

  /** 검증 기능이 쓰는 저장소 상태. 원본 폴더를 가리키므로 run.repos에는 넣지 않는다. */
  private folderState(run: Run, target: { repo: RepoConfig; root: string }): RepoState {
    return { id: target.repo.id, worktree: target.root, baseSha: `folder-${run.id}`, checks: [] } as unknown as RepoState;
  }

  private async verifyFolder(run: Run, signal: AbortSignal): Promise<Stage> {
    const changed = folders.changedFiles(run).map((file) => file.path);
    if (!changed.length) throw new Stop('failed', '바뀐 파일이 없습니다. 수정 요청에 원하는 내용을 더 자세히 적어주세요.');
    run.checks = [];
    let failures = '';
    for (const target of folders.byRepo(run.folder!, changed, this.options.repos)) {
      const context = { ...this.commandContext(run, signal, 'verify'), workspace: target.root };
      for (const command of expandCommands(target.repo, 'verify', target.files)) {
        this.store.log(run, 'info', `${target.repo.id}: ${command}`);
        const { result, missing, cancelled } = await check(this.folderState(run, target), command, context);
        if (cancelled || signal.aborted) throw new Stop('interrupted', '중지했습니다.');
        const unusable = missing || result.current === 'timeout';
        run.checks.push({ ...result, command: `${target.repo.id}: ${command}`, newFailure: result.newFailure && !unusable });
        if (unusable) run.notes = [...new Set([...run.notes, `검증 명령을 끝까지 돌리지 못했습니다: ${target.repo.id}: ${command}`])];
        else if (result.newFailure) failures += `\n## ${target.repo.id}: ${command}\n${result.tail}\n`;
        this.store.save(run);
      }
    }
    run.failureLog = failures.trim();
    if (!run.failureLog) return 'review';
    if (run.fixAttempts >= this.options.settings.maxFixAttempts) {
      throw new Stop('failed', `자동 수정 ${run.fixAttempts}번 뒤에도 검증이 실패했습니다. 고친 파일은 그대로 있습니다.`);
    }
    run.fixAttempts += 1;
    this.store.log(run, 'info', `검증 실패를 고칩니다 (${run.fixAttempts}/${this.options.settings.maxFixAttempts})`);
    return 'implement';
  }

  private async reviewFolder(run: Run, signal: AbortSignal): Promise<Stage> {
    const { tickets, readAlso } = await this.folderTickets(run, this.said(run));
    let text = await this.diff(run);
    if (text.length > MAX_DIFF) {
      const files = folders.changedFiles(run).map((file) => file.path);
      text = `${text.slice(0, MAX_DIFF)}\n\n(길어서 잘렸습니다. 아래 목록 중 위에 없는 파일은 Read로 직접 확인하세요)\n${files.join('\n')}`;
    }
    const outcome = await this.claude<{ summary: string; findings: Omit<ReviewFinding, 'repo'>[] }>(
      run,
      { tools: READ_TOOLS, schema: folderPrompts.FOLDER_REVIEW_SCHEMA, prompt: folderPrompts.folderReviewPrompt(tickets, run, text), rulesFile: this.folderRules(run), readAlso, signal },
      'review',
    );
    if (!outcome.ok) throw this.stopFor(outcome.reason, outcome.message);
    this.setReview(run, outcome.data.summary, outcome.data.findings.map((finding) => ({ ...finding, repo: basename(run.folder!) })));
    run.feedback = '';
    const serious = run.findings.filter((finding) => finding.severity === 'high').length;
    throw new Stop('done', `원본 파일 ${folders.changedFiles(run).length}개를 고쳤습니다. 커밋은 하지 않았습니다.${serious ? ` 리뷰에서 심각한 지적이 ${serious}건 나왔습니다.` : ''}`);
  }

  private setReview(run: Run, summary: string, findings: ReviewFinding[]): void {
    const order = { high: 0, medium: 1, low: 2 };
    run.findings = findings.sort((a, b) => order[a.severity] - order[b.severity]);
    run.reviewSummary = summary;
  }

  private async commitRepo(run: Run, state: RepoState): Promise<void> {
    const config = this.config(state.id);
    git.assertWorktree(config, state.worktree);
    // 옛 기록에는 없다. 아래에서 commits에 사용자의 커밋이 섞이기 전에 채운다.
    state.made ??= [...state.commits];
    const files = await git.changedFiles(state.worktree);
    // 커밋 직후 앱이 꺼졌어도 기록이 맞도록 실제 이력에서 읽는다.
    const history = () => git.commitsSince(state.worktree, state.baseSha);
    if (files.length === 0) {
      state.commits = await history();
      state.uncommitted = false;
      return;
    }
    const branch = (await git.git(state.worktree, ['branch', '--show-current'])).trim();
    if (!branch || branch !== state.branch || branch.toLowerCase() === config.trunk.toLowerCase()) {
      throw new Stop('failed', `${state.id}: 예상한 작업 브랜치가 아니어서 커밋하지 않았습니다.`);
    }
    if ((await git.snapshot(state.worktree)) !== state.verifiedTree) {
      run.stage = 'verify';
      throw new Stop('failed', `${state.id}: 검증한 뒤 파일이 바뀌어 커밋하지 않았습니다. 다시 검증해야 합니다.`);
    }
    const made = await git.commitFiles(state.worktree, files, commitMessage(run, state));
    state.made.push(made);
    state.uncommitted = false;
    state.commits = await history();
    this.store.log(run, 'info', `${state.id}: 로컬 커밋 ${state.commits.at(-1)!.slice(0, 9)}`);
    this.store.save(run);
  }

  private async commit(run: Run): Promise<Stage> {
    const manual: string[] = [];
    const count = () => run.repos.reduce((sum, state) => sum + state.commits.length, 0);
    const before = count();
    for (const state of run.repos) {
      if (state.changedFiles.length === 0) continue;
      if (this.config(state.id).commitMode !== 'manual') await this.commitRepo(run, state);
      else if ((await git.changedFiles(state.worktree)).length) {
        state.uncommitted = true;
        manual.push(state.id);
      }
    }
    const unchanged = run.feedback && count() === before && !manual.length;
    run.feedback = '';
    run.failureLog = '';
    const serious = run.findings.filter((finding) => finding.severity === 'high').length;
    const parts = [
      unchanged ? '이번 요청으로 바뀐 코드는 없습니다.' : count() > before ? '로컬 커밋까지 끝났습니다.' : '작업이 끝났습니다.',
      manual.length ? `${manual.join(', ')}은(는) 커밋 버튼을 눌러야 커밋됩니다.` : '',
      run.outputs.length ? '만든 SQL·문서는 실행되지 않았습니다.' : '',
      serious ? `리뷰에서 심각한 지적이 ${serious}건 나왔습니다.` : '',
    ];
    throw new Stop('done', parts.filter(Boolean).join(' '));
  }
}

const NOTICE: Partial<Record<RunStatus, string>> = {
  awaiting_approval: '승인 대기',
  needs_attention: '확인 필요',
  paused: '일시정지',
  failed: '실패',
  done: '완료',
};

function slug(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50).replace(/-+$/, '') || 'work';
}

/** 저장소 규칙이 금지하는 항목이 섞여도 커밋에 남지 않게 앱이 한 번 더 거른다. */
export function commitMessage(run: Pick<Run, 'ticket' | 'plan'>, state: Pick<RepoState, 'commitTitle' | 'commitBody'>): string {
  const clean = (value: string) => value.replace(/#time\s+\S+/gi, '').replace(/[ \t]{2,}/g, ' ').trim();
  let title = clean(state.commitTitle.split('\n')[0] || run.plan?.summary.split('\n')[0] || run.ticket.summary);
  if (!title.startsWith(run.ticket.key)) title = `${run.ticket.key} ${title}`;
  const body = state.commitBody
    .split('\n')
    .filter((line) => !/^\s*(co-authored-by|signed-off-by|generated with)/i.test(line))
    .map((line) => line.replace(/#time\s+\S+/gi, '').trimEnd())
    .join('\n')
    .trim();
  return body ? `${title.slice(0, 120)}\n\n${body}\n` : `${title.slice(0, 120)}\n`;
}
