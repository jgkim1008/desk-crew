import { api, h, toast } from './dom.js';
import { portrait, ROLES } from './diorama.js';
import { markdown } from './markdown.js';

const AGENTS = ['analyze', 'plan', 'implement', 'verify', 'review', 'commit'];
const ABOUT = {
  analyze: '티켓을 읽고 어떤 종류의 일인지, 어느 저장소를 고칠지 정합니다. 파일을 읽기만 합니다.',
  plan: '코드를 읽고 바꿀 파일과 순서를 정합니다. 파일을 읽기만 합니다.',
  implement: '승인한 계획대로 파일을 고칩니다. 명령은 실행하지 못합니다.',
  verify: 'Claude가 아니라 앱이 저장소마다 정해 둔 검증 명령을 실행합니다. 그래서 CLAUDE.md가 없습니다.',
  review: '바뀐 내용을 다시 검토해 문제를 찾습니다. 파일을 읽기만 합니다.',
  commit: 'Claude가 아니라 앱이 로컬 커밋을 만듭니다. 그래서 CLAUDE.md가 없습니다. 메시지는 구현 에이전트가 아래 문체로 씁니다.',
};

/** 버전을 적지 않은 이름은 설치된 Claude Code가 버전을 정한다. */
const FAMILIES = [
  ['haiku', 'Haiku', '빠르고 가벼움', ['5.5', '4.5']],
  ['sonnet', 'Sonnet', '균형', ['5.6', '5.5', '5', '4.6']],
  ['opus', 'Opus', '가장 꼼꼼함', ['5.6', '5.5', '5', '4.8', '4.7', '4.6']],
];
const MODELS = FAMILIES.map(([alias, name, about, versions]) => [`${name} (${about})`,
  { [alias]: `${name} 자동`, ...Object.fromEntries(versions.map((version) => [`claude-${alias}-${version.replace('.', '-')}`, `${name} ${version}`])) }]);
const MODEL_NAMES = Object.assign({}, ...MODELS.map(([, models]) => models));
const EFFORTS = { '': '기본값', low: '낮음', medium: '보통', high: '높음', xhigh: '매우 높음', max: '최대' };
const shortName = (model) => MODEL_NAMES[model] ?? model;

/** 저장하지 않은 지침. 탭을 옮기거나 창을 닫았다 열어도 남긴다 */
const drafts = new Map();

/** 모델과 노력을 고르는 칸. 고르면 바로 저장한다. */
function choices(id, data, onSaved) {
  const saved = { model: data.models[id], effort: data.efforts[id] };
  const option = ([value, text], current) => h('option', { value, selected: value === current }, text);
  const pick = (label, name, names, groups) => {
    // 설정 파일에 직접 적은 모델 이름도 그대로 고를 수 있게 둔다.
    const custom = Object.hasOwn(names, saved[name]) ? [] : [[saved[name], saved[name]]];
    const select = h('select', { 'data-choice': name, onchange: async () => {
      select.disabled = true;
      try {
        Object.assign(data, await api(`agents/${id}`, { ...saved, [name]: select.value }));
        toast(`${ROLES[id].name} 에이전트 ${label}: ${names[select.value] ?? select.value}. 다음 단계부터 적용됩니다.`);
      } catch (error) {
        toast(error.message);
      }
      onSaved(name);
    } }, custom.map((entry) => option(entry, saved[name])), groups
      ? groups.map(([title, models]) => h('optgroup', { label: title }, Object.entries(models).map((entry) => option(entry, saved[name]))))
      : Object.entries(names).map((entry) => option(entry, saved[name])));
    return h('label', { class: 'field' }, h('strong', {}, label), select);
  };
  return [
    h('div', { class: 'choices' }, pick('모델', 'model', MODEL_NAMES, MODELS), pick('노력', 'effort', EFFORTS)),
    h('p', { class: 'muted' }, '"자동"은 이 Mac에 설치된 Claude Code가 버전을 정합니다. 가장 새 버전과 다를 수 있으니, 꼭 쓰고 싶은 버전이 있으면 직접 고르세요.'),
    h('p', { class: 'muted' }, '노력이 높을수록 더 오래 생각해 꼼꼼해지지만, 느려지고 Claude 사용량이 늘어납니다. 기본값은 Claude Code가 모델에 맞춰 정합니다.'),
  ];
}

/** 지침을 고치는 칸. onDone은 새 내용으로 다시 그린다. */
function editor({ agent, source }, onDone) {
  const draft = drafts.get(agent) ?? { text: source, before: source };
  drafts.set(agent, draft);
  const area = h('textarea', { rows: 18, spellcheck: false, 'aria-label': '지침 내용', value: draft.text, oninput: () => { draft.text = area.value; } });
  const save = h('button', { type: 'button', class: 'primary', onclick: async () => {
    save.disabled = true;
    try {
      const guides = await api(`guides/${agent}`, draft);
      drafts.delete(agent);
      toast('지침을 저장했습니다. 다음 단계부터 적용됩니다.');
      onDone(guides);
    } catch (error) {
      toast(error.message);
      save.disabled = false;
    }
  } }, '저장');
  const cancel = h('button', { type: 'button', onclick: async () => {
    drafts.delete(agent);
    onDone(await api('agents').catch(() => ({})));
  } }, '취소');
  return h('div', { class: 'guide-editor' }, area, h('div', { class: 'actions' }, save, cancel));
}

