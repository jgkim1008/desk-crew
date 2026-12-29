import { api, ask, h, toast } from './dom.js';
import { mountDiorama, setCharacters, showLineup, showRun } from './diorama.js';
import { openAgents } from './agents.js';
import { openCharacters } from './characters.js';
import { openThemes, savedTheme, themeName } from './themes.js';
import { openConnections } from './connections.js';
import { openInstaller } from './installer.js';
import { openLlms } from './llms.js';
import { offerSetup } from './setup.js';
import { answersOf, copy, forgetDetail, hintsFor, renderDetail } from './detail.js';
import { mountCommands } from './commands.js';
import { nameOf, openCompare } from './compare.js';
import { examples, fill } from './examples.js';
import { openFolders } from './folders.js';
import { clearPast, day, drawPast, loadMore, loadPast } from './talk.js';
import { drawCards } from './ticket.js';

const $ = (id) => document.getElementById(id);
const STATUS = {
  queued: '순서 대기', running: '실행 중', awaiting_approval: '승인 대기', needs_attention: '확인 필요', paused: '일시정지',
  interrupted: '중단됨', failed: '실패', done: '완료', discarded: '폐기됨',
};
/** 목록에 한 번에 보여줄 대화 수와 옆에 보여줄 티켓 수 */
const PAGE = 40;
const CARDS = 3;
const FOLD = 'desk-crew-fold';
/** 이 브라우저에서 마지막에 보던 대화의 주소 */
const LAST = 'desk-crew-last';
/**
 * kind는 가운데에 보여주는 것이다. new는 새 대화, ticket은 티켓으로 시작하는 새 대화,
 * session은 Claude Code에서 나눈 지난 대화, run은 이 앱에서 한 대화나 작업이다.
 */
const state = {
  kind: '', id: '', tab: 'talks', shown: PAGE, activities: [],
  runs: new Map(), sessions: undefined, sessionError: '', tickets: [], ticketError: '',
  folders: { recent: [] }, repos: [], characters: {}, limit: undefined, demo: false, jiraReady: false,
  /** 다음 질문을 함께 물을 AI. 다른 회사로 내용이 나가므로 질문마다 새로 고른다 */
  compare: [], canCompare: false,
};
/** 보내지 않고 쓰던 글. 다른 대화를 보고 와도 남아 있다. */
const drafts = new Map();

const selectedRun = () => (state.kind === 'run' ? state.runs.get(state.id) : undefined);
const selectedSession = () => (state.kind === 'session' ? state.sessions?.find((session) => session.id === state.id) : undefined);
/** 화면에 보여줄 상태. 명령어가 허락을 기다리면 승인 대기처럼 눈에 띄게 한다. */
const statusOf = (run) => (run.asking ? ['awaiting_approval', '허락 필요'] : [run.status, STATUS[run.status]]);
const isBusy = (run) => ['queued', 'running'].includes(run?.status);
const address = (kind, id) => (kind === 'run' ? id : kind === 'new' ? 'new' : `${kind}/${id}`);

async function act(path, body, message) {
  try {
    const result = await api(path, body);
    if (message) toast(message);
    return result;
  } catch (error) {
    if (error.message.startsWith('TICKET_CHANGED')) return { ticketChanged: true };
    toast(error.message);
    return undefined;
  }
}

// ── 왼쪽 목록 ─────────────────────────────────────────

/** 지난 대화를 이 앱에서 이어 쓰고 있는 작업. 둘은 대화 하나로 보여준다. */
const continued = (session) => [...state.runs.values()].find((run) => run.from === session?.id && run.status !== 'discarded');

/** 이 앱과 Claude 앱 가운데 나중에 말한 시각 */
function lastAt(run) {
  const original = run.from && state.sessions?.find((session) => session.id === run.from);
  return original && original.last > run.updatedAt ? original.last : run.updatedAt;
}

/** 이 앱에서 한 작업과 Claude Code의 지난 대화를 한 목록으로 합친다. */
function talks() {
  const runs = [...state.runs.values()].filter((run) => run.status !== 'discarded')
    .map((run) => ({ kind: 'run', id: run.id, title: run.ticket.summary || '티켓을 읽는 중', at: lastAt(run), tickets: run.tickets, status: run.status === 'done' ? undefined : statusOf(run) }));
  const sessions = (state.sessions ?? []).filter((session) => !continued(session)).map((session) => ({ kind: 'session', id: session.id, title: session.title, at: session.last, tickets: session.tickets }));
  return [...runs, ...sessions].sort((a, b) => b.at.localeCompare(a.at));
}

