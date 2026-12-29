import { api, h, toast } from './dom.js';
import { markdown } from './markdown.js';
import { examples, fill, LIBRARY, REPLAN, REVISE, TALK, TALK_PLAN } from './examples.js';
import { day, turnView } from './talk.js';
import { takesView } from './compare.js';
import { adviceBody, adviceTitle, openAdvise } from './advise.js';
import { JOBS } from './crew.js';

const STAGES = [['analyze', '분석'], ['plan', '계획'], ['implement', '구현'], ['verify', '검증'], ['review', '리뷰'], ['commit', '커밋']];
const KIND = { code: '코드 수정', sql: 'SQL 작성', both: '코드 수정과 SQL', investigate: '조사', not_dev: '개발 아님' };
const ACTION = { modify: '수정', create: '새 파일', delete: '삭제', rename: '이름 변경' };
const VERDICT = {
  pending: '검증 전', pass: '검증 통과', fail: '검증 실패', none: '검증 없음', baseline_failed: '원래 있던 실패만 남음', unchanged: '바뀐 파일 없음',
};
const SEVERITY = { high: '심각', medium: '보통', low: '가벼움' };

/** 화면을 다시 그려도 쓰던 글과 펼친 상태를 유지한다. */
const drafts = new Map();
const opened = new Set();
let signature = '';

function field(run, name, props) {
  const key = `${run.id}/${name}`;
  return h('textarea', { rows: 3, ...props, value: drafts.get(key) ?? props.value ?? '', oninput: (event) => drafts.set(key, event.target.value) });
}

const draft = (run, name) => (drafts.get(`${run.id}/${name}`) ?? '').trim();
const forget = (run) => { for (const key of [...drafts.keys()]) if (key.startsWith(`${run.id}/`)) drafts.delete(key); };

function fold(run, name, title, content, startOpen = false, style = 'panel') {
  const key = `${run.id}/${name}`;
  const seen = `${key}#seen`;
  if (startOpen && !opened.has(seen)) opened.add(key);
  opened.add(seen);
  const box = h('details', { open: opened.has(key), class: style }, h('summary', {}, title));
  let filled = false;
  const fill = () => {
    if (filled || !box.open) return;
    filled = true;
    box.append(h('div', { class: 'panel-body' }, typeof content === 'function' ? content() : content));
  };
  box.addEventListener('toggle', () => {
    if (box.open) opened.add(key);
    else opened.delete(key);
    fill();
  });
  fill();
  return box;
}

const list = (title, items, tag = 'ul') => items?.length ? [h('h3', {}, title), h(tag, {}, items.map((item) => h('li', {}, item)))] : [];

export async function copy(text, message) {
  await navigator.clipboard.writeText(text);
  toast(message);
}

function stepper(run) {
  // 고른 폴더에서 하는 작업은 저장소를 찾거나 커밋하지 않는다.
  const stages = run.folder ? STAGES.filter(([stage]) => !['analyze', 'commit'].includes(stage)) : STAGES;
  const at = stages.findIndex(([stage]) => stage === run.stage);
  const finished = run.status === 'done' && run.approvedPlanVersion > 0;
  return h('ol', { class: 'steps' }, stages.map(([stage, name], index) => {
    const mark = finished || index < at || (run.status === 'awaiting_approval' && stage === 'plan') ? 'past' : index === at ? 'now' : 'next';
    return h('li', { 'data-mark': mark, 'data-status': index === at ? run.status : undefined, 'aria-current': index === at && !finished ? 'step' : undefined }, stage === 'review' && run.team?.review === false ? '리뷰 생략' : name);
  }));
}

function repoPicker(run, repos) {
  const chosen = new Set((run.analysis?.repos ?? []).map((repo) => repo.id));
  const key = `${run.id}/repos`;
  const picked = drafts.get(key) ?? chosen;
  const value = () => boxes.filter((box) => box.checked).map((box) => box.value);
  const boxes = repos.map((repo) => h('input', { type: 'checkbox', value: repo.id, checked: picked.has(repo.id), onchange: () => drafts.set(key, new Set(value())) }));
  const element = h('fieldset', {}, h('legend', {}, '대상 저장소'), repos.map((repo, index) =>
    h('label', { class: 'check' }, boxes[index], h('span', {}, h('strong', {}, repo.id), ' ', h('span', { class: 'muted' }, repo.description)))));
  return { element, value, changed: () => boxes.some((box) => box.checked !== chosen.has(box.value)) };
}

