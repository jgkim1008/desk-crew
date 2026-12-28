import { api, h, toast } from './dom.js';
import { openSetup } from './setup.js';

const TOKEN_PAGE = 'https://id.atlassian.com/manage-profile/security/api-tokens';

const mark = (ok, good, bad) => h('span', { class: 'status', 'data-status': ok ? 'done' : 'paused' }, ok ? good : bad);

/** 연결 창. 저장에 성공하면 onChange를 부른다. */
export function openConnections(demo, onChange, setup) {
  const dialog = document.getElementById('dialog');
  dialog.className = 'wide connections';
  const close = () => h('button', { type: 'button', class: 'quiet', onclick: () => dialog.close() }, '닫기');

  const draw = (data, message) => {
    const field = (label, name, props, hint) => h('label', { class: 'field' }, h('strong', {}, label), h('input', { name, spellcheck: false, autocomplete: 'off', ...props }), hint && h('span', { class: 'muted' }, hint));
    const problem = h('p', { class: 'problem', role: 'alert', hidden: true });
    const save = h('button', { type: 'submit', class: 'primary' }, '확인하고 저장');
    const submit = async (event) => {
      event.preventDefault();
      const values = Object.fromEntries(new FormData(event.target));
      save.disabled = true;
      save.textContent = 'Jira에 접속해 보는 중';
      problem.hidden = true;
      try {
        const { tickets } = await api('connections/jira', values);
        onChange();
        draw(await api('connections'), `연결했습니다. 내 티켓 ${tickets >= 50 ? '50건 이상' : `${tickets}건`}을 읽었습니다.`);
      } catch (error) {
        problem.textContent = error.message;
        problem.hidden = false;
        save.disabled = false;
        save.textContent = '확인하고 저장';
      }
    };
    const openReal = async (event) => {
      event.target.disabled = true;
      try {
        const { url } = await api('connections/real', {});
        location.href = url.replace('127.0.0.1', location.hostname);
      } catch (error) {
        toast(error.message);
        event.target.disabled = false;
      }
    };

    dialog.replaceChildren(
      h('h2', {}, '연결'),
      h('section', { class: 'link-card' },
        h('div', { class: 'row' }, h('h3', {}, 'Jira'), mark(data.jira.ready, '연결됨', '연결 필요')),
        message && h('p', { class: 'success', role: 'status' }, message),
        demo && data.jira.ready && h('div', { class: 'actions' }, h('button', { type: 'button', class: 'primary', onclick: openReal }, '실제 티켓으로 열기'), h('span', { class: 'muted' }, '지금은 연습 모드입니다. 실제 저장소로 일하는 화면을 엽니다.')),
        h('details', { open: !data.jira.ready },
          h('summary', {}, data.jira.ready ? '연결 정보 바꾸기' : '연결하기'),
          h('form', { onsubmit: submit },
            h('ol', { class: 'steps-list' },
              h('li', {}, h('a', { href: TOKEN_PAGE, target: '_blank', rel: 'noopener noreferrer' }, 'Atlassian 토큰 페이지'), '를 열고 ', h('strong', {}, 'Create API token with scopes'), '를 누릅니다.'),
              h('li', {}, 'App은 ', h('strong', {}, 'Jira'), ', Scopes는 ', h('code', {}, 'read:jira-work'), ' 하나만 고릅니다.'),
              h('li', {}, '만든 토큰을 복사해 아래에 붙여넣습니다.')),
            field('이메일', 'email', { type: 'email', required: true, value: data.jira.email }, 'Atlassian에 로그인할 때 쓰는 이메일'),
            field('Jira 주소', 'site', { type: 'text', required: true, value: data.jira.site, placeholder: 'https://회사이름.atlassian.net' }),
            field('API 토큰', 'token', { type: 'password', required: !data.jira.hasToken, placeholder: data.jira.hasToken ? '저장된 토큰을 그대로 쓰려면 비워 두세요' : '' }, '이 Mac의 키체인에만 저장합니다. 티켓을 읽기만 하고 Jira를 고치지 않습니다.'),
            field('Node·Java 경로 파일 (선택)', 'runtimeEnv', { type: 'text', value: data.runtimeEnv }, '검증 명령에 쓸 Node·Java 버전을 정하는 파일입니다. 이 파일을 셸로 읽으니 직접 만든 파일만 적으세요.'),
            problem,
            h('div', { class: 'actions' }, save)))),
      h('section', { class: 'link-card' },
        h('div', { class: 'row' }, h('h3', {}, 'Claude Code'), mark(data.claude.ok, '연결됨', '확인 필요')),
        h('p', {}, data.claude.message),
        // 로그인이 만료돼도 연결됨으로 나올 수 있어, 다시 로그인하는 길을 늘 남겨 둔다.
        h('div', { class: 'actions' }, h('button', { type: 'button', class: data.claude.ok ? '' : 'primary', onclick: () => openSetup(setup, { again: data.claude.ok }) }, data.claude.ok ? '다시 로그인' : data.claude.missing ? '설치하고 로그인하기' : '로그인하기'))),
      h('section', { class: 'link-card' },
        h('div', { class: 'row' }, h('h3', {}, `저장소 ${data.repos.length}개`), mark(!data.reposProblem && data.repos.every((repo) => repo.found), '연결됨', data.reposProblem ? '확인 필요' : '폴더 없음')),
        data.reposProblem && h('p', { class: 'problem' }, `저장소 목록을 읽지 못했습니다. ${data.reposProblem}`),
        h('ul', {}, data.repos.map((repo) => h('li', {}, h('strong', {}, repo.id), ` ${repo.description} `, h('code', {}, repo.path), !repo.found && ' (폴더를 찾지 못했습니다)'))),
        h('p', { class: 'muted' }, h('code', {}, data.reposFile), '에 항목을 넣고 앱을 다시 켜면 추가됩니다.')),
      h('div', { class: 'actions' }, close()),
    );
  };

  dialog.replaceChildren(h('h2', {}, '연결'), h('p', { class: 'muted' }, '연결 상태를 확인하는 중입니다.'), h('div', { class: 'actions' }, close()));
  dialog.showModal();
  api('connections').then((data) => dialog.open && dialog.classList.contains('connections') && draw(data)).catch((error) => {
    dialog.close();
    toast(error.message);
  });
}