function talkItem(item) {
  const { kind, id, title, at, tickets, status } = item;
  const current = kind === state.kind && id === state.id;
  return h('button', { type: 'button', class: 'item', 'aria-current': current ? 'true' : undefined, onclick: () => show(kind, id) },
    h('span', { class: 'item-title' }, title),
    h('span', { class: 'item-top' },
      h('span', { class: 'muted' }, tickets.length ? h('span', { class: 'key' }, tickets[0]) : '', `${tickets.length > 1 ? ` 외 ${tickets.length - 1}개` : ''}${tickets.length ? ' · ' : ''}${new Date(at).toLocaleDateString('ko-KR', { month: 'numeric', day: 'numeric' })}`),
      status && h('span', { class: 'status', 'data-status': status[0] }, status[1])));
}

const ticketRuns = (key) => [...state.runs.values()].filter((run) => run.ticket.key === key && run.status !== 'discarded');
const inProgress = (key) => ticketRuns(key).some((run) => run.status !== 'done');

/** 목록에 없는 지난 티켓도 번호를 적으면 볼 수 있다. 숫자만 적으면 목록의 프로젝트 이름을 붙인다. */
function typedKey(word) {
  if (/^[a-z][a-z0-9]+-\d+$/.test(word)) return word.toUpperCase();
  const project = state.tickets[0]?.key.replace(/\d+$/, '');
  return /^\d+$/.test(word) && project ? project + word : '';
}

function talkRows(word) {
  const found = talks().filter(({ title, tickets }) => `${title} ${tickets.join(' ')}`.toLowerCase().includes(word));
  const rows = found.slice(0, state.shown).map(talkItem);
  if (found.length > state.shown) rows.push(h('button', { type: 'button', class: 'quiet', onclick: () => { state.shown += PAGE; drawList(); } }, `${found.length - state.shown}개 더 보기`));
  if (!state.sessions) rows.push(h('p', { class: 'empty' }, state.sessionError || '지난 대화를 찾는 중입니다. 처음 한 번은 몇 초 걸립니다.'));
  else if (!found.length) rows.push(h('p', { class: 'empty' }, word ? '맞는 대화가 없습니다.' : '아직 나눈 대화가 없습니다.'));
  return rows;
}

function ticketRows(word) {
  if (state.ticketError) return [h('p', { class: 'empty' }, state.ticketError), h('button', { type: 'button', onclick: connectJira }, 'Jira 연결')];
  const found = state.tickets.filter((ticket) => `${ticket.key} ${ticket.summary}`.toLowerCase().includes(word));
  const past = typedKey(word);
  if (!found.length) return past ? [h('button', { type: 'button', onclick: () => show('ticket', past) }, `${past} 보기`)] : [h('p', { class: 'empty' }, word ? '맞는 티켓이 없습니다.' : '처리할 티켓이 없습니다.')];
  return found.map(({ key, summary, type, status }) =>
    h('button', { type: 'button', class: 'item', 'aria-current': state.kind === 'ticket' && state.id === key ? 'true' : undefined, onclick: () => show('ticket', key) },
      h('span', { class: 'item-top' }, h('span', { class: 'key' }, key), h('span', { class: 'muted' }, inProgress(key) ? '진행 중' : `${type} · ${status}`)),
      h('span', { class: 'item-title' }, summary)));
}

function drawList() {
  const word = $('filter').value.trim().toLowerCase();
  for (const tab of ['talks', 'tickets']) $(`tab-${tab}`).setAttribute('aria-pressed', state.tab === tab);
  $('filter').placeholder = state.tab === 'talks' ? '제목이나 티켓 번호로 찾기' : '번호나 제목으로 찾기';
  $('filter').setAttribute('aria-label', $('filter').placeholder);
  $('list').replaceChildren(...(state.tab === 'talks' ? talkRows(word) : ticketRows(word)));
}

function pickTab(tab) {
  state.tab = tab;
  $('filter').value = '';
  drawList();
}

function drawConnection() {
  const ok = state.jiraReady && (state.demo || !state.ticketError);
  $('connections').dataset.ok = ok;
  $('jira-state').textContent = ok ? '연결됨' : '연결 안 됨';
  // 메뉴를 열지 않아도 알 수 있게 버튼에도 표시한다.
  $('menu-open').dataset.ok = ok;
  $('menu-open').title = ok ? '메뉴' : '메뉴 (Jira 연결이 필요합니다)';
  $('menu-open').setAttribute('aria-label', $('menu-open').title);
}