/** 유동형에서 이번 일에 맞춰 정한 과정. 승인하기 전에 바꿀 수 있다. */
function teamPicker(run) {
  const { team } = run;
  if (!team) return { element: '', value: () => undefined };
  const key = `${run.id}/team-${run.plan.version}`;
  const picked = drafts.get(key) ?? team;
  // 의견을 내는 에이전트는 계획을 쓸 때 이미 일했다.
  const choices = team.choices.filter(({ job }) => job !== 'advise');
  const review = h('input', { type: 'checkbox', checked: picked.review });
  const boxes = choices.map(({ id }) => h('input', { type: 'checkbox', value: id, checked: picked.agents.includes(id) }));
  const value = () => ({ review: review.checked, agents: boxes.filter((box) => box.checked).map((box) => box.value) });
  const change = ({ target }) => {
    // 결과를 검토하는 에이전트는 리뷰할 때 일한다.
    const reviewers = boxes.filter((box, index) => choices[index].job === 'review');
    if (target === review && !review.checked) for (const box of reviewers) box.checked = false;
    if (reviewers.includes(target) && target.checked) review.checked = true;
    drafts.set(key, value());
  };
  const element = h('fieldset', { onchange: change }, h('legend', {}, '이번 일에 거칠 과정 (유동형)'),
    team.reason && h('p', {}, team.reason),
    h('label', { class: 'check' }, review, h('span', {}, h('strong', {}, '리뷰'), h('span', { class: 'muted' }, ' 끄면 검증 명령만 돌리고 끝냅니다. 검증 명령이 없는 파일은 직접 확인해야 합니다.'))),
    choices.map(({ name, job }, index) => h('label', { class: 'check' }, boxes[index], h('span', {}, h('strong', {}, name), h('span', { class: 'muted' }, ` ${JOBS[job][0]}`)))));
  return { element, value };
}

function planBody(run) {
  const { plan } = run;
  const groups = Map.groupBy(plan.changes, (change) => change.repo);
  return [
    h('p', { class: 'lead' }, plan.summary),
    h('div', { class: 'columns' },
      h('div', {}, list('확인한 사실', plan.confirmedFacts)),
      h('div', {}, list('추정 (확인하지 못함)', plan.assumptions), list('위험', plan.risks))),
    list('읽지 못한 자료', [...new Set([...run.unreadable, ...plan.unreadable])]),
    groups.size ? h('h3', {}, '바꿀 파일') : '',
    [...groups].map(([repo, changes]) => h('div', { class: 'files' }, h('h4', {}, repo), h('ul', {}, changes.map((change) =>
      h('li', {}, h('span', { class: 'tag', 'data-action': change.action }, ACTION[change.action]), h('code', {}, change.to ? `${change.path} → ${change.to}` : change.path),
        change.runsCode && h('span', { class: 'tag warn', title: '설치나 테스트 때 실행되는 파일입니다' }, '실행에 영향'), h('span', { class: 'why' }, change.why)))))),
    list('작업 순서', plan.steps, 'ol'),
    list('확인 방법', plan.verification),
    list('저장소 규칙이 요구하는 일', plan.ruleObligations),
    plan.queryPerformance && !/^해당 없음/.test(plan.queryPerformance) ? list('쿼리 성능 (목표 0.5초)', [plan.queryPerformance]) : '',
    plan.deployOrder.length > 1 ? list('배포 순서', plan.deployOrder) : '',
  ];
}

function existingBranchWarning(run) {
  const found = run.repos.filter((repo) => repo.existingBranches.length && !repo.branch);
  if (!found.length) return '';
  return h('div', { class: 'notice warn' }, h('strong', {}, '이 티켓의 브랜치가 이미 있습니다.'),
    h('p', {}, '새 브랜치는 최신 기준 브랜치에서 시작하므로 아래 작업은 들어 있지 않습니다. 이어서 할 작업이면 여기서 진행하지 마세요.'),
    h('ul', {}, found.map((repo) => h('li', {}, `${repo.id}: ${repo.existingBranches.join(', ')}`))));
}

/** 계획을 다시 쓰면 같은 번호가 다른 질문일 수 있어 질문의 글로 구분한다. */
const answerKey = (question) => `q-${question.id}-${question.text}`;

/** 계획의 질문 칸에 적은 답 */
export const answersOf = (run) => Object.fromEntries((run.plan?.questions ?? []).map((question) => [question.id, draft(run, answerKey(question))]));

/** 대화 입력칸 위에 보여줄 예시 문장 */
export function hintsFor(run) {
  if (!run?.folder) return [];
  if (run.status === 'awaiting_approval') return REPLAN;
  return run.approvedPlanVersion && ['done', 'failed'].includes(run.status) ? reviseHints(run) : [];
}

