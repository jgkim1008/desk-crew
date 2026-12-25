import { h } from './dom.js';

/** Claude Code 프롬프트 라이브러리의 요령을 이 앱에 맞춰 쓴 예시 문장 */
export const LIBRARY = 'https://code.claude.com/docs/ko/prompt-library';

export const REPLAN = [
  ['예외 상황 넣기', '값이 비었을 때, 오류가 났을 때, 권한이 없을 때를 하나씩 따져 보고 어떻게 처리할지 계획에 넣어 주세요.'],
  ['기존 방식 따르기', '비슷한 기능이 이미 있는지 찾아서 그 방식에 맞춘 계획으로 바꿔 주세요. 참고한 파일도 적어 주세요.'],
  ['영향 확인', '바꾸려는 코드를 쓰는 곳을 모두 찾아, 깨질 수 있는 곳과 대책을 적어 주세요.'],
  ['범위 줄이기', '티켓에 꼭 필요한 파일만 남기고 바꾸는 범위를 줄여 주세요.'],
];

export const REVISE = [
  ['오류 고치기', '아래 오류의 원인을 찾아 고쳐 주세요. 오류를 숨기거나 테스트를 약하게 만들지 마세요.\n\n[오류 내용]\n'],
  ['화면이 다를 때', '화면이 기대와 다릅니다.\n- 보는 방법: \n- 기대한 모습: \n- 실제 모습: '],
  ['기존 방식 따르기', '비슷한 기존 코드를 찾아 이름과 구조를 그 방식에 맞춰 주세요. 동작은 바꾸지 마세요.'],
];

export const TALK = [
  ['바뀐 내용 설명 듣기', '이번에 바뀐 내용을 이 코드를 처음 보는 사람에게 설명하듯 짧게 알려주세요.'],
  ['빠진 경우 찾기', '이번 변경에서 빠뜨린 예외 상황이 있는지 찾아 주세요. 아직 고치지는 마세요.'],
  ['테스트까지 돌리기', '이번 변경과 관련된 테스트를 돌리고, 실패하면 원인을 찾아 고쳐 주세요.'],
];

export const TALK_PLAN = [
  ['다른 방법 묻기', '이 계획에서 가장 위험한 부분을 짚고, 더 단순한 다른 방법이 있으면 장단점과 함께 알려주세요.'],
  ['코드 흐름 설명 듣기', '이 티켓과 관련된 코드가 지금 어떤 순서로 동작하는지 파일 이름과 함께 짧게 설명해 주세요.'],
];

/** 예시 문장 버튼. 누르면 pick에 문장을 넘긴다. */
export const examples = (label, list, pick) =>
  h('div', { class: 'examples' }, h('span', { class: 'muted' }, label),
    list.map(([name, text]) => h('button', { type: 'button', title: text, onclick: () => pick(text) }, name)));

/** 쓰던 글은 지우지 않고 아래에 덧붙인다. */
export function fill(area) {
  return (text) => {
    area.value = area.value.trim() ? `${area.value.trimEnd()}\n\n${text}` : text;
    area.rows = Math.max(area.rows, Math.min(area.value.split('\n').length + 1, 12));
    area.dispatchEvent(new Event('input'));
    area.focus();
    area.setSelectionRange(area.value.length, area.value.length);
  };
}
