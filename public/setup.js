import { api, h, toast } from './dom.js';

const STEPS = {
  tools: {
    title: 'Apple 명령줄 도구',
    why: '고친 내용을 비교하고 되돌리는 데 씁니다. Apple이 만든 무료 도구입니다.',
    button: '설치 창 열기',
    busy: '열린 창에서 설치를 누르고 끝날 때까지 기다려 주세요. 다 되면 다음으로 넘어갑니다.',
  },
  claude: {
    title: 'Claude Code 설치',
    why: '데스크 크루가 일을 맡기는 프로그램입니다. Anthropic의 공식 설치 프로그램을 받아 설치합니다.',
    button: '설치하기',
    busy: '설치하는 중입니다. 인터넷 속도에 따라 몇 분 걸릴 수 있습니다.',
  },
  login: {
    title: 'Claude 로그인',
    why: '내 Claude 계정으로 일합니다. Claude Code를 쓸 수 있는 요금제가 필요합니다. 비밀번호는 데스크 크루가 볼 수 없습니다.',
    button: '로그인하기',
    busy: '열린 브라우저에서 로그인하고 허용을 눌러주세요. 끝나면 여기로 돌아오세요.',
  },
};
const POLL_MS = 2000;

const ready = (data) => data.tools && data.claude && data.login;

/** 준비가 덜 됐을 때만 안내를 띄운다. 확인하지 못했거나 다른 창을 보고 있으면 방해하지 않는다. */
export async function offerSetup(actions) {
  const data = await api('setup').catch(() => undefined);
  if (data && !data.unknown && !ready(data) && !document.getElementById('dialog').open) openSetup(actions, { first: data });
}

/** 준비 안내 창. 상태를 계속 확인해 끝난 단계를 스스로 넘긴다. again이면 이미 로그인했어도 다시 로그인하게 한다. */
export function openSetup({ demo, pickFolder, connectJira }, { first, again = false } = {}) {
  const dialog = document.getElementById('dialog');
  const body = h('div', { class: 'setup-steps' });
  // 도구가 이미 있으면 그 단계는 보여주지 않는다. 안내하는 동안 설치했으면 끝난 단계로 남긴다.
  let steps;
  let started = '';
  let sending = false;
  let last;
  let drawn = '';
  let timer;
  const isOpen = () => dialog.open && dialog.contains(body);
  const button = (label, onclick, look = '') => h('button', { type: 'button', class: look, disabled: sending, onclick }, label);
  const leave = (label) => h('button', { type: 'button', class: 'quiet', onclick: () => dialog.close() }, label);

  async function start(step, restart = false) {
    // 답이 오기 전에 한 번 더 누르면 먼저 연 로그인 창이 못 쓰게 된다.
    if (sending) return;
    sending = true;
    draw();
    try {
      await api(`setup/${step}`, { again: restart });
      started = step;
    } catch (error) {
      toast(error.message);
    }
    sending = false;
    await refresh();
  }

  function card(step, now, data) {
    const current = step === now;
    const problem = data.problem?.step === step ? data.problem.message : '';
    const waiting = current && (data.running === step || (step === 'tools' && started === 'tools' && !problem));
    const label = !current ? (data[step] ? '끝남' : '다음') : waiting ? '진행 중' : '할 차례';
    return h('li', { class: 'link-card', 'aria-current': current ? 'step' : undefined },
      h('div', { class: 'row' }, h('h3', {}, STEPS[step].title), h('span', { class: 'status', 'data-status': current ? 'paused' : data[step] ? 'done' : undefined }, label)),
      current && h('p', { class: 'muted' }, STEPS[step].why),
      waiting && h('p', { role: 'status' }, STEPS[step].busy),
      current && !waiting && problem && h('p', { class: 'problem', role: 'alert' }, problem),
      current && !waiting && h('div', { class: 'actions' }, button(STEPS[step].button, () => start(step), 'primary')),
      waiting && step !== 'claude' && h('div', { class: 'actions' }, button('창 다시 열기', () => start(step, true), 'quiet')));
  }

  function draw() {
    if (!last) return;
    const data = again ? { ...last, login: false } : last;
    steps ??= Object.keys(STEPS).filter((step) => step !== 'tools' || !data.tools);
    const look = JSON.stringify([data, started, sending]);
    if (look === drawn) return;
    drawn = look;
    if (data.unknown && !data.running) {
      const problem = data.problem?.message;
      body.replaceChildren(
        h('p', { class: 'problem', role: 'alert' }, problem || `${data.unknown} 잠시 뒤에도 같으면 Claude Code를 다시 설치해 주세요.`),
        h('div', { class: 'actions' }, button('다시 설치하기', () => start('claude')), leave('닫기')));
      return;
    }
    const now = steps.find((step) => !data[step]);
    const done = demo() ? '준비가 끝났습니다. 실제 모드로 열면 내 Claude로 일합니다.' : '준비가 끝났습니다. 일할 폴더를 고르고 할 일을 적으면 시작합니다.';
    body.replaceChildren(...[
      h('ol', { class: 'setup-list' }, steps.map((step) => card(step, now, data))),
      !now && h('p', { class: 'success', role: 'status' }, done),
      h('div', { class: 'actions' },
        !now && !demo() && h('button', { type: 'button', class: 'primary', onclick: () => { dialog.close(); pickFolder(); } }, '폴더 고르기'),
        !now && h('button', { type: 'button', onclick: () => { dialog.close(); connectJira(); } }, 'Jira도 연결하기'),
        leave(now ? '나중에' : '닫기')),
    ].filter(Boolean));
  }

  async function refresh() {
    clearTimeout(timer);
    let failed;
    // 누르기 전에 보낸 확인의 답으로 끝났다고 판단하지 않는다.
    const before = started;
    const data = await api('setup').catch((error) => { failed = error; });
    if (!isOpen()) return;
    clearTimeout(timer);
    if (data) {
      // 다시 로그인은 여기서 시작한 로그인이 문제없이 끝났을 때 끝난 것으로 본다.
      if (again && before === 'login' && !data.running && !data.problem) again = false;
      last = data;
      draw();
    } else if (!last) {
      body.replaceChildren(h('p', { class: 'problem', role: 'alert' }, `무엇이 필요한지 확인하지 못했습니다. 앱을 다시 켜 주세요. (${failed.message})`), h('div', { class: 'actions' }, leave('닫기')));
    }
    if (data && ready(data) && !again) return;
    // 보이지 않는 동안에는 확인을 쉬고, 다시 보이면 이어서 한다.
    if (document.hidden) document.addEventListener('visibilitychange', refresh, { once: true });
    else timer = setTimeout(refresh, POLL_MS);
  }

  dialog.className = 'setup';
  body.append(h('p', { class: 'muted' }, '무엇이 필요한지 확인하는 중입니다.'), h('div', { class: 'actions' }, leave('닫기')));
  dialog.replaceChildren(
    h('h2', {}, again ? '다시 로그인하기' : '처음 준비하기'),
    h('p', {}, again ? '로그인이 풀렸거나 다른 계정을 쓰려면 다시 로그인하세요.' : '처음 한 번만 하면 됩니다. 버튼을 차례로 눌러주세요.'),
    body,
  );
  last = first;
  draw();
  if (!dialog.open) dialog.showModal();
  refresh();
}
