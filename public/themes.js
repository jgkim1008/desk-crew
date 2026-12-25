import { h } from './dom.js';
import { showTheme } from './diorama.js';
import { SCENES } from './scenes/index.js';

const KEY = 'theme';

export const themeName = (id) => SCENES[id].name;

/** 이 브라우저에서 마지막으로 고른 테마 */
export function savedTheme() {
  const id = localStorage.getItem(KEY);
  return Object.hasOwn(SCENES, id ?? '') ? id : Object.keys(SCENES)[0];
}

export function openThemes(onChange) {
  const dialog = document.getElementById('dialog');
  dialog.className = 'wide';
  const cards = Object.entries(SCENES).map(([id, scene]) => h('button', {
    type: 'button',
    class: 'theme-card',
    'aria-pressed': String(id === savedTheme()),
    onclick: (event) => {
      if (id !== savedTheme()) {
        localStorage.setItem(KEY, id);
        showTheme(id);
        onChange(id);
      }
      for (const card of cards) card.setAttribute('aria-pressed', String(card === event.currentTarget));
    },
  }, h('img', { src: scene.picture('summer'), alt: '' }), h('strong', {}, scene.name)));
  dialog.replaceChildren(
    h('h2', {}, '테마'),
    h('p', {}, '화면의 배경과 캐릭터가 바뀝니다. 하던 작업에는 영향이 없습니다. 계절과 날씨는 어느 테마에서나 함께 바뀝니다.'),
    h('div', { class: 'themes' }, cards),
    h('div', { class: 'actions' }, h('button', { type: 'button', onclick: () => dialog.close() }, '닫기')),
  );
  dialog.showModal();
}