function approval(run, { act, ask, repos, demo }) {
  const { plan } = run;
  const picker = run.folder ? { element: '', value: () => [], changed: () => false } : repoPicker(run, repos);
  const answers = () => answersOf(run);
  const team = teamPicker(run);
  const approve = async (ignoreTicketChange = false) => {
    if (picker.changed()) return toast('대상 저장소를 바꿨으면 "다시 계획"을 눌러주세요.');
    const result = await act(`runs/${run.id}/approve`, { planVersion: plan.version, answers: answers(), ignoreTicketChange, team: team.value() });
    if (result?.ticketChanged) {
      const choice = await ask('티켓이 바뀌었습니다', '계획을 쓴 뒤에 Jira 티켓이 수정됐습니다. 바뀐 내용을 반영하려면 다시 계획하세요.', [
        { label: '다시 계획', value: 'replan' }, { label: '그대로 승인', value: 'go', class: 'quiet' },
      ]);
      if (choice === 'replan') await replan('티켓이 바뀌었습니다. 바뀐 내용을 반영해 주세요.');
      if (choice === 'go') await approve(true);
    } else if (result) forget(run);
  };
  const replan = async (fallback = '') => {
    const feedback = draft(run, 'feedback') || fallback;
    if (!feedback && !picker.changed()) return toast('무엇을 바꿀지 적거나 저장소를 바꿔주세요.');
    if (await act(`runs/${run.id}/replan`, { feedback, repos: picker.value(), answers: answers() })) forget(run);
  };
  const advise = () => {
    if (picker.changed()) return toast('대상 저장소를 바꿨으면 "다시 계획"을 눌러주세요.');
    return openAdvise(demo, (models) => act(`runs/${run.id}/advise`, { models, answers: answers() }));
  };
  const advice = run.advice?.version === plan.version ? run.advice : undefined;
  const branches = run.repos.map((repo) => repo.id);
  const wanted = field(run, 'feedback', { placeholder: '예: 모바일 화면도 같이 바꿔주세요' });
  return [
    existingBranchWarning(run),
    fold(run, `plan-${plan.version}`, run.folder ? '계획' : `계획 ${plan.version}차`, planBody(run), true),
    advice && fold(run, `advice-${plan.version}`, adviceTitle(advice), adviceBody(advice), true),
    h('section', { class: 'decision' },
      plan.questions.map((question) => h('label', { class: 'question' },
        h('span', {}, question.text, question.required && h('span', { class: 'tag warn' }, '답 필요')), field(run, answerKey(question), { rows: 2 }))),
      run.folder && run.places?.length > 0 && h('div', { class: 'notice' }, h('strong', {}, '원본을 고칠 곳'), h('ul', {}, run.places.map((place) =>
        h('li', {}, h('code', {}, place.path), ` 지금 브랜치 ${place.branch || '없음'}${place.dirty ? `, 커밋하지 않은 파일 ${place.dirty}개` : ''}`)))),
      team.element,
      h('p', { class: 'muted' }, run.folder ? '승인하면 위 파일의 원본을 바로 고칩니다. 다른 파일은 건드리지 않고, 커밋과 push는 하지 않습니다. 고친 뒤에도 되돌릴 수 있습니다.' : branches.length && ['code', 'both'].includes(run.analysis.kind)
        ? `승인하면 ${branches.join(', ')}에 새 브랜치를 만들고, 검증을 통과하면 로컬 커밋까지 합니다. push는 하지 않습니다.`
        : '승인하면 결과 파일을 만듭니다. SQL은 실행하지 않습니다.'),
      h('div', { class: 'actions' },
        h('button', { type: 'button', class: 'primary', onclick: () => approve() }, '승인하고 구현 시작'),
        h('button', { type: 'button', onclick: advise }, advice ? '다른 AI와 한 번 더 고민' : '다른 AI와 같이 고민'),
        run.folder ? h('span', { class: 'muted' }, '바꾸고 싶은 점은 아래에 적어 보내면 계획을 다시 씁니다.') : discardButton(run, { act, ask })),
      !run.folder && fold(run, 'replan', '계획을 바꾸고 싶어요', () => [
        h('label', {}, h('span', {}, '바꿀 내용'), wanted),
        examples('예시 문장', REPLAN, fill(wanted)),
        picker.element,
        h('button', { type: 'button', onclick: () => replan() }, '다시 계획'),
      ])),
  ];
}

/** 고른 폴더에서 한 작업의 결과 */
function folderResults(run, { act, ask }) {
  if (!run.files?.length) return '';
  const settled = !['queued', 'running'].includes(run.status);
  const failed = run.checks?.some((check) => check.newFailure);
  return h('article', { class: 'repo' },
    h('div', { class: 'row' }, h('h3', {}, `고친 파일 ${run.files.length}개`),
      run.checks?.length ? h('span', { class: 'status', 'data-verdict': failed ? 'fail' : 'pass' }, failed ? '검증 실패' : '새로 생긴 오류 없음') : run.status === 'done' && h('span', { class: 'status', 'data-verdict': 'none' }, '검증 명령 없음')),
    h('div', { class: 'files' }, h('ul', {}, run.files.map((file) => h('li', {}, h('span', { class: 'tag', 'data-action': file.action }, ACTION[file.action]), h('code', {}, file.path))))),
    run.checks?.map((check) => checkRow(run, check, 'folder')),
    settled && h('div', { class: 'actions' }, h('button', { type: 'button', onclick: async () => {
      if (await ask('고치기 전으로 되돌릴까요?', `이 작업이 고친 파일 ${run.files.length}개를 원래 내용으로 바꿉니다. 그 뒤에 직접 고친 파일은 그대로 둡니다.`, [{ label: '되돌리기', value: true, class: 'danger' }])) await act(`runs/${run.id}/undo`, {});
    } }, '고친 내용 되돌리기')));
}

