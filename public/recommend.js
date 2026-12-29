import { api, h, toast } from './dom.js';
import { sending } from './advise.js';
import { canAdvise, effortName, otherOf, OTHERS, readyOthers, shortName } from './models.js';

const SEEN = 'desk-crew-recommend';
/** 에이전트 설정을 처음 열 때 한 번만 먼저 보여준다. */
export const firstTime = (data) => canAdvise(data) && !localStorage.getItem(SEEN);

const OPUS = 'claude-opus-5-6';
const SONNET = 'claude-sonnet-5-6';
const HAIKU = 'claude-haiku-5-5';
const SETS = {
  balanced: {
    name: '균형', about: '대부분의 일에 추천합니다. 틀리면 뒤가 모두 틀어지는 계획과, 마지막으로 거르는 리뷰에 힘을 줍니다.',
    stages: { analyze: [SONNET, ''], plan: [OPUS, 'high'], implement: [SONNET, 'high'], review: [OPUS, 'high'] },
  },
  careful: {
    name: '꼼꼼하게', about: '결제나 권한처럼 틀리면 안 되는 일, 여러 저장소를 함께 고치는 일에 맞습니다. 가장 느리고 사용량이 많습니다.',
    stages: { analyze: [OPUS, 'high'], plan: [OPUS, 'xhigh'], implement: [OPUS, 'high'], review: [OPUS, 'high'] },
  },
  light: {
    name: '가볍게', about: '문구 변경처럼 작고 분명한 일에 맞습니다. 빠르고 사용량이 적은 대신 복잡한 일에서는 놓치는 것이 늘 수 있습니다.',
    stages: { analyze: [HAIKU, ''], plan: [SONNET, ''], implement: [SONNET, ''], review: [SONNET, ''] },
  },
};
const STAGES = {
  analyze: ['분석', '어느 저장소의 무슨 일인지 고르는 짧은 일'],
  plan: ['계획', '코드를 읽고 무엇을 고칠지 정하는 일. 여기서 빠뜨리면 뒤에서도 빠집니다'],
  implement: ['구현', '정해진 계획대로 파일을 고치는 일. 계획이 자세할수록 가벼운 모델로도 충분합니다'],
  review: ['리뷰', '바뀐 코드에서 문제를 찾는 일. 만든 AI와 다른 AI가 보면 다른 눈으로 한 번 더 확인할 수 있습니다'],
};