/** 규칙 파일은 길어서 펼칠 때 그린다. */
function fileCard({ title, path, text, edit }, onDone, open = false) {
  const card = h('details', { class: 'guide' }, h('summary', {}, h('strong', {}, title), h('code', {}, path)));
  const show = (editing) => {
    card.querySelector('.guide-body')?.remove();
    card.append(h('div', { class: 'guide-body' }, editing ? editor(edit, onDone) : [
      edit && h('button', { type: 'button', class: 'edit', onclick: () => { show(true); card.querySelector('textarea').focus(); } }, '고치기'), markdown(text)]));
  };
  const fill = () => card.childElementCount === 1 && show(Boolean(edit && drafts.has(edit.agent)));
  card.addEventListener('toggle', () => card.open && fill());
  if (open || (edit && drafts.has(edit.agent))) {
    fill();
    card.open = true;
  }
  return card;
}

function content(id, data, onDone) {
  if (id === 'verify') {
    return data.checks.map((repo) => h('section', { class: 'guide-repo' }, h('h4', {}, repo.id),
      repo.verify.length ? h('pre', {}, repo.verify.join('\n')) : h('p', {}, `검증 없음: ${repo.noVerifyReason}`)));
  }
  if (id === 'commit') {
    return data.checks.map((repo) => h('section', { class: 'guide-repo' }, h('h4', {}, repo.id),
      h('p', {}, repo.commitStyle || '제목은 짧은 명사형, 본문에 배경과 변경 사항'),
      repo.commitMode === 'manual' && h('p', { class: 'muted' }, '화면에서 버튼을 눌러야 커밋합니다.')));
  }
  return [
    ...data.guides[id].map((file) => fileCard(file, onDone, true)),
    h('h4', {}, '함께 읽는 규칙'),
    ...data.common.map((file) => fileCard(file, onDone)),
    ...(id === 'analyze' ? [] : data.repos.map((file) => fileCard(file, onDone))),
    id !== 'analyze' && h('p', { class: 'muted' }, '저장소 규칙은 그 작업의 대상 저장소 것만 읽습니다. 여기에는 지금 내 폴더의 파일을 보여주고, 실행할 때는 기준 브랜치의 최신 파일을 읽습니다.'),
  ];
}

export async function openAgents(first = 'analyze', demo = false) {
  let data;
  try {
    data = await api('agents');
  } catch (error) {
    toast(error.message);
    return;
  }
  const dialog = document.getElementById('dialog');
  dialog.className = 'wide agents';
  const draw = (id) => {
    const role = ROLES[id];
    dialog.replaceChildren(
      h('div', { class: 'row' }, h('h2', {}, '에이전트 설정'), h('button', { type: 'button', onclick: () => dialog.close() }, '닫기')),
      h('nav', { class: 'agent-tabs', 'aria-label': '에이전트' }, AGENTS.map((agent) =>
        h('button', { type: 'button', 'aria-current': agent === id ? 'true' : undefined, onclick: () => { draw(agent); dialog.querySelector('[aria-current]').focus(); } }, portrait(agent), ROLES[agent].name,
          h('span', { class: 'muted' }, data.models[agent] ? [shortName(data.models[agent]), data.efforts[agent] && ` · ${EFFORTS[data.efforts[agent]] ?? data.efforts[agent]}`] : '앱이 직접')))),
      h('div', { class: 'agent-body', tabIndex: 0 },
        h('h3', {}, `${role.name} 에이전트`),
        h('p', {}, ABOUT[id]),
        data.models[id] && choices(id, data, (name) => { draw(id); dialog.querySelector(`[data-choice='${name}']`).focus(); }),
        data.models[id] && demo && h('p', { class: 'muted' }, '여기서 고른 값은 실제 티켓을 처리할 때 쓰입니다. 연습 모드는 가짜 Claude라 달라지지 않습니다.'),
        content(id, data, (guides) => {
          const top = dialog.querySelector('.agent-body').scrollTop;
          Object.assign(data, guides);
          draw(id);
          dialog.querySelector('.agent-body').scrollTop = top;
        }),
        !['verify', 'commit'].includes(id) && h('p', { class: 'muted' }, '"고치기" 버튼이 없는 파일은 데스크 크루 밖에서도 쓰는 규칙이라 여기서는 보기만 합니다.')),
    );
  };
  draw(AGENTS.includes(first) ? first : 'analyze');
  dialog.showModal();
}