const FLOWS = {
  fixed: '고정형: 모든 일을 정해진 순서대로 거칩니다.',
  flexible: '유동형: 작은 일은 리뷰를 건너뛰고, 만든 에이전트는 필요할 때만 부릅니다.',
};

/** 다시 켜기 전의 앱은 일하는 방식을 모르므로 버튼을 숨긴다. */
function drawFlow(flow) {
  $('flow').hidden = !flow;
  for (const button of $('flow').children) button.setAttribute('aria-pressed', button.value === flow);
}

async function pickFlow({ target }) {
  if (!FLOWS[target.value] || target.getAttribute('aria-pressed') === 'true') return;
  const saved = await act('flow', { flow: target.value }, `${FLOWS[target.value]} 다음에 쓰는 계획부터 적용됩니다.`);
  if (saved) drawFlow(saved.flow);
}

function connectJira() {
  openConnections(state.demo, () => {
    state.jiraReady = true;
    drawConnection();
    loadTickets();
  }, setupActions);
}

/** 준비 안내가 끝난 뒤 이어서 할 수 있는 일 */
const setupActions = { demo: () => state.demo, pickFolder: () => pickFolder(), connectJira: () => connectJira() };

function drawLimits() {
  const names = { fiveHour: '5시간 사용량', sevenDay: '7일 사용량' };
  $('limits').replaceChildren(...Object.entries(names).flatMap(([key, name]) => {
    const window = state.limit?.[key];
    if (!window || window.resetsAt * 1000 < Date.now()) return [];
    const percent = Math.round(window.utilization * 100);
    const reset = new Date(window.resetsAt * 1000).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' });
    return [h('label', { class: 'limit' }, h('span', {}, `Claude ${name} ${percent}%`), h('meter', { min: 0, max: 100, high: 80, value: percent }), h('span', { class: 'muted' }, `${reset} 초기화`))];
  }));
}

function activityRow(activity) {
  const time = new Date(activity.at).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
  return h('li', { 'data-kind': activity.kind }, h('time', {}, time), h('span', {}, activity.text));
}

function drawFeed() {
  const rows = state.activities.filter((activity) => activity.kind !== 'thinking').slice(-300).map(activityRow);
  $('feed').hidden = state.kind !== 'run';
  $('activities').replaceChildren(...(rows.length ? rows : [h('li', { class: 'empty' }, '아직 기록이 없습니다.')]));
  $('activities').scrollTop = $('activities').scrollHeight;
}

// ── 가운데 대화 ───────────────────────────────────────

/** 새로 온 말이 보이게 마지막에 한 말로 옮긴다. 아직 끝나지 않은 일이 있으면 그 일을 먼저 보여준다. */
function showLatest() {
  const run = selectedRun();
  const last = [...$(run && run.status !== 'done' ? 'detail' : 'thread').querySelectorAll('.turn')].at(-1);
  $('thread').scrollTop = last ? last.offsetTop - 12 : 0;
}

function drawHead() {
  const run = selectedRun();
  const title = { new: '새 대화', ticket: state.id, session: selectedSession()?.title ?? '지난 대화', run: run && `${run.ticket.key} ${run.ticket.summary}`.trim() }[state.kind];
  $('title').textContent = title;
  $('title').title = title;
  $('status').hidden = !run;
  if (run) [$('status').dataset.status, $('status').textContent] = statusOf(run);
}

/** Claude Code에서 한 말을 이 앱에서 한 말과 함께 그린다. */
function drawTurns() {
  drawPast($('past'), $('later'), selectedRun()?.talk ?? [], async ({ target }) => {
    target.disabled = true;
    // 보던 곳이 밀려나지 않게 아래에서부터의 거리를 지킨다.
    const box = $('thread');
    const below = box.scrollHeight - box.scrollTop;
    if (!(await loadMore())) return;
    drawTurns();
    box.scrollTop = box.scrollHeight - below;
  });
}

async function readPast(id) {
  if (!(await loadPast(id))) return;
  drawTurns();
  showLatest();
}

