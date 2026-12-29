import { createReadStream, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import { extname, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { commandName, findCommand } from './commands.ts';
import { ConnectionError } from './connection.ts';
import type { Connection } from './connection.ts';
import { editedFiles, FolderError, short } from './folder.ts';
import type { Folders } from './folder.ts';
import { runsCode } from './guard.ts';
import { antigravityStatus } from './antigravity.ts';
import { codexStatus } from './codex.ts';
import { InstallerError } from './installer.ts';
import { JiraError, TICKET_KEY } from './jira.ts';
import type { TicketSource } from './jira.ts';
import { isLlm } from './llms.ts';
import type { Llms } from './llms.ts';
import { ActionError, lastSession } from './pipeline.ts';
import type { Pipeline } from './pipeline.ts';
import { describeGuides, GuideError, saveGuide } from './rules.ts';
import type { Sessions } from './sessions.ts';
import { isStep } from './setup.ts';
import type { Setup } from './setup.ts';
import type { Store } from './store.ts';
import type { RepoConfig, Run, TicketMaterial } from './types.ts';

const PUBLIC = realpathSync(fileURLToPath(new URL('../public', import.meta.url)));
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
};
const ROLES = ['analyze', 'plan', 'implement', 'verify', 'review', 'commit', 'rest'];
const MAX_BODY = 6 * 1024 * 1024;
const MAX_TEXT = 100_000;
const MAX_TURNS = 500;
/** 가장 많이 나온 티켓에 견주어 이보다 적게 나온 티켓은 연관된 것으로 보지 않는다. */
const PASSING = 0.1;

export interface ServerOptions {
  store: Store;
  pipeline: Pipeline;
  tickets: TicketSource;
  repos: RepoConfig[];
  dataDir: string;
  demo: boolean;
  connection: Connection;
  llms: Llms;
  setup: Setup;
  folders: Folders;
  sessions: Sessions;
  /** Claude 앱에서 대화를 연다. 연습 모드에는 없다 */
  openSession?: (sessionId: string, cwd: string) => Promise<void>;
  /** 연습 모드에서 실제 모드를 함께 켜고 주소를 돌려준다 */
  openReal?: () => Promise<string>;
  /** 다른 Mac에 설치할 dmg를 다운로드 폴더에 만든다 */
  makeInstaller: () => Promise<{ file: string; size: number }>;
  /** Finder에서 파일을 보여준다 */
  reveal: (file: string) => void;
}

class HttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const shellQuote = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`;
const resumeCommand = (session: string, cwd: string) => `cd ${shellQuote(cwd)} && claude --resume ${session}`;

/** 화면에 필요한 값만 더한다. push는 앱이 하지 않고 명령만 보여준다. */
export function viewRun(run: Run, repos: RepoConfig[]) {
  const session = lastSession(run);
  return {
    ...run,
    active: undefined,
    helpers: undefined,
    failureLog: undefined,
    snapshots: undefined,
    left: undefined,
    sessions: undefined,
    handoff: undefined,
    handedOff: Boolean(run.handoff),
    folderShort: run.folder && short(run.folder),
    tickets: [...new Set([run.ticket.key, ...(run.tickets ?? [])])].filter(Boolean),
    files: run.folder ? editedFiles(run) : undefined,
    continueCommand: session ? resumeCommand(session, run.folder ?? run.workspace) : '',
    plan: run.plan && { ...run.plan, changes: run.plan.changes.map((change) => ({ ...change, runsCode: runsCode(change.to || change.path) })) },
    repos: run.repos.map((state) => {
      const config = repos.find((repo) => repo.id === state.id);
      return {
        ...state,
        checkout: config?.path ?? '',
        commitMode: config?.commitMode ?? 'auto',
        noVerifyReason: config?.noVerifyReason ?? '',
        pushCommand:
          config && state.commits.length && state.branch
            ? `git -C ${shellQuote(config.path)} push -u origin ${shellQuote(`${state.branch}:refs/heads/${state.branch}`)}`
            : '',
      };
    }),
  };
}

export function createApp(options: ServerOptions): Server {
  const { store, pipeline, repos } = options;
  const characterDir = join(options.dataDir, 'characters');
  mkdirSync(characterDir, { recursive: true, mode: 0o700 });
  const ticketDir = join(options.dataDir, 'tickets');
  mkdirSync(ticketDir, { recursive: true, mode: 0o700 });
  const seenTickets = new Map<string, TicketMaterial>();

  /** 티켓 내용. 그 사이 바뀌지 않았으면 그림까지 다시 받지 않는다. */
  async function ticketOf(key: string): Promise<TicketMaterial> {
    const seen = seenTickets.get(key);
    if (seen && seen.updated === (await options.tickets.updated(key))) return seen;
    const dir = join(ticketDir, key);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const ticket = await options.tickets.load(key, dir);
    seenTickets.set(key, ticket);
    return ticket;
  }

  let projects: Promise<Set<string>> | undefined;

  /** Jira에 실제로 있는 프로젝트의 번호만 남긴다. UTF-8이나 SHA-256도 티켓 번호처럼 생겼다. */
  async function realTickets(keys: string[]): Promise<string[]> {
    projects ??= options.tickets.projects().then((names) => new Set(names));
    try {
      const known = await projects;
      return keys.filter((key) => known.has(key.slice(0, key.lastIndexOf('-'))));
    } catch {
      // 연결이 안 됐으면 다음에 다시 묻는다.
      projects = undefined;
      return [];
    }
  }

  /** 대화와 연관된 티켓. 많이 나온 순서이고, 지나가며 한두 번 나온 것은 뺀다. */
  async function relatedTickets(counts: Record<string, number>): Promise<string[]> {
    const keys = (await realTickets(Object.keys(counts))).sort((a, b) => counts[b] - counts[a]);
    return keys.filter((key) => counts[key] >= counts[keys[0]] * PASSING);
  }

  const mentioned = (text: string) => realTickets([...new Set(text.match(/\b[A-Z][A-Z0-9]+-\d+/g) ?? [])]);

  /** 이 앱이 만든 대화. 작업으로 보여주므로 지난 대화 목록에서 뺀다. */
  const ownSessions = () => new Set(store.all().flatMap((run) => [...Object.values(run.sessions ?? {}), ...(run.oldSessions ?? [])]));
  /** 지난 대화를 앱에서 이어 쓰고 있는 작업. 화면에서는 둘을 대화 하나로 보여준다. */
  const continuing = (session: string) => store.all().find((run) => run.from === session && run.status !== 'discarded');

  const characters = () =>
    Object.fromEntries(
      ROLES.flatMap((role) => {
        for (const mode of ['single', 'sheet']) {
          const file = join(characterDir, `${role}.${mode}.png`);
          if (existsSync(file)) return [[role, { mode, src: `/characters/${role}.${mode}.png?v=${Math.round(statSync(file).mtimeMs)}` }]];
        }
        return [];
      }),
    );

  const server = createServer((request, response) => {
    handle(request, response).catch((error) => {
      const known = error instanceof HttpError || error instanceof ActionError || error instanceof JiraError || error instanceof GuideError || error instanceof FolderError || error instanceof InstallerError || error instanceof ConnectionError;
      const status = error instanceof HttpError ? error.status : known ? 409 : 500;
      if (!known) console.error(error);
      if (!response.headersSent) json(response, { error: (error as Error).message }, status);
      else response.end();
    });
  });

  async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader(
      'Content-Security-Policy',
      "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' blob: data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    );
    const address = server.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    const hosts = [`127.0.0.1:${port}`, `localhost:${port}`];
    // 다른 사이트가 도메인을 127.0.0.1로 돌려 접근하는 공격(DNS rebinding)을 막는다.
    if (!hosts.includes(request.headers.host ?? '')) throw new HttpError(403, '허용하지 않은 주소입니다.');
    const url = new URL(request.url ?? '/', `http://${hosts[0]}`);
    const parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);

    if (request.method === 'GET') {
      if (parts[0] === 'api') return read(parts.slice(1), request, response);
      return serveFile(parts, response);
    }
    if (request.method !== 'POST') throw new HttpError(405, '지원하지 않는 요청입니다.');
    const origin = request.headers.origin ?? '';
    if (
      !hosts.some((host) => origin === `http://${host}`) ||
      request.headers['x-autopilot'] !== '1' ||
      request.headers['content-type'] !== 'application/json'
    ) {
      throw new HttpError(403, '이 화면에서 보낸 요청이 아닙니다.');
    }
    await write(parts.slice(1), await body(request), response);
    if (parts[1] === 'agents') store.emit('settings');
    return;
  }

  function runOf(id: string): Run {
    const run = store.get(id);
    if (!run) throw new HttpError(404, '작업을 찾을 수 없습니다.');
    return run;
  }

  async function read(parts: string[], request: IncomingMessage, response: ServerResponse): Promise<void> {
    const [resource, id, detail, name] = parts;
    if (resource === 'state') {
      return json(response, {
        demo: options.demo,
        jiraReady: await options.connection.ready(),
        flow: pipeline.flow,
        compare: true,
        lineup: pipeline.lineup,
        limit: pipeline.limit,
        characters: characters(),
        folders: options.folders.describe(),
        repos: repos.map(({ id: repo, description }) => ({ id: repo, description })),
        runs: store.all().map((run) => viewRun(run, repos)),
      });
    }
    if (resource === 'tickets' && id) {
      if (!TICKET_KEY.test(id)) throw new HttpError(400, '티켓 번호 형식이 올바르지 않습니다.');
      return json(response, await ticketOf(id));
    }
    if (resource === 'sessions' && id) return json(response, await options.sessions.turns(id, Math.min(Number(detail) || 20, MAX_TURNS)));
    if (resource === 'sessions') {
      const found = await options.sessions.list();
      const own = ownSessions();
      return json(response, await Promise.all(found.filter((session) => !own.has(session.id)).map(async ({ id: session, title, cwd, last, keys }) => ({
        id: session, title, last,
        folder: cwd && short(cwd),
        command: cwd && existsSync(cwd) ? resumeCommand(session, cwd) : '',
        tickets: await relatedTickets(keys),
        run: continuing(session)?.id,
      }))));
    }
    if (resource === 'tickets') return json(response, await options.tickets.list());
    if (resource === 'connections') return json(response, await options.connection.describe());
    if (resource === 'setup') return json(response, await options.setup.describe());
    if (resource === 'llms' && isLlm(id)) return json(response, await options.llms.describe(id));
    if (resource === 'agents') {
      return json(response, {
        ...describeGuides(repos),
        ...options.connection.choices(),
        checks: repos.map(({ id: repo, verify, noVerifyReason, commitStyle, commitMode }) => ({ id: repo, verify, noVerifyReason, commitStyle, commitMode })),
      });
    }
    if (resource === 'reviewers') {
      const [codex, gemini, antigravity] = await Promise.all([codexStatus(), options.llms.gemini(), antigravityStatus()]);
      return json(response, { codex, gemini, antigravity });
    }
    if (resource === 'events') return stream(request, response);
    if (resource === 'runs' && id) {
      const run = runOf(id);
      if (detail === 'activities') return json(response, store.activities(run.id));
      if (detail === 'diff') return json(response, { diff: run.status === 'discarded' ? '' : await pipeline.diff(run) });
      if (detail === 'outputs' && run.outputs.includes(name)) {
        return json(response, { text: readFileSync(join(store.runDir(run.id), 'outputs', name), 'utf8') });
      }
    }
    throw new HttpError(404, '찾을 수 없습니다.');
  }

  async function say(run: Run, said: string, answers: Record<string, string>, compare?: unknown): Promise<void> {
    const original = run.from ? (await options.sessions.list()).find((session) => session.id === run.from) : undefined;
    const command = run.folder ? await commandIn(said, run.folder, compare) : undefined;
    await pipeline.say(run.id, { text: said, answers, tickets: await mentioned(said), fromLast: original?.last, command, compare });
  }

  /** 명령어를 적었으면 찾아 준다. 쓸 수 없는 명령어를 보통 글로 넘기지 않고 알린다. */
  async function commandIn(said: string, folder: string, compare?: unknown) {
    const name = commandName(said);
    if (!name) return undefined;
    if (compare !== undefined) throw new ActionError('명령어는 여러 AI에게 물을 수 없습니다. 물어볼 내용을 글로 적어주세요.');
    const found = findCommand(name, await pipeline.commands(folder));
    if ('problem' in found) throw new ActionError(found.problem);
    return found;
  }

  async function write(parts: string[], input: any, response: ServerResponse): Promise<void> {
    const [resource, id, action] = parts;
    const text = (value: unknown) => {
      if (typeof value !== 'string') return '';
      if (value.length > MAX_TEXT) throw new HttpError(400, `글이 너무 깁니다. ${MAX_TEXT.toLocaleString('ko-KR')}자 안으로 줄여주세요.`);
      return value;
    };
    const answers = Object.fromEntries(Object.entries(input.answers ?? {}).map(([key, value]) => [key, text(value)]));
    if (resource === 'runs' && !id && input.from) {
      const request = text(input.request);
      const already = continuing(input.from);
      if (already) {
        await say(already, request, {}, input.compare);
        return json(response, { id: already.id });
      }
      const from = (await options.sessions.list()).find((session) => session.id === input.from);
      if (!from) throw new HttpError(404, '대화를 찾을 수 없습니다.');
      const tickets = [...new Set([...(await mentioned(request)), ...(await relatedTickets(from.keys))])];
      const at = options.folders.check(from.cwd);
      return json(response, { id: (await pipeline.startRequest(request, at, tickets, from, await commandIn(request, at, input.compare), input.compare)).id });
    }
    if (resource === 'runs' && !id) {
      const folder = input.folder ? options.folders.check(text(input.folder)) : undefined;
      if (!input.request) return json(response, { id: (await pipeline.start(text(input.ticket), folder)).id });
      if (!folder) throw new HttpError(400, '작업할 폴더를 먼저 골라주세요.');
      const request = text(input.request);
      return json(response, { id: (await pipeline.startRequest(request, folder, await mentioned(request), undefined, await commandIn(request, folder, input.compare), input.compare)).id });
    }
    if (resource === 'commands') {
      const from = input.from ? (await options.sessions.list()).find((session) => session.id === input.from)?.cwd : undefined;
      const folder = input.run ? runOf(text(input.run)).folder : options.folders.check(from ?? text(input.folder));
      return json(response, folder ? await pipeline.commands(folder) : []);
    }
    if (resource === 'folders' && id === 'list') return json(response, options.folders.list(text(input.path)));
    if (resource === 'folders' && id === 'choose') return json(response, options.folders.choose(text(input.path)));
    if (resource === 'runs') {
      runOf(id);
      const actions: Record<string, () => Promise<void>> = {
        approve: () => pipeline.approve(id, { planVersion: Number(input.planVersion), answers, ignoreTicketChange: input.ignoreTicketChange === true, team: input.team && { review: input.team.review === true, agents: Array.isArray(input.team.agents) ? input.team.agents.map(text) : [] } }),
        replan: () =>
          pipeline.replan(id, { feedback: text(input.feedback), repos: Array.isArray(input.repos) ? input.repos.map(text) : [], answers }),
        advise: () => pipeline.advise(id, { models: input.models, answers }),
        'skip-advice': () => pipeline.skipAdvice(id),
        say: () => say(runOf(id), text(input.text), answers, input.compare),
        pick: async () => pipeline.pick(id, text(input.model)),
        merge: async () => pipeline.merge(id, text(input.text)),
        revise: () => pipeline.revise(id, text(input.feedback)),
        answer: async () => pipeline.answer(id, { ask: text(input.ask), allow: input.allow === true, always: input.always === true }),
        accept: () => pipeline.accept(id),
        revert: () => pipeline.revert(id),
        resume: () => pipeline.resume(id),
        cancel: () => pipeline.cancel(id),
        handoff: () => pipeline.handOff(id),
        takeover: () => pipeline.takeOver(id),
        recheck: () => pipeline.recheck(id),
        undo: () => pipeline.undo(id),
        commit: () => pipeline.commitManually(id, text(input.repo)),
        open: () => pipeline.open(id, text(input.repo)),
        cleanup: () => pipeline.cleanup(id),
        discard: () => pipeline.discard(id),
      };
      if (!Object.hasOwn(actions, action ?? '')) throw new HttpError(404, '찾을 수 없습니다.');
      await actions[action]();
      return json(response, { ok: true });
    }
    if (resource === 'sessions' && action === 'open') {
      const session = options.sessions.get(id);
      if (!session) throw new HttpError(404, '대화를 찾을 수 없습니다.');
      if (!options.openSession) throw new ActionError('연습 모드의 대화는 진짜가 아니라 열 수 없습니다.');
      if (!existsSync(session.cwd)) throw new ActionError('그때 작업한 폴더가 없어 대화를 열 수 없습니다.');
      try {
        await options.openSession(id, session.cwd);
      } catch (error) {
        throw new ActionError(`Claude 앱을 열지 못했습니다. "터미널 명령 복사"로 열어주세요. (${(error as Error).message})`);
      }
      return json(response, { ok: true });
    }
    if (resource === 'setup' && isStep(id)) {
      options.setup.start(id, input.again === true);
      return json(response, { ok: true });
    }
    if (resource === 'llms' && isLlm(id)) {
      if (id === 'gemini' && input.key !== undefined) return json(response, await options.llms.saveGeminiKey(text(input.key)));
      await options.llms.openLogin(id);
      return json(response, { ok: true });
    }
    if (resource === 'installer') {
      const { file, size } = await options.makeInstaller();
      options.reveal(file);
      return json(response, { file: short(file), size });
    }
    if (resource === 'flow') return json(response, { flow: pipeline.chooseFlow(input.flow) });
    if (resource === 'agents' && id === 'advisors') return json(response, options.connection.chooseAdvisors(input.models, input.auto === true));
    if (resource === 'agents' && id === 'together') return json(response, options.connection.chooseTogether(text(input.stage), input.models));
    if (resource === 'agents' && id === 'crew') {
      if (input.remove === true) return json(response, options.connection.removeAgent(text(input.id)));
      const { name, job, model, effort, guide, before } = input;
      return json(response, options.connection.saveAgent({ id: text(input.id), name: text(name), job: text(job), model: text(model), effort: text(effort), on: input.on !== false, guide: text(guide), before: text(before) }));
    }
    if (resource === 'agents' && id) return json(response, options.connection.choose(id, text(input.model), text(input.effort)));
    if (resource === 'guides' && id) {
      saveGuide(id, text(input.text), text(input.before));
      return json(response, describeGuides(repos));
    }
    if (resource === 'connections' && id === 'jira') {
      const { email, site, token, runtimeEnv } = input;
      return json(response, await options.connection.connect({ email: text(email), site: text(site), token: text(token), runtimeEnv: text(runtimeEnv) }));
    }
    if (resource === 'connections' && id === 'real' && options.openReal) return json(response, { url: await options.openReal() });
    if (resource === 'characters' && ROLES.includes(id)) {
      if (action === 'reset') removeCharacter(id);
      else {
        const image = Buffer.from(typeof input.png === 'string' ? input.png : '', 'base64');
        const isPng = image.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
        if (!isPng) throw new HttpError(400, 'PNG 이미지만 쓸 수 있습니다.');
        removeCharacter(id);
        writeFileSync(join(characterDir, `${id}.${input.mode === 'sheet' ? 'sheet' : 'single'}.png`), image, { mode: 0o600 });
      }
      return json(response, characters());
    }
    throw new HttpError(404, '찾을 수 없습니다.');
  }

  function removeCharacter(role: string): void {
    for (const mode of ['single', 'sheet']) rmSync(join(characterDir, `${role}.${mode}.png`), { force: true });
  }

  function stream(request: IncomingMessage, response: ServerResponse): void {
    response.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' });
    const send = (type: string, data: unknown) => response.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
    // 설정을 바꾸거나, 한도에 걸려 다른 LLM으로 바꿔 이어갈 때 화면의 무대도 바꾼다.
    let lineup = JSON.stringify(pipeline.lineup);
    const onSettings = () => {
      const next = JSON.stringify(pipeline.lineup);
      if (next !== lineup) send('lineup', pipeline.lineup);
      lineup = next;
    };
    const onRun = (run: Run) => {
      onSettings();
      send('run', viewRun(run, repos));
    };
    const onActivity = (activity: unknown) => send('activity', activity);
    const onLimit = (limit: unknown) => send('limit', limit);
    store.on('run', onRun);
    store.on('settings', onSettings);
    store.on('activity', onActivity);
    store.on('limit', onLimit);
    const beat = setInterval(() => response.write(': 연결 유지\n\n'), 20_000);
    response.write(': 연결됨\n\n');
    request.on('close', () => {
      clearInterval(beat);
      store.off('run', onRun);
      store.off('settings', onSettings);
      store.off('activity', onActivity);
      store.off('limit', onLimit);
    });
  }

  function serveFile(parts: string[], response: ServerResponse): void {
    const own = { characters: characterDir, 'ticket-images': ticketDir }[parts[0]];
    const root = own ? realpathSync(own) : PUBLIC;
    const relative = own ? parts.slice(1) : parts.length ? parts : ['index.html'];
    const file = join(root, ...relative);
    const type = TYPES[extname(file)];
    if (!type || !existsSync(file) || !realpathSync(file).startsWith(root + sep)) throw new HttpError(404, '찾을 수 없습니다.');
    response.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache' });
    createReadStream(file).pipe(response);
  }

  return server;
}

function json(response: ServerResponse, data: unknown, status = 200): void {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(data));
}

async function body(request: IncomingMessage): Promise<any> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_BODY) throw new HttpError(413, '보낸 내용이 너무 큽니다.');
    chunks.push(chunk);
  }
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
    if (value && typeof value === 'object') return value;
  } catch {
    // 아래에서 같은 오류로 알린다.
  }
  throw new HttpError(400, '요청 형식이 올바르지 않습니다.');
}
