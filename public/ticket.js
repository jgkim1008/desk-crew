import { api, h } from './dom.js';
import { day } from './talk.js';

/** 한 번 읽은 티켓. 다시 열면 바로 보여주고, 그 사이 바뀐 내용은 받아서 고쳐 그린다. */
const read = new Map();
let shown;

/** 연관된 티켓을 번호, 상태, 제목, 앞부분만 간단히 보여준다. */
export function drawCards(root, keys, openTicket) {
  if (shown === keys.join()) return;
  shown = keys.join();
  root.replaceChildren(...(keys.length ? keys.map((key) => card(key, openTicket)) : [h('p', { class: 'empty' }, '연관된 Jira가 없습니다.')]));
}

function card(key, openTicket) {
  const box = h('article', { class: 'jira' });
  const draw = (ticket, problem = '') => box.replaceChildren(
    h('div', { class: 'item-top' },
      h('button', { type: 'button', class: 'key link', title: '이 티켓으로 나눈 대화 모두 보기', onclick: () => openTicket(key) }, key),
      ticket && h('span', { class: 'tag' }, ticket.status)),
    ...(ticket ? body(ticket) : [h('p', { class: problem ? 'problem' : 'muted' }, problem || 'Jira에서 읽는 중입니다.')]));
  draw(read.get(key));
  api(`tickets/${key}`).then((ticket) => {
    if (read.get(key)?.updated === ticket.updated) return;
    read.set(key, ticket);
    draw(ticket);
  }).catch((error) => { if (!read.has(key)) draw(undefined, error.message); });
  return box;
}

function body(ticket) {
  const images = ticket.attachments.filter((file) => file.localPath);
  const files = ticket.attachments.filter((file) => !file.localPath);
  const more = [
    images.length > 0 && h('div', { class: 'ticket-images' }, images.map((file) => {
      const src = `/ticket-images/${ticket.key}/${file.localPath.split('/').at(-1)}`;
      return h('a', { href: src, target: '_blank', title: file.name }, h('img', { src, alt: file.name, loading: 'lazy' }));
    })),
    files.length > 0 && h('p', { class: 'muted' }, `다른 첨부: ${files.map((file) => file.name).join(', ')}`),
    ticket.related.length > 0 && h('ul', {}, ticket.related.map((other) => h('li', {}, `${other.relation}: ${other.key} ${other.summary}`))),
    ticket.comments.map((comment) => h('div', { class: 'comment' }, h('p', { class: 'muted' }, `${comment.author} · ${day(comment.created)}`), h('p', { class: 'request' }, comment.body))),
  ].flat().filter(Boolean);
  const text = h('p', { class: 'request brief' }, ticket.description || '내용이 없습니다.');
  return [
    h('h3', {}, ticket.summary),
    text,
    h('details', { ontoggle: ({ target }) => text.classList.toggle('brief', !target.open) },
      h('summary', {}, ticket.comments.length ? `자세히 (댓글 ${ticket.comments.length}개)` : '자세히'), more),
    ticket.url && h('a', { href: ticket.url, target: '_blank', rel: 'noreferrer' }, 'Jira에서 보기'),
  ].filter(Boolean);
}