function drawRun() {
  const run = selectedRun();
  drawHead();
  drawAsk();
  drawCards($('jira'), run.tickets.slice(0, CARDS), (key) => show('ticket', key));
  const drawn = renderDetail($('detail'), $('about'), run, { act, ask, repos: state.repos, demo: state.demo });
  drawLive(state.activities.at(-1));
  return drawn;
}

function drawLive(activity) {
  const live = document.getElementById('live');
  if (live) live.textContent = activity?.text ?? '';
}

/** 지난 대화를 Claude 앱이나 터미널에서 여는 버튼 */
function sessionAbout({ id, folder, last, command }) {
  return [
    h('p', { class: 'muted' }, [folder, day(last)].filter(Boolean).join(' · ')),
    command && h('div', { class: 'actions' },
      h('button', { type: 'button', onclick: async ({ target }) => {
        target.disabled = true;
        target.textContent = '여는 중… (10초쯤 걸립니다)';
        await act(`sessions/${id}/open`, {}, 'Claude 앱에서 대화를 열었습니다.');
        target.disabled = false;
        target.textContent = 'Claude 앱에서 열기';
      } }, 'Claude 앱에서 열기'),
      h('button', { type: 'button', class: 'quiet', onclick: () => copy(command, '명령을 복사했습니다. 터미널에 붙여넣으세요.') }, '터미널 명령 복사')),
  ].filter(Boolean);
}

/** 티켓을 고르면 그 티켓으로 나눈 대화와 자동 작업 시작 버튼을 보여준다. */
function ticketTalks(key) {
  const found = talks().filter(({ tickets }) => tickets.includes(key));
  const { current } = state.folders;
  return [
    h('div', { class: 'actions' },
      h('button', { type: 'button', class: 'primary', disabled: inProgress(key), onclick: async ({ target }) => {
        target.disabled = true;
        const started = await act('runs', { ticket: key, folder: current?.path });
        if (started) show('run', started.id);
        else target.disabled = false;
      } }, inProgress(key) ? '진행 중' : '이 티켓 맡기기'),
      h('span', { class: 'muted' }, current ? `${current.name} 폴더의 원본에서 계획부터 세웁니다.` : '티켓에 맞는 저장소의 복사본에서 계획부터 세웁니다.')),
    h('h3', {}, '이 티켓으로 나눈 대화'),
    found.length ? h('div', { class: 'items' }, found.map(talkItem)) : h('p', { class: 'muted' }, state.sessions ? '아직 없습니다. 아래에 물어보면 티켓 내용을 함께 읽고 답합니다.' : '지난 대화를 찾는 중입니다.'),
  ];
}

const welcome = () => [
  h('p', { class: 'lead' }, '무엇을 도와드릴까요?'),
  h('p', { class: 'muted' }, '고른 폴더의 파일을 읽고 답합니다. 고칠 일이면 계획을 먼저 보여주고, 승인한 뒤에만 고칩니다. 티켓 번호를 적으면 그 티켓도 함께 읽습니다.'),
];

/** 작업이 아닌 화면(새 대화, 티켓, 지난 대화)을 그린다. */
function drawOther() {
  const session = selectedSession();
  forgetDetail();
  drawHead();
  drawAsk();
  $('detail').replaceChildren(...(state.kind === 'ticket' ? ticketTalks(state.id) : state.kind === 'new' ? welcome() : []));
  $('about').replaceChildren(...(session ? sessionAbout(session) : []));
  drawCards($('jira'), state.kind === 'ticket' ? [state.id] : session?.tickets.slice(0, CARDS) ?? [], (key) => show('ticket', key));
}

async function show(kind, id = '') {
  const own = kind === 'session' && continued({ id });
  if (own) return show('run', own.id);
  if (state.kind) drafts.set(address(state.kind, state.id), $('request').value);
  if (address(kind, id) !== address(state.kind, state.id)) state.compare = [];
  Object.assign(state, { kind, id, activities: [] });
  location.hash = address(kind, id);
  if (kind === 'run' || kind === 'session') localStorage.setItem(LAST, address(kind, id));
  $('request').value = drafts.get(address(kind, id)) ?? '';
  const run = selectedRun();
  showRun(run, undefined);
  drawList();
  drawFeed();
  const from = kind === 'session' ? id : run?.from;
  clearPast(from);
  if (from) {
    drawTurns();
    readPast(from);
  } else {
    $('past').replaceChildren();
    $('later').replaceChildren();
  }
  if (!run) {
    drawOther();
    showLatest();
    return;
  }
  forgetDetail();
  drawRun();
  showLatest();
  const activities = await api(`runs/${id}/activities`).catch(() => []);
  if (selectedRun()?.id !== id) return;
  // 불러오는 사이에 도착한 기록을 잃지 않는다.
  const last = activities.at(-1)?.at ?? '';
  state.activities = [...activities, ...state.activities.filter((activity) => activity.at > last)];
  drawFeed();
  drawLive(state.activities.at(-1));
  showRun(selectedRun(), state.activities.at(-1));
}