function checkRow(run, check, owner) {
  return fold(run, `check-${owner}-${check.command}`,
    [h('span', { 'data-result': check.current }, check.current === 'pass' ? '통과' : check.current === 'timeout' ? '시간 초과' : check.newFailure ? '실패' : '원래 실패'), h('code', {}, check.command), h('span', { class: 'muted' }, `${check.seconds}초`)],
    h('pre', {}, check.tail || '(출력 없음)'), false, 'check-result');
}

function discardButton(run, { act, ask }) {
  if (run.folder) {
    return h('button', { type: 'button', class: 'quiet danger', onclick: async () => {
      const kept = run.files?.length ? ` 고친 파일 ${run.files.length}개는 지금 내용 그대로 남고, 지운 뒤에는 여기서 되돌릴 수 없습니다.` : '';
      if (await ask('목록에서 지울까요?', `이 작업을 목록에서 지웁니다.${kept}`, [{ label: '지우기', value: true, class: 'danger' }])) await act(`runs/${run.id}/discard`, {}, '목록에서 지웠습니다.');
    } }, '목록에서 지우기');
  }
  return h('button', { type: 'button', class: 'quiet danger', onclick: async () => {
    // 직접 더한 커밋이 있는 브랜치는 서버가 지우지 않는다.
    const kept = run.repos.filter((repo) => repo.made && repo.commits.some((commit) => !repo.made.includes(commit)));
    const commits = run.repos.filter((repo) => !kept.includes(repo)).flatMap((repo) => repo.commits).length;
    const message = (commits
      ? `이 작업에서 만든 브랜치와 로컬 커밋 ${commits}개를 지웁니다.`
      : '이 작업의 계획과 수정 내용을 지웁니다.') + (kept.length ? ` 직접 커밋한 내용이 있는 브랜치는 남깁니다: ${kept.map((repo) => `${repo.id}의 ${repo.branch}`).join(', ')}.` : '');
    const handed = run.handedOff ? ' Claude Code에서 고치고 커밋하지 않은 내용도 사라집니다.' : '';
    if (await ask('이 작업을 폐기할까요?', `${message}${handed} 되돌릴 수 없습니다.`, [{ label: '폐기', value: true, class: 'danger' }])) await act(`runs/${run.id}/discard`, {}, '폐기했습니다.');
  } }, '폐기');
}

/** 자동 실행이 쓰던 대화를 Claude Code에서 이어간다. */
function continueBox(run, { act }) {
  const folders = !run.repos.length || run.repos.some((repo) => !repo.worktreeRemoved);
  if (!run.continueCommand || !folders) return '';
  const canCheck = !run.folder && run.handedOff && run.approvedPlanVersion > 0 && run.status !== 'awaiting_approval' && run.repos.every((repo) => repo.branch && !repo.worktreeRemoved);
  const hint = run.status === 'awaiting_approval'
    ? '계획을 Claude와 의논할 수 있습니다. 정한 내용은 이 화면에도 적어야 계획에 반영됩니다.'
    : canCheck ? 'Claude Code에서 다 고쳤으면 대화를 멈추고 아래 버튼을 누르세요. 앱이 검증, 리뷰, 로컬 커밋을 합니다.'
      : '이 작업의 폴더와 Claude의 기억을 그대로 이어받아 직접 대화하며 마무리합니다.';
  return h('section', { class: 'decision' },
    h('h3', {}, 'Claude Code에서 이어하기'),
    h('p', { class: 'muted' }, hint),
    h('div', { class: 'actions' },
      canCheck && h('button', { type: 'button', class: 'primary', onclick: () => act(`runs/${run.id}/recheck`, {}, '고친 내용을 검증합니다.') }, '고친 내용 검증하고 커밋'),
      h('button', { type: 'button', onclick: async ({ target }) => {
        target.disabled = true;
        target.textContent = '여는 중… (10초쯤 걸립니다)';
        await act(`runs/${run.id}/handoff`, {}, 'Claude 앱에서 대화를 열었습니다.');
        target.disabled = false;
        target.textContent = 'Claude 앱에서 열기';
      } }, 'Claude 앱에서 열기'),
      h('button', { type: 'button', class: 'quiet', onclick: async () => {
        await copy(run.continueCommand, '명령을 복사했습니다. 터미널에 붙여넣으세요.');
        // 터미널에서 고친 내용을 앱이 되돌리지 않게 알린다. 폴더에서 바로 하는 작업은 원래 되돌리지 않는다.
        if (!run.folder) await act(`runs/${run.id}/takeover`, {});
      } }, '터미널 명령 복사')),
    examples('대화에 쓸 문장 복사', run.approvedPlanVersion ? TALK : TALK_PLAN, (text) => copy(text, '문장을 복사했습니다. Claude 앱의 대화창에 붙여넣으세요.')),
    h('a', { href: LIBRARY, target: '_blank', rel: 'noreferrer' }, 'Claude Code 프롬프트 라이브러리 보기'));
}

