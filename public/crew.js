import { api, h, toast } from './dom.js';
import { sending } from './advise.js';
import { EFFORTS, MODELS, otherModels, otherOf, OTHERS, readyOthers, shortName } from './models.js';

/** 사용자가 직접 에이전트를 만들고 고치는 화면 */

export const JOBS = {
  advise: ['계획에 의견 내기', '계획 초안을 읽고 빠진 점을 말합니다. 맞는 의견만 계획에 들어가고, 이유는 승인 화면에 나옵니다.'],
  edit: ['구현 뒤에 이어서 고치기', '구현 에이전트가 끝낸 뒤 이어서 파일을 고칩니다. 승인한 계획에 있는 파일만 고칠 수 있고, 계획할 때 필요한 파일을 함께 넣습니다.'],
  review: ['결과 검토하기', '리뷰할 때 바뀐 내용을 함께 보고 문제를 찾습니다. 고칠지는 결과 화면에서 직접 정합니다.'],
};

const EXAMPLES = [
  { name: '보안 점검', job: 'review', guide: `# 보안 점검 에이전트

바뀐 코드에서 보안 문제만 찾으세요.

## 볼 것
- 로그인이나 권한을 확인하지 않고 남의 정보를 보거나 바꿀 수 있는 곳
- 사용자가 보낸 값을 그대로 쿼리, 명령, 화면에 넣는 곳
- 코드나 로그에 들어간 비밀번호, 키, 개인정보

## 쓰지 않을 것
코드에서 근거를 확인하지 못한 추측, 보안과 상관없는 지적` },
  { name: '쿼리 속도 점검', job: 'advise', guide: `# 쿼리 속도 점검 에이전트

계획대로 했을 때 느려질 수 있는 쿼리만 찾으세요.

## 볼 것
- 인덱스를 쓰지 못하는 조건, 전체 조회
- 목록의 줄마다 쿼리를 한 번씩 부르는 곳
- 데이터가 많아지면 오래 걸리는 정렬과 합계

어느 파일의 어떤 쿼리인지와 더 나은 방법을 함께 적으세요.` },
  { name: '테스트 쓰기', job: 'edit', guide: `# 테스트 쓰기 에이전트

구현이 끝난 코드에 필요한 테스트를 쓰세요.

- 저장소에 이미 있는 테스트의 위치와 쓰는 방식을 따릅니다.
- 이번에 바뀐 동작과 잘못된 입력을 확인합니다.
- 구현 코드는 고치지 않습니다. 문제가 보이면 notes에 적으세요.` },
];

/** 저장하지 않은 내용. 탭을 옮기거나 창을 닫았다 열어도 남긴다 */
const drafts = new Map();
export const hasDraft = (id) => drafts.has(id);