// ── 입력칸 ────────────────────────────────────────────

const folderName = (path) => path?.split('/').at(-1) ?? '';

function drawAsk() {
  const run = selectedRun();
  const session = selectedSession();
  const { current } = state.folders;
  const fixed = run?.folderShort ?? session?.folder;
  const closed = (run && !run.folder) || (state.kind === 'session' && !session?.command);
  $('ask').hidden = Boolean(closed);
  $('folder').disabled = Boolean(fixed);
  $('folder').title = fixed ?? current?.short ?? '';
  $('folder').textContent = fixed ? `${folderName(fixed)} 폴더` : current ? `${current.name} 폴더` : '작업할 폴더 고르기';
  $('ask').querySelector('[type=submit]').disabled = isBusy(run) || sending.has(talking());
  // 승인을 기다리는 계획에는 "다른 AI와 같이 고민"을 쓴다.
  $('compare').hidden = !state.canCompare || run?.status === 'awaiting_approval';
  if ($('compare').hidden) state.compare = [];
  $('compare').setAttribute('aria-pressed', state.compare.length > 0);
  $('compare').textContent = state.compare.length ? `AI ${state.compare.length}개에게 묻기 ×` : '여러 AI에게 묻기';
  $('compare').title = state.compare.length ? '누르면 여러 AI에게 묻지 않습니다' : '질문 하나에 여러 AI가 따로 답하고, 그중에서 고릅니다';
  $('request').placeholder = state.compare.length ? `${state.compare.map(nameOf).join(', ')}에게 물어볼 내용을 적으세요` : {
    new: '물어보거나 할 일을 적으세요. "/"를 적으면 명령어가 나옵니다',
    ticket: '이 티켓에 대해 물어보거나 할 일을 적으세요',
  }[state.kind] ?? (isBusy(run) ? '답을 기다리는 동안 다음에 할 말을 적어둘 수 있습니다' : '이어서 물어보거나 할 일을 적으세요. "/"를 적으면 명령어가 나옵니다');
  const hints = hintsFor(run);
  $('hints').hidden = !hints.length;
  $('hints').replaceChildren(...(hints.length ? [examples('예시', hints, fill($('request')))] : []));
}

function pickCompare() {
  if (state.compare.length) {
    state.compare = [];
    return drawAsk();
  }
  const from = talking();
  openCompare(state.demo, (models) => {
    if (talking() !== from) return;
    state.compare = models;
    drawAsk();
    $('request').focus();
  });
}

function pickFolder() {
  openFolders(state.folders, (folders) => {
    state.folders = folders;
    if (selectedRun()) drawAsk();
    else drawOther();
  });
}

/** 답을 받기 전에 다시 보내면 같은 대화가 또 생긴다. 보내는 중인 대화를 적어 둔다. */
const sending = new Set();
/** "새 대화"를 누를 때마다 는다. 앞의 새 대화를 보내는 중이어도 다른 대화로 본다. */
let newTalks = 0;
const talking = () => (state.kind === 'new' ? `new#${newTalks}` : address(state.kind, state.id));

async function send(event) {
  event.preventDefault();
  const { kind, id, folders: { current } } = state;
  const run = selectedRun();
  const said = $('request').value.trim();
  const from = talking();
  if (isBusy(run) || sending.has(from) || $('ask').hidden) return;
  if (!run && kind !== 'session' && !current) return pickFolder();
  if (!said) return toast('할 말을 적어주세요.');
  const compare = state.compare.length ? state.compare : undefined;
  sending.add(from);
  $('request').value = '';
  drawAsk();
  const sent = await (run ? act(`runs/${id}/say`, { text: said, answers: answersOf(run), compare })
    : act('runs', kind === 'session' ? { from: id, request: said, compare } : { folder: current.path, compare, request: kind === 'ticket' && !said.includes(id) && !said.startsWith('/') ? `${id} ${said}` : said }));
  if (sent && !run && !state.runs.has(sent.id)) await loadState().catch(() => {});
  sending.delete(from);
  const here = talking() === from;
  if (sent && here) state.compare = [];
  if (!sent) {
    // 보내지 못한 글은 그 사이 더 쓴 글 앞에 되살린다.
    const at = address(kind, id);
    const open = address(state.kind, state.id) === at;
    const text = [said, open ? $('request').value : drafts.get(at) ?? ''].filter((part) => part.trim()).join('\n');
    if (open) $('request').value = text;
    else drafts.set(at, text);
  }
  drawAsk();
  // 보내는 사이에 다른 대화를 열었으면 그 화면은 그대로 둔다.
  if (!sent || !here) return;
  if (run) {
    if (run.from) readPast(run.from);
    return;
  }
  drafts.set(address('run', sent.id), $('request').value);
  $('request').value = '';
  show('run', sent.id);
  loadSessions();
}

