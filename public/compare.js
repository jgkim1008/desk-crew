import { api, h, toast } from './dom.js';
import { markdown } from './markdown.js';
import { sending } from './advise.js';
import { otherOf, OTHERS, readyOthers, shortName } from './models.js';

/** 같은 질문을 여러 AI에게 따로 묻고, 받은 답을 나란히 놓고 고르는 화면 */

const LAST = 'desk-crew-compare';
export const nameOf = (model) => (model === 'claude' ? 'Claude' : OTHERS[otherOf(model)]?.name ?? model);

const remembered = () => {
  try {
    const last = JSON.parse(localStorage.getItem(LAST));
    return Array.isArray(last) ? last : undefined;
  } catch {
    return undefined;
  }
};

/** 누구에게 물을지 고른다. onPick은 고른 모델로 불린다. */
export async function openCompare(demo, onPick) {
  let data;
  try {
    const [agents, others] = await Promise.all([api('agents'), demo ? { codex: { ready: true }, gemini: { ready: true }, antigravity: { ready: true } } : api('reviewers')]);
    data = { ...agents, others };
  } catch (error) {
    toast(error.message);
    return;
  }
  const saved = demo ? [] : [...(data.advisors ?? []), ...Object.values(data.together ?? {}).flat()];
  const ready = readyOthers(data);
  const modelOf = (id) => (id === 'claude' ? id : saved.find((model) => otherOf(model) === id) ?? id);
  const ids = ['claude', ...ready];
  const last = remembered();
  // 처음에는 설정에서 이미 쓰기로 한 AI만 골라 둔다. 다른 회사로 보내는 것은 사용자가 직접 고른다.
  const using = (id) => id === 'claude' || saved.some((model) => otherOf(model) === id);
  const picked = new Set(ids.filter(last ? (id) => last.includes(id) : using));
  const about = h('div', {});
  const use = h('button', { type: 'button', class: 'primary', onclick: () => {
    const chosen = ids.filter((id) => picked.has(id));
    localStorage.setItem(LAST, JSON.stringify(chosen));
    dialog.close();
    onPick(chosen.map(modelOf));
  } }, '이 AI들에게 묻기');
  const update = () => {
    const others = ready.filter((id) => picked.has(id));
    use.disabled = picked.size < 2;
    about.replaceChildren(...(picked.size < 2 ? [h('p', { class: 'muted' }, '비교하려면 둘 이상 골라주세요.')]
      : demo ? [h('p', { class: 'muted' }, '연습 모드라 가짜 AI가 답합니다. 아무것도 전송되지 않습니다.')]
        : sending(others, '질문과 이 대화에서 지금까지 나눈 말, 연관된 티켓 내용')));
  };
  update();
  const dialog = document.getElementById('dialog');
  dialog.className = '';
  dialog.replaceChildren(
    h('h2', {}, '여러 AI에게 묻기'),
    h('p', {}, '다음에 보내는 질문 하나에 고른 AI가 따로 답합니다. 서로의 답은 보지 못합니다. 답을 나란히 보고 하나를 고르거나 합칠 수 있습니다. AI 수만큼 사용량이 듭니다.'),
    ...['claude', ...Object.keys(OTHERS)].map((id) => (ids.includes(id)
      ? h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: picked.has(id), onchange: ({ target }) => { picked[target.checked ? 'add' : 'delete'](id); update(); } }),
        h('span', {}, h('strong', {}, id === 'claude' ? 'Claude' : shortName(modelOf(id), data)), h('span', { class: 'muted' }, ` ${id === 'claude' ? 'Anthropic' : OTHERS[id].company}`)))
      : h('p', { class: 'muted' }, `${OTHERS[id].name}는 아직 쓸 수 없습니다. ${OTHERS[id].setup(data.others[id] ?? {})}`))),
    about,
    h('div', { class: 'actions' }, use, h('button', { type: 'button', class: 'quiet', onclick: () => dialog.close() }, '닫기')),
  );
  dialog.showModal();
}

function card(take, picked, onPick) {
  const chosen = take.model === picked;
  return h('section', { class: 'take', 'data-picked': chosen ? 'true' : undefined },
    h('h4', {}, take.name, chosen && h('span', { class: 'tag', 'data-adopted': 'true' }, '고른 답')),
    take.problem ? h('p', { class: 'problem' }, `답을 받지 못했습니다. ${take.problem}`) : [
      take.headline && h('p', { class: 'take-headline' }, take.headline),
      onPick && !chosen && h('button', { type: 'button', onclick: async ({ target }) => {
        target.disabled = true;
        if (!(await onPick(take.model))) target.disabled = false;
      } }, '이 답으로 정하기'),
      markdown(take.answer),
      take.caution && h('p', { class: 'muted' }, `걱정되는 점: ${take.caution}`),
    ]);
}

/** 받은 답을 나란히 놓는다. waiting은 아직 답을 쓰는 AI, onPick이 없으면 볼 수만 있다. */
export const takesView = ({ takes = [], picked }, { waiting = [], onPick } = {}) => h('div', { class: 'takes' },
  takes.map((take) => card(take, picked, onPick)),
  waiting.map((model) => h('section', { class: 'take' }, h('h4', {}, nameOf(model)), h('p', { class: 'muted' }, '답을 쓰는 중입니다.'))));

/** 지나간 마디에서는 받은 답을 접어 둔다. */
export const oldTakes = (turn) => h('details', { class: 'old-takes' },
  h('summary', {}, turn.picked ? `${turn.takes.find((take) => take.model === turn.picked)?.name ?? '고른 답'} · 받은 답 모두 보기` : `여러 AI의 답 ${turn.takes.length}개 (하나로 정하지 않음)`), takesView(turn));