function reviseHints(run) {
  // 수정 요청을 보내면 지난 리뷰 지적은 지워지므로 문장에 담아 보낸다.
  const findings = run.findings.map((item) => `- ${item.repo}/${item.file}${item.line ? `:${item.line}` : ''} ${item.text}`);
  return findings.length ? [['리뷰 지적 고치기', `리뷰에서 나온 아래 지적을 고쳐 주세요.\n${findings.join('\n')}`], ...REVISE] : REVISE;
}

function reviseBox(run, { act }, hint) {
  // 폴더에서 하는 작업은 아래 입력칸에서 이어서 말한다.
  if (run.folder) return '';
  const area = field(run, 'revise', { placeholder: hint });
  const list = reviseHints(run);
  return h('section', { class: 'decision' },
    h('label', {}, h('span', {}, '수정 요청'), area),
    examples('예시 문장', list, fill(area)),
    h('button', { type: 'button', onclick: async () => {
      if (!draft(run, 'revise')) return toast('무엇을 고칠지 적어주세요.');
      if (await act(`runs/${run.id}/revise`, { feedback: draft(run, 'revise') })) forget(run);
    } }, '수정 요청 보내기'));
}

/** 진행 상황이 바뀔 때마다 다시 받지 않도록 변경 내용이 달라질 때만 새로 그린다. */
let shownDiff = { key: '', box: undefined };

