import { api, h, toast } from './dom.js';

/** 만드는 중에 창을 닫았다 열어도 이어서 보여준다. */
let making;

/** 설치 파일 창. 앱을 dmg로 만들어 다운로드 폴더에 넣는다. */
export function openInstaller() {
  const dialog = document.getElementById('dialog');
  dialog.className = 'installer';
  const isOpen = () => dialog.open && dialog.classList.contains('installer');
  const make = h('button', { type: 'button', class: 'primary', onclick: () => start() }, '설치 파일 받기');
  const result = h('div', { role: 'status' });

  async function start() {
    make.disabled = true;
    make.textContent = '만드는 중';
    result.replaceChildren(h('p', { class: 'muted' }, '1분쯤 걸릴 수 있습니다. 창을 닫아도 계속 만듭니다.'));
    making ??= api('installer', {}).finally(() => { making = undefined; });
    try {
      const { file, size } = await making;
      if (!isOpen()) return toast(`설치 파일을 만들었습니다: ${file}`);
      result.replaceChildren(h('p', { class: 'success' }, `만들었습니다. ${file} (${Math.round(size / 1e6)}MB)`));
    } catch (error) {
      if (!isOpen()) return toast(error.message);
      result.replaceChildren(h('p', { class: 'problem' }, error.message));
    }
    make.disabled = false;
    make.textContent = '다시 만들기';
  }

  dialog.replaceChildren(
    h('h2', {}, '설치 파일'),
    h('p', {}, '데스크 크루를 Mac에 설치하는 dmg 파일을 만들어 다운로드 폴더에 넣습니다. 터미널 없이 앱처럼 열 수 있습니다.'),
    h('ol', { class: 'steps-list' },
      h('li', {}, '받은 파일을 열고 데스크 크루를 Applications 폴더로 끌어다 놓습니다.'),
      h('li', {}, '처음 열 때 막히면 시스템 설정 → 개인정보 보호 및 보안에서 ', h('strong', {}, '그래도 열기'), '를 누릅니다.')),
    h('p', { class: 'muted' }, '대화, Jira 토큰, 저장소 목록은 들어가지 않습니다. 에이전트 지침은 이 앱에 있는 그대로 들어갑니다. 설치하는 Mac에도 Claude Code 로그인이 필요합니다.'),
    result,
    h('div', { class: 'actions' }, make, h('button', { type: 'button', onclick: () => dialog.close() }, '닫기')),
  );
  dialog.showModal();
  if (making) start();
}