/** 일에 맞는 모델을 추천하고, 고른 것만 적용한다. onClose는 에이전트 설정으로 돌아간다. */
export function drawRecommend(dialog, data, onClose) {
  dialog.className = 'wide agents recommend';
  localStorage.setItem(SEEN, '1');
  const ready = readyOthers(data);
  const missing = Object.keys(OTHERS).filter((id) => !ready.includes(id));
  const state = {
    set: 'balanced',
    review: otherOf(data.models.review) && ready.includes(otherOf(data.models.review)) ? data.models.review : '',
    // 지금 쓸 수 없는 AI도 골라 둔 것이면 지우지 않는다.
    advisors: [...data.advisors],
    sending: false,
  };
  /** 적용할 [모델, 노력] */
  const chosen = (stage) => (stage !== 'review' || !state.review ? SETS[state.set].stages[stage] : [state.review, state.review === data.models.review ? data.efforts.review : '']);
  const now = (stage) => `${shortName(data.models[stage], data)}${effortName(data.models[stage], data.efforts[stage])}`;
  const name = ([model, effort]) => `${shortName(model, data)}${effortName(model, effort)}`;

  const apply = async () => {
    state.sending = true;
    draw();
    try {
      for (const stage of Object.keys(STAGES)) {
        const [model, effort] = chosen(stage);
        if (data.models[stage] !== model || data.efforts[stage] !== effort) Object.assign(data, await api(`agents/${stage}`, { model, effort }));
      }
      if (state.advisors.join() !== data.advisors.join()) Object.assign(data, await api('agents/advisors', { models: state.advisors, auto: data.autoAdvise }));
      toast('추천대로 바꿨습니다. 다음 단계부터 적용됩니다.');
      onClose();
    } catch (error) {
      toast(`일부만 바뀌었을 수 있습니다. ${error.message}`);
      state.sending = false;
      draw();
    }
  };

  const draw = (focus) => {
    const body = dialog.querySelector('.agent-body');
    const top = body?.scrollTop ?? 0;
    const outside = Object.keys(OTHERS).filter((id) => otherOf(state.review) === id || state.advisors.some((model) => otherOf(model) === id));
    const pick = (key, change) => { change(); draw(key); };
    dialog.replaceChildren(
      h('div', { class: 'row' }, h('h2', {}, '모델 추천'), h('button', { type: 'button', onclick: onClose }, '에이전트 설정으로')),
      h('div', { class: 'agent-body', tabIndex: 0 },
        h('p', {}, '어떤 일을 주로 맡기는지 고르세요. "이대로 적용"을 누르기 전에는 아무것도 바뀌지 않습니다.'),
        h('div', { class: 'sets' }, Object.entries(SETS).map(([id, set]) => h('button', {
          type: 'button', class: 'set-card', 'data-focus': id, 'aria-pressed': String(state.set === id), onclick: () => pick(id, () => { state.set = id; }),
        }, h('strong', {}, set.name), h('span', {}, set.about)))),
        ready.length > 0 && h('section', { class: 'advisors' },
          h('h4', {}, '다른 회사의 AI도 쓰기 (선택)'),
          h('p', { class: 'muted' }, 'Claude가 쓴 것을 다른 AI가 한 번 더 보게 하는 데 쓰면 좋습니다. 하나만 써도 되고, 쓰지 않아도 됩니다.'),
          ready.map((id) => h('label', { class: 'check' }, h('input', { type: 'checkbox', 'data-focus': `advise-${id}`, checked: state.advisors.some((model) => otherOf(model) === id), onchange: (event) => pick(`advise-${id}`, () => {
            const others = state.advisors.filter((model) => otherOf(model) !== id);
            const mine = data.advisors.find((model) => otherOf(model) === id) ?? id;
            state.advisors = Object.keys(OTHERS).map((other) => (other === id ? event.target.checked && mine : others.find((model) => otherOf(model) === other))).filter(Boolean);
          }) }), h('span', {}, `계획에 ${OTHERS[id].name}의 의견 받기`))),
          h('label', { class: 'field' }, h('strong', {}, '리뷰를 맡을 AI'), h('select', { 'data-focus': 'review', onchange: (event) => pick('review', () => { state.review = event.target.value; }) },
            [['', 'Claude'], ...ready.map((id) => (otherOf(state.review) === id ? [state.review, shortName(state.review, data)] : [id, OTHERS[id].name]))].map(([value, text]) => h('option', { value, selected: value === state.review }, text)))),
          outside.length > 0 && sending(outside)),
        missing.map((id) => h('p', { class: 'muted' }, `${OTHERS[id].name}를 연결하면 계획과 리뷰를 함께 맡길 수 있습니다. ${OTHERS[id].setup(data.others?.[id] ?? {})}`)),
        h('table', { class: 'stages' }, h('thead', {}, h('tr', {}, ['단계', '하는 일', '지금', '추천'].map((title) => h('th', {}, title)))),
          h('tbody', {}, Object.entries(STAGES).map(([stage, [title, why]]) => h('tr', {}, h('th', {}, title), h('td', {}, why), h('td', {}, now(stage)),
            h('td', { 'data-changed': String(now(stage) !== name(chosen(stage))) }, name(chosen(stage))))))),
        h('p', { class: 'muted' }, '단계마다 하는 일과 모델의 소개를 보고 정한 추천입니다. 이 앱에서 모델마다 성능을 재어 비교한 결과는 아닙니다. 써 보고 맞지 않으면 에이전트 설정에서 단계마다 따로 바꾸세요.')),
      h('div', { class: 'actions' }, h('button', { type: 'button', class: 'primary', disabled: state.sending, onclick: apply }, '이대로 적용'),
        h('button', { type: 'button', class: 'quiet', onclick: onClose }, '지금 설정 그대로 두기')),
    );
    dialog.querySelector('.agent-body').scrollTop = top;
    if (focus) dialog.querySelector(`[data-focus='${focus}']`).focus();
  };
  draw();
}
