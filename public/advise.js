import { api, h, toast } from './dom.js';
import { canAdvise, canCrew, otherModels, otherOf, OTHERS, readyOthers, shortName } from './models.js';

/** 계획 초안에 다른 회사의 AI가 의견을 내는 기능의 화면 */

const KIND = { missing: '빠진 것', wrong: '틀린 것', risk: '위험', better: '더 나은 방법' };

/** 어느 회사로 무엇이 나가는지 */
export const sending = (ids, what = '계획과 할 일(티켓 내용), 바뀐 코드') => [
  h('p', { class: 'muted' }, `${what}, 살펴보며 읽은 작업 폴더의 파일이 ${[...new Set(ids.map((id) => OTHERS[id].company))].join('과 ')}로 전송됩니다. 회사 코드라면 보내도 되는지 먼저 확인하세요.`),
  ...ids.filter((id) => OTHERS[id].warning).map((id) => h('p', { class: 'problem' }, OTHERS[id].warning)),
];

/** 승인 화면에서 누구에게 물을지 고른다. onSend는 고른 모델로 요청을 보낸다. */
export async function openAdvise(demo, onSend) {
  let data;
  try {
    const [agents, others] = await Promise.all([api('agents'), demo ? { codex: { ready: true }, gemini: { ready: true }, antigravity: { ready: true } } : api('reviewers')]);
    data = { ...agents, others };
  } catch (error) {
    toast(error.message);
    return;
  }
  if (!canAdvise(data)) return toast('데스크 크루를 다시 켜면 쓸 수 있습니다.');
  const dialog = document.getElementById('dialog');
  dialog.className = '';
  const saved = demo ? [] : data.advisors;
  const modelOf = (id) => saved.find((model) => otherOf(model) === id) ?? id;
  const ready = readyOthers(data);
  const picked = new Set(ready.filter((id) => !saved.length || saved.some((model) => otherOf(model) === id)));
  const about = h('div', {});
  const send = h('button', { type: 'button', class: 'primary', onclick: async () => {
    send.disabled = true;
    if (await onSend(ready.filter((id) => picked.has(id)).map(modelOf))) dialog.close();
    else send.disabled = false;
  } }, '의견 받기');
  const update = () => {
    send.disabled = !picked.size;
    about.replaceChildren(...(demo ? [h('p', { class: 'muted' }, '연습 모드라 가짜 AI가 답합니다. 아무것도 전송되지 않습니다.')] : picked.size ? sending(ready.filter((id) => picked.has(id)), '계획과 할 일(티켓 내용)') : []));
  };
  update();
  dialog.replaceChildren(
    h('h2', {}, '다른 AI와 같이 고민하기'),
    h('p', {}, '고른 AI가 이 계획과 코드를 직접 읽고 빠진 점이나 더 나은 방법을 말합니다. 그 뒤 계획 에이전트가 의견을 하나씩 확인해, 맞는 것만 넣어 계획을 다시 씁니다. 몇 분 걸릴 수 있습니다.'),
    ...Object.keys(OTHERS).map((id) => (ready.includes(id)
      ? h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: picked.has(id), onchange: (event) => { picked[event.target.checked ? 'add' : 'delete'](id); update(); } }), h('span', {}, h('strong', {}, shortName(modelOf(id), data)), h('span', { class: 'muted' }, ` ${OTHERS[id].company}`)))
      : h('p', { class: 'muted' }, `${OTHERS[id].name}는 아직 쓸 수 없습니다. ${OTHERS[id].setup(data.others[id] ?? {})}`))),
    about,
    h('div', { class: 'actions' }, send, h('button', { type: 'button', class: 'quiet', onclick: () => dialog.close() }, '닫기')),
  );
  dialog.showModal();
}

/** 누가 어떤 의견을 냈고, 계획에 넣었는지 */
export function adviceBody({ opinions, problem }) {
  return [
    problem && h('p', { class: 'problem' }, `의견은 받았지만 계획에 넣지 못해 초안을 그대로 두었습니다. ${problem}`),
    opinions.map((opinion) => h('section', { class: 'opinion' },
      h('h4', {}, opinion.name),
      opinion.problem ? h('p', { class: 'problem' }, `의견을 받지 못했습니다. ${opinion.problem}`) : h('p', {}, opinion.summary),
      opinion.points.length > 0 && h('ul', {}, opinion.points.map((point) => h('li', {},
        h('div', {}, h('span', { class: 'tag' }, KIND[point.kind] ?? point.kind), point.adopted !== undefined && h('span', { class: 'tag', 'data-adopted': String(point.adopted) }, point.adopted ? '반영함' : '반영 안 함'), point.path && h('code', {}, point.path)),
        h('p', {}, point.text),
        point.reason && h('p', { class: 'muted' }, `${point.adopted ? '반영한 이유' : '반영하지 않은 이유'}: ${point.reason}`)))))),
  ];
}

export function adviceTitle({ opinions }) {
  const points = opinions.flatMap((opinion) => opinion.points);
  const names = opinions.map((opinion) => opinion.name).join(', ');
  return points.length ? `${names}의 의견 ${points.length}개 중 ${points.filter((point) => point.adopted).length}개 반영` : `${names}의 의견`;
}