// ── 화면 접기 ─────────────────────────────────────────

function fold(folded) {
  document.querySelector('main').dataset.fold = folded;
  $('fold').textContent = folded ? '대화 펴기' : '대화 접기';
  $('fold').setAttribute('aria-expanded', !folded);
  localStorage.setItem(FOLD, folded);
}

// ── 불러오기 ──────────────────────────────────────────

async function loadSessions() {
  try {
    state.sessions = await api('sessions');
    state.sessionError = '';
  } catch (error) {
    state.sessionError = error.message;
  }
  drawList();
  if (state.kind === 'session' || state.kind === 'ticket') drawOther();
}

async function loadTickets() {
  try {
    state.tickets = await api('tickets');
    state.ticketError = '';
  } catch (error) {
    state.ticketError = error.message;
  }
  drawConnection();
  drawList();
}

async function reload() {
  $('refresh').disabled = true;
  await Promise.all([loadSessions(), loadTickets()]);
  $('refresh').disabled = false;
}

async function loadState() {
  const data = await api('state');
  state.runs = new Map(data.runs.map((run) => [run.id, run]));
  Object.assign(state, { folders: data.folders, repos: data.repos, characters: data.characters, limit: data.limit, demo: data.demo, jiraReady: data.jiraReady, canCompare: data.compare === true });
  $('demo').hidden = !data.demo;
  drawFlow(data.flow);
  setCharacters(state.characters);
  showLineup(data.lineup);
  drawConnection();
  drawList();
  drawLimits();
}

let events;
let stale = false;

/** 브라우저는 한 주소에 연결을 6개까지만 연다. 탭을 여러 개 열어도 멈추지 않게 보이는 탭만 연결한다. */
function connect() {
  events?.close();
  events = undefined;
  if (document.hidden) {
    stale = true;
    return;
  }
  events = new EventSource('/api/events');
  events.addEventListener('open', async () => {
    $('lost').hidden = true;
    if (!stale) return;
    stale = false;
    await loadState();
    loadSessions();
    if (selectedRun()) show('run', state.id);
  });
  events.addEventListener('error', () => {
    $('lost').hidden = false;
    stale = true;
    // 브라우저가 스스로 다시 연결하지 않는 경우가 있다.
    if (events?.readyState === EventSource.CLOSED) setTimeout(connect, 3000);
  });
  events.addEventListener('run', (event) => {
    const run = JSON.parse(event.data);
    const before = state.runs.get(run.id);
    state.runs.set(run.id, run);
    if (before?.status !== run.status || before?.asking?.id !== run.asking?.id || before?.ticket.summary !== run.ticket.summary) {
      drawList();
      if (state.kind === 'ticket') drawOther();
      // 지우면 이어받기 전의 원래 대화가 목록에 다시 나온다.
      if (run.status === 'discarded') loadSessions();
    }
    if (run.id !== state.id) return;
    if (run.status === 'discarded') return show('new');
    showRun(run, state.activities.at(-1));
    drawRun();
    if (run.from && before?.talk?.length !== run.talk.length) drawTurns();
    if (run.folder && before?.status !== run.status) showLatest();
    if (run.asking && before?.asking?.id !== run.asking.id) document.getElementById('asking').scrollIntoView({ block: 'nearest' });
  });
  events.addEventListener('activity', (event) => {
    const activity = JSON.parse(event.data);
    if (activity.runId !== state.id) return;
    state.activities.push(activity);
    showRun(selectedRun(), activity);
    drawLive(activity);
    if (activity.kind === 'thinking') return;
    const list = $('activities');
    const atBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 40;
    list.querySelector('.empty')?.remove();
    list.append(activityRow(activity));
    if (atBottom) list.scrollTop = list.scrollHeight;
  });
  events.addEventListener('lineup', (event) => showLineup(JSON.parse(event.data)));
  events.addEventListener('limit', (event) => {
    state.limit = JSON.parse(event.data);
    drawLimits();
  });
}

