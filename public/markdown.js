import { h } from './dom.js';

/** `코드`와 **굵은 글씨**만 꾸민다. 나머지는 글자 그대로 둔다. */
const inline = (text) => text.split(/(`[^`]+`|\*\*[^*]+\*\*)/).map((part) =>
  part.length > 2 && part.startsWith('`') ? h('code', {}, part.slice(1, -1))
    : part.length > 4 && part.startsWith('**') ? h('strong', {}, part.slice(2, -2)) : part);

/** 규칙 파일을 읽기 좋게 보여준다. HTML은 해석하지 않고 글자로 둔다. */
export function markdown(source) {
  const lines = source.split('\n');
  const blocks = [];
  const take = (test) => {
    const taken = [];
    while (lines.length && test(lines[0])) taken.push(lines.shift());
    return taken;
  };
  while (lines.length) {
    const line = lines[0];
    const heading = line.match(/^(#{1,6})\s+(.*)/);
    const fence = line.match(/^\s*(`{3,}|~{3,})/)?.[1];
    if (!line.trim()) lines.shift();
    else if (fence) {
      lines.shift();
      blocks.push(h('pre', {}, take((next) => !next.trim().startsWith(fence)).join('\n')));
      lines.shift();
    } else if (heading) {
      lines.shift();
      blocks.push(h(`h${Math.min(6, heading[1].length + 2)}`, {}, inline(heading[2])));
    } else if (/^\s*\|/.test(line)) {
      const rows = take((next) => /^\s*\|/.test(next)).filter((row) => !/^[\s|:-]+$/.test(row));
      const cells = (row) => row.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((cell) => inline(cell.trim()));
      const [head = '', ...rest] = rows;
      blocks.push(h('div', { class: 'table' }, h('table', {},
        h('thead', {}, h('tr', {}, cells(head).map((cell) => h('th', {}, cell)))),
        h('tbody', {}, rest.map((row) => h('tr', {}, cells(row).map((cell) => h('td', {}, cell))))))));
    } else if (/^\s*([-*+]|\d+[.)])\s/.test(line)) {
      const items = take((next) => next.trim() && !/^#{1,6}\s/.test(next) && !/^\s*(`{3,}|~{3,}|\|)/.test(next));
      blocks.push(h('div', { class: 'list' }, items.map((item) => {
        const [, space, mark, text] = item.match(/^(\s*)(?:([-*+]|\d+[.)])\s+)?(.*)/);
        const depth = Math.min(4, Math.floor(space.replaceAll('\t', '  ').length / 2));
        return h('p', { 'data-depth': depth, 'data-mark': mark ? (/\d/.test(mark) ? mark : '•') : '' }, h('span', {}, inline(text)));
      })));
    } else {
      const text = take((next) => next.trim() && !/^#{1,6}\s/.test(next) && !/^\s*(`{3,}|~{3,}|\||[-*+]\s|\d+[.)]\s)/.test(next));
      // 어떤 조건에도 맞지 않는 줄에서 멈추지 않게 한 줄은 반드시 넘긴다.
      blocks.push(h('p', {}, inline((text.length ? text : [lines.shift()]).join('\n'))));
    }
  }
  return h('div', { class: 'markdown' }, blocks);
}
