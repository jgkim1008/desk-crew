import { api, h } from './dom.js';

/** 자주 쓰는 명령어의 쉬운 설명. 없는 것은 Claude Code가 준 설명을 그대로 보여준다. */
const KOREAN = {
  context: '이 대화가 얼마나 찼는지 봅니다',
  usage: 'Claude 사용량을 봅니다',
  compact: '긴 대화를 요약해 줄입니다',
  recap: '지금까지 한 일을 한 줄로 정리합니다',
  'code-review': '바뀐 코드에서 버그를 찾습니다',
  simplify: '바뀐 코드를 더 간단하게 정리합니다',
  'security-review': '바뀐 코드에서 보안 문제를 찾습니다',
  verify: '바뀐 코드가 제대로 되는지 돌려 봅니다',
  run: '이 폴더의 앱을 켜 봅니다',
  init: '이 폴더의 CLAUDE.md를 만듭니다',
  goal: '목표를 이룰 때까지 계속 일합니다',
  doctor: 'Claude Code 설정에 문제가 있는지 봅니다',
  insights: 'Claude Code를 어떻게 쓰고 있는지 정리합니다',
  'skill-doctor': '쓰지 않는 스킬이 있는지 봅니다',
  'claude-api': 'Claude API를 쓰는 코드를 만들거나 고칩니다',
  dataviz: '차트와 대시보드를 보기 좋게 만듭니다',
  docx: 'Word 문서를 다룹니다',
  xlsx: '엑셀 파일을 다룹니다',
  pptx: '파워포인트 파일을 다룹니다',
  pdf: 'PDF 파일을 다룹니다',
  'superpowers:brainstorming': '만들기 전에 생각을 함께 정리합니다',
  'superpowers:writing-plans': '구현 계획을 자세히 씁니다',
  'superpowers:systematic-debugging': '버그의 원인을 차근차근 찾습니다',
  'superpowers:test-driven-development': '테스트를 먼저 쓰고 만듭니다',
  'andrej-karpathy-skills:karpathy-guidelines': '꼭 필요한 만큼만 고치게 합니다',
};
/** 명령어 대신 화면에서 하는 일 */
const BY_SCREEN = [
  { name: 'model', aliases: [], description: '단계마다 쓸 모델을 고릅니다' },
  { name: 'effort', aliases: [], description: '단계마다 얼마나 깊이 생각할지 고릅니다' },
  { name: 'clear', aliases: ['new', 'reset'], description: '새 대화를 시작합니다' },
];
const FIRST = Object.keys(KOREAN);
const rank = ({ name }) => (FIRST.includes(name) ? FIRST.indexOf(name) : FIRST.length);

/**
 * 입력칸에 "/"를 적으면 쓸 수 있는 명령어를 보여준다.
 * where는 어느 폴더의 명령어인지, screen은 명령어 대신 화면에서 할 일을 정한다.
 */
export function mountCommands(input, box, { where, screen }) {
  let shown = [];
  let at = 0;
  let list = { key: '', commands: undefined, problem: '' };

  const close = () => {
    shown = [];
    box.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
  };

  async function load(key, place) {
    list = { key, commands: undefined, problem: '' };
    try {
      const commands = await api('commands', place);
      if (list.key === key) list.commands = [...BY_SCREEN, ...commands].sort((a, b) => rank(a) - rank(b));
    } catch (error) {
      // 다음에 다시 적으면 새로 묻는다.
      if (list.key === key) list = { key: '', problem: error.message };
    }
    draw();
  }

  function pick(command) {
    close();
    if (BY_SCREEN.some(({ name }) => name === command.name)) {
      input.value = '';
      return screen[command.name]();
    }
    input.value = `/${command.name} `;
    input.focus();
    input.dispatchEvent(new Event('input'));
  }

  function draw() {
    const word = input.value.match(/^\/([\w:.-]*)$/)?.[1].toLowerCase();
    if (word === undefined || document.activeElement !== input) return close();
    const place = where();
    if (!place) return close();
    const key = JSON.stringify(place);
    if (list.key !== key && !list.problem) return void load(key, place);
    const found = (list.commands ?? []).filter(({ name, aliases }) => [name, ...aliases].some((text) => text.toLowerCase().includes(word)));
    // 앞글자가 맞는 것을 먼저 보여준다.
    const starts = ({ name, aliases }) => [name, ...aliases].some((text) => text.toLowerCase().startsWith(word));
    shown = [...found.filter(starts), ...found.filter((command) => !starts(command))];
    at = Math.min(at, Math.max(0, shown.length - 1));
    const empty = list.problem || (list.commands ? '맞는 명령어가 없습니다.' : '명령어를 불러오는 중입니다.');
    list.problem = '';
    box.replaceChildren(...(shown.length ? shown.map((command, index) => {
      const text = KOREAN[command.name] ?? command.description;
      return h('div', { id: `command-${index}`, class: 'command', role: 'option', 'aria-selected': String(index === at), title: text, onmousedown: (event) => { event.preventDefault(); pick(command); } },
        h('span', { class: 'key' }, `/${command.name}`), command.hint && h('span', { class: 'command-hint' }, command.hint), h('span', { class: 'muted' }, text));
    }) : [h('p', { class: 'empty' }, empty)]));
    box.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    if (shown.length) input.setAttribute('aria-activedescendant', `command-${at}`);
    box.children[at]?.scrollIntoView({ block: 'nearest' });
  }

  input.addEventListener('input', () => { at = 0; draw(); });
  input.addEventListener('focus', draw);
  input.addEventListener('blur', close);

  /** 목록이 열려 있을 때 쓰는 키. 처리했으면 true */
  return (event) => {
    if (box.hidden || event.isComposing) return false;
    if (event.key === 'Escape') close();
    else if (!shown.length) return false;
    else if (event.key === 'ArrowDown') { at = (at + 1) % shown.length; draw(); }
    else if (event.key === 'ArrowUp') { at = (at + shown.length - 1) % shown.length; draw(); }
    else if (event.key === 'Enter' || event.key === 'Tab') {
      // 이름을 끝까지 적었으면 Enter로 바로 보낸다.
      const whole = shown.find(({ name, aliases }) => [name, ...aliases].includes(input.value.slice(1)));
      if (event.key === 'Enter' && whole && !BY_SCREEN.includes(whole)) { close(); return false; }
      pick(whole ?? shown[at]);
    } else return false;
    event.preventDefault();
    return true;
  };
}
