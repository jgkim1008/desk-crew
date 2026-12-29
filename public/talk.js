import { oldTakes } from './compare.js';
import { api, h } from './dom.js';
import { markdown } from './markdown.js';

const FIRST = 20;
/** 지금 보여주는, Claude Code에서 나눈 대화. 늦게 온 답이 다른 대화 위에 그려지지 않게 id를 함께 둔다. */
let past = { id: '', turns: [] };

export const day = (at) => (at ? new Date(at).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '');

/** 내가 한 말과 Claude의 답 한 마디 */
export const turnView = (turn) =>
  h('article', { class: 'turn' }, h('p', { class: 'turn-ask', title: day(turn.at) }, turn.ask), turn.answer && markdown(turn.answer), turn.takes?.length > 0 && oldTakes(turn));

export function clearPast(id = '') {
  past = { id, turns: [], loading: Boolean(id) };
}

/** 마지막 몇 마디를 읽는다. 그 사이 다른 대화를 열었으면 false다. */
export async function loadPast(id, count = FIRST) {
  try {
    const found = await api(`sessions/${id}/${count}`);
    if (past.id !== id) return false;
    past = { id, count, ...found };
  } catch (error) {
    if (past.id !== id) return false;
    past = { ...past, loading: false, problem: error.message };
  }
  return true;
}

export const loadMore = () => loadPast(past.id, past.count * 5);

/**
 * Claude Code에서 한 말과 데스크 크루에서 한 말(own)을 시간순으로 한 대화처럼 그린다.
 * own의 마지막 마디는 진행 상황과 함께 따로 그리므로, 그보다 앞선 것은 above에 뒤의 것은 below에 둔다.
 */
export function drawPast(above, below, own, onMore) {
  const { turns, more, loading, problem } = past;
  const last = own.at(-1)?.at ?? '\uffff';
  // 아직 불러오지 않은 앞부분보다 오래된 말은 "더 보기"로 그 자리까지 불러온 뒤에 보여준다.
  const earlier = own.slice(0, -1).filter(({ at }) => !more || at >= turns[0].at);
  const all = [...turns, ...earlier].sort((a, b) => a.at.localeCompare(b.at));
  const button = more && h('button', { type: 'button', class: 'quiet', onclick: onMore }, '이전 대화 더 보기');
  const gap = more && turns[0].at > last;
  const fill = (root, ...items) => root.replaceChildren(...items.flat().filter(Boolean));
  fill(above,
    loading && h('p', { class: 'muted' }, '지난 대화를 불러오는 중입니다.'), problem && h('p', { class: 'problem' }, problem),
    !gap && button, all.filter(({ at }) => at <= last).map(turnView),
    !loading && !problem && !all.length && !own.length && h('p', { class: 'muted' }, '보여줄 대화가 없습니다.'));
  fill(below, gap && button, all.filter(({ at }) => at > last).map(turnView));
}