function diffView(run) {
  const key = JSON.stringify([run.id, run.stage, run.status === 'running', run.repos.map((repo) => [repo.commits, repo.changedFiles, repo.verifiedTree, repo.worktreeRemoved]), run.files, run.usage.calls]);
  if (shownDiff.key === key) return shownDiff.box;
  const box = h('div', { class: 'diff' }, h('p', { class: 'muted' }, '불러오는 중'));
  api(`runs/${run.id}/diff`).then(({ diff }) => {
    if (!diff.trim()) return box.replaceChildren(h('p', { class: 'muted' }, '바뀐 코드가 없습니다.'));
    let repo = '';
    const files = [];
    for (const line of diff.split('\n')) {
      if (line.startsWith('# 저장소: ')) repo = line.slice(7);
      else if (line.startsWith('diff --git ')) files.push({ repo, name: line.replace(/^diff --git a\/.* b\//, ''), lines: [] });
      else files.at(-1)?.lines.push(line);
    }
    box.replaceChildren(...files.map(({ repo: owner, name, lines }) => {
      // @@ 앞은 git이 쓰는 머리말이다. 변경 줄이 없는 파일(이름 변경 등)에서만 보여준다.
      const start = lines.findIndex((line) => line.startsWith('@@'));
      const shown = start < 0 ? lines : lines.slice(start);
      const count = (sign) => start < 0 ? 0 : shown.filter((line) => line.startsWith(sign)).length;
      return h('details', { open: files.length <= 6 && lines.length < 400 },
        h('summary', {}, h('span', { class: 'muted' }, `${owner}/`), name, h('span', { class: 'added' }, ` +${count('+')}`), h('span', { class: 'removed' }, ` −${count('-')}`)),
        h('pre', {}, shown.slice(0, 3000).map((line) => h('span', { class: line.startsWith('@@') ? 'hunk' : line.startsWith('+') ? 'added' : line.startsWith('-') ? 'removed' : '' }, `${line}\n`)),
          shown.length > 3000 && '… 너무 길어 여기까지만 보여줍니다'));
    }));
  }).catch((error) => {
    shownDiff.key = '';
    box.replaceChildren(h('p', {}, error.message));
  });
  shownDiff = { key, box };
  return box;
}

function outputView(run) {
  return run.outputs.map((name) => {
    const text = h('pre', {}, '불러오는 중');
    api(`runs/${run.id}/outputs/${encodeURIComponent(name)}`).then((data) => (text.textContent = data.text)).catch((error) => (text.textContent = error.message));
    return h('div', { class: 'output' }, h('div', { class: 'row' }, h('h4', {}, name), h('button', { type: 'button', class: 'quiet', onclick: () => copy(text.textContent, '복사했습니다.') }, '복사')), text);
  });
}

function repoResults(run, context) {
  const { act } = context;
  return run.repos.filter((repo) => repo.changedFiles.length || repo.commits.length).map((repo) => {
    const done = run.status === 'done';
    const uncommitted = done && repo.uncommitted;
    const verdict = repo.verdict === 'none' && repo.noVerifyReason ? `검증 없음: ${repo.noVerifyReason}` : VERDICT[repo.verdict];
    return h('article', { class: 'repo' },
      h('div', { class: 'row' }, h('h3', {}, repo.id), h('span', { class: 'status', 'data-verdict': repo.verdict }, verdict)),
      repo.branch && h('p', {}, h('code', {}, repo.branch), h('span', { class: 'muted' }, ` 파일 ${repo.changedFiles.length}개 · ${repo.commits.length ? `커밋 ${repo.commits.length}개` : '커밋 안 함'}`)),
      uncommitted && h('p', { class: 'notice warn' }, '커밋하지 않은 변경이 있습니다. 내용을 확인하고 커밋해 주세요.'),
      repo.checks.map((check) => checkRow(run, check, repo.id)),
      done && repo.branch && h('div', { class: 'actions' },
        uncommitted && h('button', { type: 'button', class: 'primary', onclick: () => act(`runs/${run.id}/commit`, { repo: repo.id }, '로컬 커밋을 만들었습니다.') }, '이 저장소 커밋'),
        repo.commits.length > 0 && !uncommitted && h('button', { type: 'button', title: repo.checkout, onclick: () => act(`runs/${run.id}/open`, { repo: repo.id }, `원래 폴더에서 ${repo.branch} 브랜치를 열었습니다.`) }, '내 폴더에서 열기'),
        repo.pushCommand && h('button', { type: 'button', onclick: () => copy(repo.pushCommand, 'push 명령을 복사했습니다. 터미널에서 직접 실행하세요.') }, 'push 명령 복사')));
  });
}

function results(run, context) {
  const by = run.reviewers?.length > 1 ? ` (함께 본 AI: ${run.reviewers.join(', ')})` : '';
  const { checkup } = run;
  return [
    checkup && (checkup.items.length > 0 || checkup.failed) && h('section', { class: 'notice checkup' },
      h('h3', {}, checkup.failed ? '검증이 실패한 원인' : `직접 확인해 볼 것 ${checkup.items.length}개`),
      h('p', { class: 'muted' }, checkup.failed ? '검증 에이전트가 찾아 구현 에이전트에게 알려준 내용입니다.' : '검증은 통과했지만 검사로는 확인되지 않은 것입니다. 검증 에이전트가 찾았습니다.'),
      h('p', {}, checkup.summary),
      h('ul', {}, checkup.items.map((item) => h('li', {}, item.path && [h('code', {}, item.path), ' '], item.text)))),
    run.findings.length ? h('section', { class: 'findings' }, h('h3', {}, `리뷰 지적 ${run.findings.length}건${by}`), h('ul', {}, run.findings.map((finding) =>
      h('li', {}, h('span', { class: 'tag', 'data-severity': finding.severity }, SEVERITY[finding.severity]), finding.by && h('span', { class: 'tag' }, finding.by), h('code', {}, `${finding.repo}/${finding.file}${finding.line ? `:${finding.line}` : ''}`), h('p', {}, finding.text)))),
    ) : run.reviewSummary ? h('p', { class: 'notice' }, `리뷰 지적 없음${by}. ${run.reviewSummary}`)
      : run.status === 'done' && run.team?.review === false && (run.files?.length || run.repos.some((repo) => repo.changedFiles.length)) && h('p', { class: 'notice' }, '작은 일로 정해 리뷰 없이 끝냈습니다.'),
    run.outputs.length ? fold(run, 'outputs', `결과 파일 ${run.outputs.length}개 (실행하지 않음)`, () => outputView(run), true) : '',
    repoResults(run, context),
    folderResults(run, context),
    run.files?.length || run.repos.some((repo) => repo.changedFiles.length) ? fold(run, 'diff', '변경 내용', () => diffView(run)) : '',
    run.plan && run.approvedPlanVersion ? fold(run, 'approved', '승인한 계획', () => planBody(run)) : '',
  ];
}

/** 명령어가 파일을 고치거나 명령을 실행하기 전에 허락을 받는다. 무엇을 하는지 줄이지 않고 다 보여준다. */
/** 앞 요청의 버튼을 두 번 눌렀을 때 다음 요청까지 허락하지 않게, 새 요청은 잠깐 뒤에 누를 수 있다. */
const READ_MS = 700;
let shown = { id: '', at: 0 };

function permission(run, { act }) {
  const { id, tool, path, text, why, before, after } = run.asking;
  const title = path ? '이 파일을 고쳐도 될까요?' : { Bash: '이 명령을 실행해도 될까요?', Read: '폴더 밖의 이 파일을 읽어도 될까요?', WebFetch: '이 주소를 열어도 될까요?', WebSearch: '웹에서 이렇게 찾아도 될까요?' }[tool] ?? `${tool} 도구를 써도 될까요?`;
  const lines = (value, sign, name) => (value ? value.replace(/\n$/, '').split('\n').map((line) => h('span', { class: name }, `${sign} ${line}`)) : []);
  const answer = (allow, always = false) => async ({ target }) => {
    for (const button of target.parentElement.children) button.disabled = true;
    if (!(await act(`runs/${run.id}/answer`, { ask: id, allow, always }))) for (const button of target.parentElement.children) button.disabled = false;
  };
  if (shown.id !== id) shown = { id, at: Date.now() };
  const wait = shown.at + READ_MS - Date.now();
  const buttons = [
    h('button', { type: 'button', class: 'primary', onclick: answer(true) }, '허락'),
    h('button', { type: 'button', onclick: answer(false) }, '거절'),
    path && h('button', { type: 'button', class: 'quiet', onclick: answer(true, true) }, '이번 명령어가 끝날 때까지 파일 수정은 모두 허락'),
  ].filter(Boolean);
  if (wait > 0) {
    for (const button of buttons) button.disabled = true;
    setTimeout(() => { for (const button of buttons) button.disabled = false; }, wait);
  }
  return h('section', { class: 'asking', id: 'asking' },
    h('h3', {}, title),
    path && h('p', {}, h('code', {}, path), tool === 'Write' && h('span', { class: 'muted' }, ' 파일 전체를 아래 내용으로 씁니다')),
    h('pre', { tabIndex: 0 }, path ? [...lines(before, '-', 'removed'), ...lines(after, '+', 'added')] : text),
    why && h('p', { class: 'muted' }, path ? why : `Claude의 설명: ${why}`),
    h('div', { class: 'actions' }, buttons));
}

function body(run, context) {
  const { act, repos } = context;
  const resume = h('button', { type: 'button', class: 'primary', onclick: () => act(`runs/${run.id}/resume`, {}) }, run.advising ? '이어서 의견 받기' : run.comparing ? (run.comparing.merge === undefined ? '이어서 답 받기' : '다시 합치기') : '이어서 실행');
  const skip = run.advising && run.plan && h('button', { type: 'button', onclick: () => act(`runs/${run.id}/skip-advice`, {}) }, '의견 없이 계획 보기');
  // 명령어는 계획 없이도 파일을 고친다.
  const worked = run.approvedPlanVersion || run.files?.length;
  switch (run.status) {
    case 'awaiting_approval':
      return approval(run, context);
    case 'queued':
    case 'running':
      return [run.asking && permission(run, context), h('div', { class: 'actions' }, h('button', { type: 'button', onclick: () => act(`runs/${run.id}/cancel`, {}, '중지했습니다.') }, '중지')),
        run.approvedPlanVersion ? results(run, context) : ''];
    case 'needs_attention':
      if (run.folder) {
        return [h('div', { class: 'notice warn' }, h('strong', {}, '더 고쳐야 한다고 한 파일'), h('ul', {}, run.unplannedFiles.map((file) => h('li', {}, h('code', {}, file.slice(file.indexOf('/') + 1)))))),
          h('div', { class: 'actions' }, h('button', { type: 'button', class: 'primary', onclick: () => act(`runs/${run.id}/accept`, {}) }, '이 파일도 허용하고 계속'),
            h('button', { type: 'button', onclick: () => act(`runs/${run.id}/revert`, {}) }, '허용하지 않고 계속')),
          results(run, context)];
      }
      return [h('div', { class: 'notice warn' }, h('strong', {}, '계획에 없던 파일'), h('ul', {}, run.unplannedFiles.map((file) => h('li', {}, h('code', {}, file))))),
        fold(run, 'diff', '변경 내용', () => diffView(run), true),
        h('div', { class: 'actions' }, h('button', { type: 'button', class: 'primary', onclick: () => act(`runs/${run.id}/accept`, {}) }, '이 파일도 허용하고 계속'),
          h('button', { type: 'button', onclick: () => act(`runs/${run.id}/revert`, {}) }, '이 파일만 되돌리고 계속'), discardButton(run, context)),
        reviseBox(run, context, '예: 이 파일 대신 src/config.ts를 고쳐주세요')];
    case 'paused':
    case 'interrupted':
      return [h('div', { class: 'actions' }, resume, skip, !run.folder && discardButton(run, context)), worked ? results(run, context) : ''];
    case 'failed':
      return [h('div', { class: 'actions' }, resume, skip, !run.folder && discardButton(run, context)),
        run.approvedPlanVersion ? reviseBox(run, context, '예: 이 테스트는 기대값을 바꾸는 게 맞습니다') : '', worked ? results(run, context) : ''];
    case 'done': {
      if (run.folder) return worked ? results(run, context) : [];
      if (!run.approvedPlanVersion) {
        const picker = repoPicker(run, repos);
        return [h('section', { class: 'decision' }, h('p', {}, '판단이 틀렸다면 저장소를 골라 계획을 세울 수 있습니다.'), picker.element,
          h('label', {}, h('span', {}, '덧붙일 설명'), field(run, 'feedback', {})),
          h('div', { class: 'actions' }, h('button', { type: 'button', onclick: async () => {
            if (!picker.value().length) return toast('저장소를 골라주세요.');
            if (await act(`runs/${run.id}/replan`, { feedback: draft(run, 'feedback'), repos: picker.value(), answers: {} })) forget(run);
          } }, '계획 세우기'), discardButton(run, context)))];
      }
      const folders = run.repos.some((repo) => !repo.worktreeRemoved);
      return [results(run, context), reviseBox(run, context, 'QA 피드백이나 빌드 오류를 붙여넣으면 같은 브랜치에서 이어서 고칩니다'),
        h('div', { class: 'actions' }, folders && h('button', { type: 'button', class: 'quiet', onclick: () => act(`runs/${run.id}/cleanup`, {}, '작업 폴더를 정리했습니다. 브랜치는 남아 있습니다.') }, '작업 폴더 정리'), discardButton(run, context))];
    }
    default:
      return [];
  }
}

/** 여러 AI에게 물은 마지막 마디. 정하기 전에는 답을 나란히 펼치고, 정한 뒤에는 고른 답만 펼친다. */
function compareView(run, turn, { act }) {
  const settled = !['queued', 'running'].includes(run.status);
  const takes = turn.takes ?? [];
  const waiting = run.status === 'running' ? (run.comparing?.models ?? []).filter((model) => !takes.some((take) => take.model === model)) : [];
  const pick = (model) => act(`runs/${run.id}/pick`, { model });
  const cards = () => takesView(turn, { waiting, onPick: settled && pick });
  const wish = field(run, 'merge', { rows: 1, placeholder: '예: 첫 번째 답을 중심으로 (안 적어도 됩니다)' });
  const merge = settled && takes.filter((take) => !take.problem && take.model !== 'merged').length > 1 && h('div', { class: 'merge' },
    h('label', {}, h('span', {}, '어떻게 합칠까요?'), wish),
    h('button', { type: 'button', onclick: async ({ target }) => {
      target.disabled = true;
      if (await act(`runs/${run.id}/merge`, { text: draft(run, 'merge') })) drafts.delete(`${run.id}/merge`);
      else target.disabled = false;
    } }, '하나로 합치기'));
  const chosen = turn.picked && takes.find((take) => take.model === turn.picked);
  return h('article', { class: 'turn' }, h('p', { class: 'turn-ask', title: day(turn.at) }, turn.ask),
    chosen ? [h('p', { class: 'muted' }, `${chosen.name}${chosen.model === 'merged' ? '으' : '의 답으'}로 정했습니다.`), markdown(turn.answer), fold(run, `takes-${turn.at}`, '받은 답 모두 보기', () => [cards(), merge])]
      : [cards(), merge]);
}

/** 고른 작업의 대화와 진행 상황. 이어받기와 지우기는 옆 칸(about)에 둔다. */
export function renderDetail(root, about, run, context) {
  const { updatedAt, usage, ...visible } = run;
  const next = JSON.stringify(visible);
  if (next === signature) return false;
  signature = next;
  const resumeAt = run.resumeAt ? ` ${new Date(run.resumeAt).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' })} 이후에 이어서 실행하세요.` : '';
  const waiting = ['queued', 'running'].includes(run.status);
  const talk = run.folder ? run.talk ?? [{ at: run.createdAt, ask: run.request ?? `${run.ticket.key} 티켓을 처리해 주세요.`, answer: run.answer }] : [];
  // 계획은 아래에 자세히 나오므로 답에는 요약을 되풀이하지 않는다.
  const last = run.status === 'awaiting_approval' ? talk.slice(-1).map((turn) => ({ ...turn, answer: '' })) : talk.slice(-1);
  // 지난 대화를 이어 쓰면 앞의 말은 그 대화와 시간순으로 섞어 따로 그린다.
  const comparing = run.comparing || talk.at(-1)?.takes?.length > 0;
  const turns = [...(run.from ? [] : talk.slice(0, -1)).map(turnView), ...last.map((turn) => (comparing ? compareView(run, turn, context) : turnView(turn)))];
  root.replaceChildren(...[
    turns,
    (!run.folder || (run.plan?.changes.length > 0 && !run.command && !comparing)) && stepper(run),
    !(run.status === 'done' && run.answer) && h('p', { class: 'message', 'data-status': run.status }, run.message + resumeAt),
    waiting && h('p', { id: 'live', class: 'muted' }),
    run.notes.length > 0 && run.status !== 'discarded' && h('div', { class: 'notice' }, h('strong', {}, '알아둘 점'), h('ul', {}, run.notes.map((note) => h('li', {}, note)))),
    body(run, context),
  ].flat(Infinity).filter(Boolean));
  about.replaceChildren(...[
    h('p', { class: 'muted' }, [run.folderShort, !run.folder && run.analysis && KIND[run.analysis.kind], run.fixAttempts && `자동 수정 ${run.fixAttempts}번`, usage.calls && `AI 호출 ${usage.calls}번`].filter(Boolean).join(' · ')),
    run.from && h('p', { class: 'muted' }, 'Claude 앱에서 한 말과 여기서 한 말을 함께 보여줍니다. 여기서 한 말은 Claude 앱의 원래 대화에는 나오지 않습니다.'),
    !waiting && run.status !== 'discarded' && continueBox(run, context),
    !waiting && run.folder && run.status !== 'discarded' && discardButton(run, context),
  ].filter(Boolean));
  return true;
}

/** 다른 화면을 그렸으면 다음에는 처음부터 다시 그린다. */
export const forgetDetail = () => { signature = ''; };
