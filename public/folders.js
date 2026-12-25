import { api, h, toast } from './dom.js';

/** 폴더 고르기 창. 고르면 onChange에 새 상태를 넘긴다. */
export function openFolders(folders, onChange) {
  const dialog = document.getElementById('dialog');
  dialog.className = 'wide folders';
  const choose = async (path) => {
    try {
      onChange(await api('folders/choose', { path }));
      dialog.close();
    } catch (error) {
      toast(error.message);
    }
  };
  const draw = async (path) => {
    let data;
    try {
      data = await api('folders/list', { path });
    } catch (error) {
      return toast(error.message);
    }
    dialog.replaceChildren(...[
      h('div', { class: 'row' }, h('h2', {}, '작업할 폴더 고르기'), h('button', { type: 'button', class: 'quiet', onclick: () => dialog.close() }, '닫기')),
      h('p', { class: 'muted' }, '고른 폴더 안의 파일을 모두 읽고, 계획을 승인하면 원본을 바로 고칩니다. 고치기 전 내용은 따로 보관해 되돌릴 수 있습니다. 비밀번호나 키가 든 .env, 인증서 파일은 읽지 않습니다.'),
      folders.recent.length && h('div', { class: 'examples' }, h('span', { class: 'muted' }, '최근'),
        folders.recent.map((item) => h('button', { type: 'button', title: item.short, onclick: () => choose(item.path) }, item.name))),
      h('div', { class: 'row folder-at' },
        h('button', { type: 'button', disabled: !data.parent, onclick: () => draw(data.parent) }, '위로'),
        h('code', {}, data.short)),
      h('ul', { class: 'folder-list' }, data.folders.length ? data.folders.map((item) =>
        h('li', {}, h('button', { type: 'button', onclick: () => draw(item.path) }, h('span', {}, item.name), item.git && h('span', { class: 'tag' }, 'git'))))
        : h('li', { class: 'empty' }, '안에 다른 폴더가 없습니다.')),
      h('div', { class: 'actions' },
        h('button', { type: 'button', class: 'primary', disabled: Boolean(data.problem), onclick: () => choose(data.path) }, '이 폴더에서 작업'),
        folders.current && h('button', { type: 'button', class: 'quiet', onclick: () => choose('') }, '폴더 선택 해제'),
        data.problem && h('span', { class: 'muted' }, data.problem)),
    ].filter(Boolean));
  };
  draw('').then(() => dialog.open || dialog.showModal());
}