const nameTheme = (id) => { $('theme-name').textContent = themeName(id); };
mountDiorama($('stage'), savedTheme(), (id) => openAgents(id, state.demo));
nameTheme(savedTheme());
$('menu').addEventListener('beforetoggle', () => {
  const { bottom, right } = $('menu-open').getBoundingClientRect();
  $('menu').style.top = `${bottom + 6}px`;
  $('menu').style.right = `${document.documentElement.clientWidth - right}px`;
});
// 고른 창이 열리기 전에 닫아야, 그 창을 닫았을 때 메뉴 버튼으로 돌아온다. 일하는 방식은 창이 없으므로 닫지 않는다.
$('menu').addEventListener('click', ({ target }) => { if (target.closest('#menu > button')) $('menu').hidePopover(); }, true);
$('theme').addEventListener('click', () => openThemes(nameTheme));
$('flow').addEventListener('click', pickFlow);
$('agents').addEventListener('click', () => openAgents('analyze', state.demo));
$('connections').addEventListener('click', connectJira);
$('installer').addEventListener('click', openInstaller);
$('llms').addEventListener('click', openLlms);
$('new').addEventListener('click', () => {
  newTalks += 1;
  show('new');
  $('request').focus();
});
$('tab-talks').addEventListener('click', () => pickTab('talks'));
$('tab-tickets').addEventListener('click', () => pickTab('tickets'));
$('fold').addEventListener('click', () => fold(document.querySelector('main').dataset.fold !== 'true'));
$('folder').addEventListener('click', pickFolder);
$('compare').addEventListener('click', pickCompare);
$('ask').addEventListener('submit', send);
const commandKey = mountCommands($('request'), $('commands'), {
  where: () => {
    const run = selectedRun();
    if (run) return run.folder && { run: run.id };
    if (state.kind === 'session') return { from: state.id };
    return state.folders.current && { folder: state.folders.current.path };
  },
  screen: { model: () => openAgents('plan', state.demo), effort: () => openAgents('plan', state.demo), clear: () => $('new').click() },
});
$('request').addEventListener('keydown', (event) => {
  if (commandKey(event)) return;
  // 한글을 조합하는 중의 Enter는 글자를 확정하는 키다.
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) send(event);
});
$('refresh').addEventListener('click', reload);
$('filter').addEventListener('input', drawList);
$('characters').addEventListener('click', () => openCharacters(state.characters, (next) => {
  state.characters = next;
  setCharacters(next);
}));
fold(localStorage.getItem(FOLD) === 'true');
await loadState();
connect();
document.addEventListener('visibilitychange', connect);
const loaded = reload();
// 연습 모드는 가짜 Claude를 쓰므로 준비할 것이 없다.
if (!state.demo) offerSetup(setupActions);

/** 주소에 적힌 것을 연다. 뒤로 가기를 눌러도 화면이 따라간다. */
function openAddress(wanted = location.hash.slice(1)) {
  const [, kind, id] = wanted.match(/^(ticket|session)\/([\w-]+)$/) ?? (state.runs.has(wanted) ? ['', 'run', wanted] : wanted === 'new' ? ['', 'new', ''] : []);
  if (kind && (kind !== state.kind || id !== state.id)) show(kind, id);
  return Boolean(kind);
}
window.addEventListener('hashchange', () => openAddress());
// 주소만으로 열면 마지막에 보던 대화를 연다.
const last = localStorage.getItem(LAST) ?? '';
if (openAddress()) {
  // 주소에 적힌 것을 열었다.
} else if (state.runs.get(last)?.status !== 'discarded' && openAddress(last)) {
  loaded.then(() => {
    // 그사이 지워진 대화면 새 대화로 간다.
    if (state.kind === 'session' && address(state.kind, state.id) === last && state.sessions && !selectedSession()) show('new');
  });
} else {
  const first = [...state.runs.values()].find((run) => ['running', 'awaiting_approval', 'needs_attention'].includes(run.status));
  show(first ? 'run' : 'new', first?.id);
}
