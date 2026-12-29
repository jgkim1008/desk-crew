import { api, h, toast } from './dom.js';
import { OTHERS } from './models.js';

/** Claude, Codex, Antigravity, Gemini를 연결하는 창. 로그인은 맥의 터미널에서 하고, 여기서는 끝났는지 확인해 보여준다. */

const KEY_PAGE = 'https://aistudio.google.com/apikey';
const POLL_MS = 3000;
const LLMS = {
  claude: { name: 'Claude', company: 'Anthropic', about: '모든 단계를 기본으로 맡는 AI입니다. Claude Code를 쓸 수 있는 요금제가 필요합니다.' },
  codex: { name: 'Codex', company: 'OpenAI', about: 'ChatGPT 계정으로 로그인합니다. 연결하면 에이전트마다 골라 쓸 수 있습니다.' },
  antigravity: { name: 'Antigravity', company: 'Google', about: 'Google 계정으로 로그인합니다. API 키 없이 Gemini 모델을 쓸 수 있습니다. 연결하면 에이전트마다 골라 쓸 수 있습니다.' },
  gemini: { name: 'Gemini', company: 'Google', about: '로그인 대신 API 키로 연결합니다. 연결하면 에이전트마다 골라 쓸 수 있습니다.' },
};

export function openLlms() {
  const dialog = document.getElementById('dialog');
  dialog.className = 'wide llms';
  const cards = Object.fromEntries(Object.keys(LLMS).map((id) => [id, h('section', { class: 'link-card' })]));
  const isOpen = () => dialog.open && dialog.contains(cards.claude);
  /** 터미널을 열어 두고 끝나기를 기다리는 것 */
  const waiting = new Set();
  let timer;

  const draw = (id, status, message) => {
    const { name, company, about } = LLMS[id];
    const install = status && (!status.installed || status.unsupported);
    const label = !status ? '확인하는 중' : status.ready ? '연결됨' : waiting.has(id) ? '기다리는 중' : '연결 필요';
    const open = h('button', { type: 'button', class: status?.ready ? '' : 'primary', onclick: async () => {
      open.disabled = true;
      try {
        await api(`llms/${id}`, {});
        if (!status.ready) waiting.add(id);
        draw(id, status, status.ready ? '터미널을 열었습니다. 거기서 로그인하면 바로 바뀝니다.' : '');
        poll();
      } catch (error) {
        toast(error.message);
        open.disabled = false;
      }
    } }, waiting.has(id) ? '터미널 다시 열기' : id === 'gemini' ? '터미널에서 설치하기' : install ? '터미널에서 설치하고 로그인' : status?.ready ? '다시 로그인' : '터미널에서 로그인');
    cards[id].replaceChildren(...[
      h('div', { class: 'row' }, h('h3', {}, `${name} (${company})`), h('span', { class: 'status', 'data-status': status?.ready ? 'done' : status ? 'paused' : undefined }, label)),
      h('p', { class: 'muted' }, about),
      message && h('p', { class: 'success', role: 'status' }, message),
      status?.unknown && h('p', { class: 'problem' }, '로그인했는지 확인하지 못했습니다. 다시 로그인해도 같으면 앱을 다시 켜 주세요.'),
      status?.unsupported && h('p', { class: 'problem' }, '지금 방식으로 설치한 Gemini CLI는 쓸 수 없어 다시 설치해야 합니다.'),
      waiting.has(id) && h('p', { role: 'status' }, id === 'gemini' ? '열린 터미널에서 설치하고 있습니다. 끝나면 여기가 바뀝니다.' : '열린 터미널과 브라우저에서 로그인해 주세요. 끝나면 여기가 저절로 바뀝니다.'),
      status && (id !== 'gemini' || install) && h('div', { class: 'actions' }, open),
      status && id === 'gemini' && !install && keyForm(status),
    ].flat().filter(Boolean));
  };

  function keyForm(status) {
    const problem = h('p', { class: 'problem', role: 'alert', hidden: true });
    const save = h('button', { type: 'submit', class: status.ready ? '' : 'primary' }, '확인하고 저장');
    const submit = async (event) => {
      event.preventDefault();
      save.disabled = true;
      problem.hidden = true;
      try {
        draw('gemini', await api('llms/gemini', { key: new FormData(event.target).get('key') }), '키를 저장했습니다. 다음 단계부터 이 키를 씁니다.');
      } catch (error) {
        problem.textContent = error.message;
        problem.hidden = false;
        save.disabled = false;
      }
    };
    return [
      status.ready && h('p', {}, status.saved ? '이 앱에 저장한 키를 쓰고 있습니다.' : '~/.zshrc 같은 셸 설정에 적힌 키를 쓰고 있습니다.'),
      h('details', { open: !status.ready },
        h('summary', {}, status.ready ? '다른 키로 바꾸기' : 'API 키로 연결하기'),
        h('form', { onsubmit: submit },
          h('ol', { class: 'steps-list' },
            h('li', {}, h('a', { href: KEY_PAGE, target: '_blank', rel: 'noopener noreferrer' }, 'Google AI Studio의 키 페이지'), '에서 키를 만듭니다. Neon과 Carbon을 쓰려면 결제를 연결한 키여야 합니다.'),
            h('li', {}, '만든 키를 복사해 아래에 붙여넣습니다.')),
          h('label', { class: 'field' }, h('strong', {}, 'API 키'), h('input', { name: 'key', type: 'password', required: true, spellcheck: false, autocomplete: 'off' }), h('span', { class: 'muted' }, '이 Mac의 키체인에만 저장합니다.')),
          h('p', { class: 'problem' }, OTHERS.gemini.warning),
          problem,
          h('div', { class: 'actions' }, save)))];
  }

  const look = async (id) => {
    const status = await api(`llms/${id}`);
    if (!isOpen()) return;
    const connected = waiting.has(id) && (id === 'gemini' ? status.installed && !status.unsupported : status.ready);
    if (waiting.has(id) && !connected) return;
    waiting.delete(id);
    draw(id, status, connected ? (id === 'gemini' ? '설치했습니다. 이제 API 키를 넣어 주세요.' : '연결했습니다.') : '');
  };

  /** 기다리는 것이 있을 때만 확인한다. 보이지 않는 동안에는 쉬고, 돌아오면 바로 확인한다. */
  async function poll() {
    clearTimeout(timer);
    if (!isOpen() || !waiting.size) return;
    if (document.hidden) return document.addEventListener('visibilitychange', poll, { once: true });
    await Promise.all([...waiting].map((id) => look(id).catch(() => {})));
    clearTimeout(timer);
    timer = setTimeout(poll, POLL_MS);
  }

  for (const id of Object.keys(LLMS)) {
    draw(id);
    look(id).catch((error) => cards[id].append(h('p', { class: 'problem' }, error.message === '찾을 수 없습니다.' ? '데스크 크루를 다시 켜면 쓸 수 있습니다.' : `상태를 확인하지 못했습니다. ${error.message}`)));
  }
  dialog.replaceChildren(
    h('h2', {}, 'LLM 연결'),
    h('p', {}, '일을 맡길 AI를 연결합니다. 버튼을 누르면 터미널이 열리고 로그인 명령이 바로 실행됩니다. 비밀번호는 데스크 크루가 볼 수 없습니다.'),
    ...Object.values(cards),
    h('div', { class: 'actions' }, h('button', { type: 'button', class: 'quiet', onclick: () => dialog.close() }, '닫기')),
  );
  if (!dialog.open) dialog.showModal();
}