/** 회사마다 하나씩 모델을 고르는 칸 */
const pickers = (data, shown, chosen, onChange) => h('div', { class: 'choices' }, shown.map((id) => {
  const models = { '': '쓰지 않음', ...otherModels(id, data) };
  if (chosen[id]) models[chosen[id]] ??= shortName(chosen[id], data);
  return h('label', { class: 'field' }, h('strong', {}, `${OTHERS[id].name} (${OTHERS[id].company})`), h('select', { 'data-advisor': id, onchange: (event) => {
    const next = { ...chosen, [id]: event.target.value };
    onChange(Object.keys(OTHERS).map((other) => next[other]).filter(Boolean));
  } }, Object.entries(models).map(([value, text]) => h('option', { value, selected: value === (chosen[id] ?? '') }, text))));
}));

const TOGETHER = {
  analyze: ['다른 AI와 같이 판단하기', '같은 티켓을 다른 회사의 AI도 읽습니다. 필요한 저장소나 일의 종류를 다르게 보면 승인 화면의 "알아둘 점"에 알려줍니다. 짧은 일이라 효과가 작을 수 있습니다.', '티켓 내용'],
  review: ['다른 AI와 같이 검토하기', '다른 회사의 AI도 바뀐 내용을 따로 검토합니다. 지적을 한곳에 모으고 누가 찾았는지 표시합니다.', '계획과 할 일(티켓 내용), 바뀐 코드'],
};
/** 에이전트 설정의 분석과 리뷰 탭에서 함께 볼 AI를 고르는 칸 */
export function togetherSettings(data, stage, onSaved) {
  if (!canCrew(data) || !TOGETHER[stage]) return '';
  const [title, about, what] = TOGETHER[stage];
  const chosen = Object.fromEntries(data.together[stage].map((model) => [otherOf(model), model]));
  // 이 단계를 맡은 AI가 한 번 더 볼 필요는 없다.
  const mine = otherOf(data.models[stage]);
  const shown = Object.keys(OTHERS).filter((id) => id !== mine && (data.others?.[id]?.ready || chosen[id]));
  if (!shown.length) return '';
  return h('section', { class: 'advisors' },
    h('h4', {}, title),
    h('p', { class: 'muted' }, about),
    pickers(data, shown, chosen, async (models) => {
      try {
        Object.assign(data, await api('agents/together', { stage, models }));
        toast(models.length ? '저장했습니다. 다음 단계부터 함께 봅니다.' : '함께 볼 AI를 비웠습니다.');
      } catch (error) {
        toast(error.message);
      }
      onSaved();
    }),
    shown.some((id) => chosen[id]) && sending(shown.filter((id) => chosen[id]), what));
}

/** 에이전트 설정의 계획 탭에서, 함께 고민할 AI와 자동으로 받을지를 고르는 칸 */
export function advisorSettings(data, onSaved) {
  if (!canAdvise(data)) return '';
  const chosen = Object.fromEntries(data.advisors.map((model) => [otherOf(model), model]));
  const save = async (models, auto) => {
    try {
      Object.assign(data, await api('agents/advisors', { models, auto }));
      toast(!data.advisors.length ? '함께 고민할 AI를 비웠습니다.' : data.autoAdvise ? '다음 계획부터 자동으로 의견을 받습니다.' : '저장했습니다. 승인 화면의 버튼을 눌렀을 때만 의견을 받습니다.');
    } catch (error) {
      toast(error.message);
    }
    onSaved();
  };
  const shown = Object.keys(OTHERS).filter((id) => data.others?.[id]?.ready || chosen[id]);
  const missing = Object.keys(OTHERS).filter((id) => !shown.includes(id));
  return h('section', { class: 'advisors' },
    h('h4', {}, '다른 AI와 같이 고민하기'),
    h('p', { class: 'muted' }, '계획 초안을 다른 회사의 AI가 읽고 의견을 냅니다. 계획 에이전트는 맞는 의견만 반영하고, 승인 화면에 그 이유를 보여줍니다.'),
    shown.length > 0 && pickers(data, shown, chosen, (models) => save(models, data.autoAdvise)),
    shown.length > 0 && h('label', { class: 'check' },
      h('input', { type: 'checkbox', checked: data.autoAdvise, disabled: !data.advisors.length, onchange: (event) => save(data.advisors, event.target.checked) }),
      h('span', {}, '계획을 쓸 때마다 자동으로 의견 받기', h('span', { class: 'muted' }, ' 끄면 승인 화면의 버튼을 눌렀을 때만 받습니다. 켜면 계획이 나오기까지 더 오래 걸리고 사용량이 늘어납니다.'))),
    data.advisors.length > 0 && sending(Object.keys(chosen), '계획과 할 일(티켓 내용)'),
    missing.map((id) => h('p', { class: 'muted' }, `${OTHERS[id].name}도 쓸 수 있습니다. ${OTHERS[id].setup(data.others?.[id] ?? {})}`)));
}