/** onSaved는 저장한 에이전트의 id로, 지웠으면 빈 값으로 부른다. */
export function crewForm(data, id, onSaved) {
  const saved = data.crew.find((agent) => agent.id === id);
  // 새 에이전트는 리뷰에 고른 모델로 시작한다.
  const draft = drafts.get(id) ?? { ...(saved ?? { id: '', name: '', job: 'review', model: data.models.review, effort: data.efforts.review, on: true, guide: '' }), before: saved?.guide ?? '' };
  const change = (name, value) => {
    const first = !drafts.has(id);
    draft[name] = value;
    drafts.set(id, draft);
    if (first) form.querySelector('.discard')?.removeAttribute('hidden');
  };
  const form = h('section', { class: 'crew-form' });
  const draw = (focus) => {
    const other = otherOf(draft.model);
    const groups = [...MODELS, ...readyOthers(data).map((company) => [`${OTHERS[company].name} (${OTHERS[company].company})`, otherModels(company, data)])];
    const known = groups.some(([, models]) => Object.hasOwn(models, draft.model));
    const option = (value, text, current) => h('option', { value, selected: value === current }, text);
    const guide = h('textarea', { rows: 14, spellcheck: false, value: draft.guide, placeholder: '무엇을 보고, 무엇을 하고, 무엇은 하지 말아야 하는지 적어 주세요.', oninput: () => change('guide', guide.value) });
    const file = h('input', { type: 'file', accept: '.md,.txt,text/markdown,text/plain', hidden: true, onchange: async () => {
      const [picked] = file.files;
      if (!picked) return;
      if (picked.size > 100_000) return toast('파일이 너무 큽니다. 100KB보다 작은 파일을 골라 주세요.');
      change('guide', await picked.text());
      toast(`${picked.name}의 내용을 가져왔습니다. 저장해야 쓰입니다.`);
      draw('guide');
    } });
    const send = async (body, message) => {
      for (const button of form.querySelectorAll('.actions button')) button.disabled = true;
      try {
        const next = await api('agents/crew', body);
        drafts.delete(id);
        Object.assign(data, next);
        toast(message);
        onSaved(next.saved ?? '');
      } catch (error) {
        toast(error.message);
        for (const button of form.querySelectorAll('.actions button')) button.disabled = false;
      }
    };
    const remove = h('button', { type: 'button', class: 'quiet', onclick: () => {
      // 확인 창을 따로 띄우면 이 창이 닫힌다. 한 번 더 눌러야 지운다.
      if (remove.dataset.sure) return send({ id, remove: true }, `${saved.name} 에이전트를 지웠습니다.`);
      remove.dataset.sure = '1';
      remove.textContent = '지침까지 지웁니다. 한 번 더 누르세요';
    } }, '지우기');
    form.replaceChildren(...[
      !saved && h('div', { class: 'examples' }, h('span', { class: 'muted' }, '예시로 시작하기'), EXAMPLES.map((example) =>
        h('button', { type: 'button', onclick: () => { for (const [name, value] of Object.entries(example)) change(name, value); draw('name'); } }, example.name))),
      h('label', { class: 'field' }, h('strong', {}, '이름'), h('input', { 'data-focus': 'name', maxLength: 20, value: draft.name, placeholder: '예: 보안 점검', oninput: (event) => change('name', event.target.value) })),
      h('fieldset', { class: 'jobs' }, h('legend', {}, '하는 일'), Object.entries(JOBS).map(([job, [title, about]]) =>
        h('label', { class: 'check' }, h('input', { type: 'radio', name: 'job', checked: draft.job === job, onchange: () => change('job', job) }), h('span', {}, h('strong', {}, title), h('span', { class: 'muted' }, ` ${about}`))))),
      h('div', { class: 'choices' },
        h('label', { class: 'field' }, h('strong', {}, '모델'), h('select', { 'data-focus': 'model', onchange: (event) => { change('model', event.target.value); draw('model'); } },
          !known && option(draft.model, shortName(draft.model, data), draft.model),
          groups.map(([label, models]) => h('optgroup', { label }, Object.entries(models).map(([value, text]) => option(value, text, draft.model)))))),
        !OTHERS[other]?.noEffort && h('label', { class: 'field' }, h('strong', {}, '노력'), h('select', { onchange: (event) => change('effort', event.target.value) }, Object.entries(EFFORTS).map(([value, text]) => option(value, text, draft.effort))))),
      other && sending([other]),
      h('div', { class: 'field' }, h('div', { class: 'row' }, h('strong', {}, '지침 (AGENTS.md)'), h('button', { type: 'button', onclick: () => file.click() }, '파일에서 가져오기')), file, guide),
      h('p', { class: 'muted' }, '공통 규칙과 저장소의 AGENTS.md, CLAUDE.md도 함께 읽습니다. 어느 회사의 모델을 골라도 똑같이 적용됩니다. 여기에는 이 에이전트만의 일을 적으면 됩니다.', saved && [' 파일 위치: ', h('code', {}, saved.path)]),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: draft.on, onchange: (event) => change('on', event.target.checked) }), h('span', {}, '일할 때 부르기', h('span', { class: 'muted' }, ' 켜 두면 작업마다 부르므로 더 오래 걸리고 사용량이 늘어납니다. 끄면 지침만 남겨 둡니다.'))),
      h('div', { class: 'actions' },
        h('button', { type: 'button', class: 'primary', onclick: () => send(draft, saved ? '저장했습니다. 다음 단계부터 적용됩니다.' : `${draft.name.trim()} 에이전트를 만들었습니다.`) }, saved ? '저장' : '만들기'),
        h('button', { type: 'button', class: 'discard', hidden: !drafts.has(id), onclick: async () => {
          drafts.delete(id);
          Object.assign(data, await api('agents').catch(() => ({})));
          onSaved(id);
        } }, '쓴 내용 버리기'),
        saved && remove),
    ].flat(Infinity).filter(Boolean));
    guide.dataset.focus = 'guide';
    if (focus) form.querySelector(`[data-focus='${focus}']`)?.focus();
  };
  draw();
  return form;
}
