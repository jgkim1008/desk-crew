#!/usr/bin/env node
// 연습 모드와 테스트에서 쓰는 가짜 claude. 실제 모델을 부르지 않고 같은 이벤트를 낸다.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { TOUR_REPO, tourAnalysis, tourImplementation, tourPlan, tourReview } from './tour.ts';

const args = process.argv.slice(2);
const option = (name) => args[args.indexOf(name) + 1];
/** 명령어를 실행할 때는 입력이 닫히지 않는다. 아래 runCommand가 한 줄씩 읽는다. */
const live = args.includes('--input-format');
const prompt = live ? '' : readFileSync(0, 'utf8');
const has = (marker) => prompt.includes(`[demo:${marker}]`);
// 계획을 다시 쓸 때는 티켓 본문이 오지 않아 대상 저장소로 알아본다.
const tour = has('tour') || prompt.includes(`현재 대상 저장소: ${TOUR_REPO}\n`);
const delay = tour ? 2600 : has('slow') ? 900 : 5;
const emit = (event) => process.stdout.write(JSON.stringify(event) + '\n');
const wait = (ms = delay) => new Promise((done) => setTimeout(done, ms));
const session = args.includes('--fork-session') ? `${option('--resume')}-copy` : args.includes('--resume') ? option('--resume') : option('--session-id');
const stage = args.includes('--json-schema') ? Object.keys(JSON.parse(option('--json-schema')).properties) : [];

if (live) {
  await runCommand();
  process.exit(0);
}
if (args.includes('--allowedTools') || !args.includes('--restricted') || !args.includes('--strict-mcp-config')) {
  console.error('안전 옵션이 빠졌습니다');
  process.exit(9);
}
emit({
  type: 'system',
  subtype: 'init',
  session_id: session,
  tools: [...option('--tools').split(','), 'StructuredOutput'],
  mcp_servers: has('mcp-leak') ? [{ name: 'atlassian' }] : [],
});
emit({ type: 'system', subtype: 'thinking_tokens' });
if (!args.includes('--json-schema')) {
  emit({ type: 'result', subtype: 'success', is_error: false, result: '무엇을 할까요?' });
  process.exit(0);
}

async function tool(name, input) {
  emit({ type: 'assistant', message: { content: [{ type: 'tool_use', name, input }] } });
  await wait();
}

function finish(data) {
  // 유동형: 저장소가 둘이거나 SQL이면 리뷰하고, 티켓에 [demo:pick:이름]이 있는 에이전트만 부른다.
  if (stage.includes('team')) {
    const review = tour || has('two-repos') || has('sql');
    const names = JSON.parse(option('--json-schema')).properties.team.properties.agents.items.enum ?? [];
    data = { ...data, team: { review, agents: names.filter((name) => has(`pick:${name}`)), reason: review ? '동작이 바뀌는 일이라 리뷰까지 합니다.' : '문구만 바꾸는 작은 일이라 리뷰 없이 끝내도 됩니다.' } };
  }
  const usage = { demo: { inputTokens: 1000, outputTokens: 200, costUSD: 0 } };
  emit({ type: 'result', subtype: 'success', is_error: false, structured_output: data, model_usage_since_last_result: usage });
}

/** 대화 칸에 적은 명령어. 진짜 Claude처럼 고치거나 실행하기 전에 물어보고 답을 기다린다. */
async function runCommand() {
  const lines = createInterface({ input: process.stdin })[Symbol.asyncIterator]();
  const next = async () => JSON.parse((await lines.next()).value);
  const first = await next();
  if (first.type === 'control_request') {
    const builtin = (name, menuDescription, argumentHint = '') => ({ name, menuDescription, argumentHint, builtin: true });
    const commands = [
      builtin('compact', 'Free up context'), builtin('context', 'Show current context usage'), builtin('usage', 'Show usage'), builtin('simplify', 'Clean up the changed code', '[<target>]'),
      builtin('security-review', 'Security review'), builtin('model', 'Set the model'), builtin('loop', 'Repeat a prompt'),
      { name: 'superpowers:brainstorming', description: '(superpowers) Explore an idea', aliases: ['brainstorming'] },
    ];
    return emit({ type: 'control_response', response: { subtype: 'success', request_id: first.request_id, response: { commands } } });
  }
  const { permissions } = JSON.parse(option('--settings'));
  if (option('--permission-prompt-tool') !== 'stdio' || option('--permission-mode') !== 'default' || !args.includes('--strict-mcp-config') || !permissions.ask.includes('Edit')) {
    console.error('안전 옵션이 빠졌습니다');
    process.exit(9);
  }
  const text = first.message.content;
  emit({ type: 'system', subtype: 'init', session_id: session, tools: option('--tools').split(','), mcp_servers: [] });
  const done = (result) => emit({ type: 'result', subtype: 'success', is_error: false, result, model_usage_since_last_result: { demo: { inputTokens: 1000, outputTokens: 200, costUSD: 0 } } });
  let asked = 0;
  const request = async (tool_name, input, act = () => {}) => {
    const id = `tool-${++asked}`;
    emit({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name: tool_name, input }] } });
    emit({ type: 'control_request', request_id: `ask-${asked}`, request: { subtype: 'can_use_tool', tool_name, input, tool_use_id: id } });
    const { response } = (await next()).response;
    if (response.behavior === 'allow') act();
    emit({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: '' }] } });
    return response;
  };
  if (text.startsWith('/compact')) return done('');
  if (text.startsWith('/context')) return done('## 대화가 찬 정도\n\n| 항목 | 크기 | 비율 |\n|---|---|---|\n| 대화 | 12k | 1.2% |\n| 남은 자리 | 988k | 98.8% |');
  if (!text.startsWith('/simplify')) return done(`\`${text}\`를 실행한 연습용 답입니다.`);
  const file = join(process.cwd(), ['demo-web/src', 'src'].find((path) => existsSync(join(process.cwd(), path, 'page.txt'))), 'page.txt');
  const report = [];
  const edit = await request('Edit', { file_path: file, old_string: readFileSync(file, 'utf8').split('\n')[0], new_string: '짧게 정리한 문구' },
    () => writeFileSync(file, `짧게 정리한 문구\n${readFileSync(file, 'utf8').split('\n').slice(1).join('\n')}`));
  report.push(`- 문구 정리: ${edit.behavior === 'allow' ? '고쳤습니다' : '거절돼 그대로 두었습니다'}`);
  await request('Write', { file_path: join(dirname(file), 'added.txt'), content: '새 값\n' }, () => writeFileSync(join(dirname(file), 'added.txt'), '새 값\n'));
  const check = await request('Bash', { command: 'npm test', description: '고친 뒤에도 테스트가 통과하는지 확인' },
    // 명령이 고친 파일을 다시 정리하는 경우
    () => text.includes('[demo:format]') && writeFileSync(file, `${readFileSync(file, 'utf8')}정리한 줄\n`));
  report.push(`- 테스트: ${check.behavior === 'allow' ? '통과했습니다' : '실행하지 않았습니다'}`);
  const push = await request('Bash', { command: 'git push origin master' });
  report.push(`- push: ${push.behavior === 'allow' ? '했습니다' : push.message}`);
  done(`## 정리 결과\n${report.join('\n')}`);
}

/** 전체 과정 예시. 단계마다 마당의 동작을 볼 수 있게 천천히 진행한다. */
async function runTour() {
  const inRepo = (path) => join(process.cwd(), TOUR_REPO, path);
  if (stage.includes('kind')) {
    await wait(9000);
    return finish(tourAnalysis);
  }
  if (stage.includes('confirmedFacts')) {
    await tool('Grep', { pattern: 'visiblePhotos', path: TOUR_REPO });
    for (const path of ['src/gallery.mjs', 'src/page.mjs', 'tests/gallery.test.mjs']) await tool('Read', { file_path: inRepo(path) });
    return finish(tourPlan(prompt));
  }
  if (stage.includes('commits')) {
    const plan = JSON.parse(prompt.match(/\[승인된 계획\]\n(.*)/)[1]);
    const { files, result } = tourImplementation(prompt, plan);
    for (const [path, content] of Object.entries(files)) {
      await tool('Read', { file_path: inRepo(path) });
      await tool('Edit', { file_path: inRepo(path) });
      writeFileSync(inRepo(path), content);
    }
    return finish({ ...result, commits: result.commits.map((commit) => ({ ...commit, title: `${key} ${commit.title}` })) });
  }
  for (const path of ['src/gallery.mjs', 'src/page.mjs']) await tool('Read', { file_path: inRepo(path) });
  await wait(11_000);
  finish(tourReview(prompt));
}

const key = prompt.match(/번호: (\S+)/)?.[1] ?? prompt.match(/"title":"(\S+)/)?.[1] ?? 'DEMO-0';

/** 고른 폴더의 원본에서 하는 작업. 진짜 Claude처럼 허용받은 파일만 고친다. */
async function runFolder() {
  const at = ['demo-web/src', 'src'].find((path) => existsSync(join(process.cwd(), path, 'page.txt'))) ?? '.';
  if (stage.includes('answer')) {
    await tool('Grep', { pattern: 'page' });
    const plan = { summary: '연습용 계획입니다.', confirmedFacts: [`${at}/page.txt를 확인했습니다.`], assumptions: [], questions: [], unreadable: [], steps: ['문구를 바꿉니다.'], verification: [], ruleObligations: [], queryPerformance: '해당 없음', deployOrder: [], risks: [] };
    const said = (prompt.match(/\[사용자 요청\]\n(.*)/) ?? prompt.match(/직접 쓴 지시입니다\]\n(.*)/))?.[1] ?? '';
    if (/\?\s*(\[demo|$)/.test(said) || (has('answer') && !prompt.includes('사용자가 이어서 요청했습니다'))) return finish({ ...plan, changes: [], answer: `## 연습용 답\n- \`${at}/page.txt\`에 문구가 있습니다.` });
    const changes = [
      { path: `${at}/page.txt`, action: 'modify', why: '문구 변경' },
      { path: `${at}/added.txt`, action: 'create', why: '새 값 추가' },
      { path: `${at}/old.txt`, action: 'delete', why: '쓰지 않는 파일' },
    ];
    if (has('rename-case')) changes.splice(0, 3, { path: `${at}/page.txt`, action: 'rename', to: `${at}/Page.txt`, why: '이름 맞춤' });
    if (has('secret')) changes.push({ path: '../밖.txt', action: 'create', why: '' }, { path: 'real.env', action: 'modify', why: '' });
    return finish({ ...plan, changes, answer: '' });
  }
  const rules = JSON.parse(option('--settings')).permissions.allow ?? [];
  const edit = async (path) => {
    await tool('Edit', { file_path: join(process.cwd(), path) });
    if (!rules.includes(`Edit(/${join(process.cwd(), path)})`)) return;
    const broken = has('fail-once') && !prompt.includes('[검증 실패') ? 'BROKEN\n' : '';
    const current = existsSync(path) ? readFileSync(path, 'utf8').replaceAll('BROKEN\n', '') : '';
    writeFileSync(path, `${current}고친 내용\n${broken}`);
  };
  if (has('rename-case')) return finish({ summary: '이름을 바꿨습니다.', deletes: [], renames: [{ from: `${at}/page.txt`, to: `${at}/Page.txt` }], notes: [], moreFiles: [] });
  for (const path of [`${at}/page.txt`, `${at}/added.txt`, `${at}/more.txt`]) await edit(path);
  if (has('hang-edit')) await wait(60_000);
  finish({ summary: '고쳤습니다.', deletes: [{ path: `${at}/old.txt` }], renames: [], notes: [], moreFiles: has('more') ? [{ path: `${at}/more.txt`, why: '함께 바꿔야 합니다' }] : [] });
}

/** 다른 AI의 의견을 하나씩 걸러 넣은 계획. 홀수 번째 의견만 받아들인다. */
async function runMerge() {
  const { version, ...plan } = JSON.parse(prompt.match(/\[계획 초안\]\n(.*)/)[1]);
  const ids = [...prompt.matchAll(/^- (\S+-\d+) \(/gm)].map(([, id]) => id);
  for (const change of plan.changes.slice(0, 1)) await tool('Read', { file_path: join(process.cwd(), stage.includes('answer') ? '' : change.repo, change.path) });
  if (stage.includes('answer')) Object.assign(plan, { answer: '', changes: plan.changes.map(({ repo, ...change }) => change) });
  finish({
    ...plan,
    steps: [...plan.steps, '같은 문구가 나오는 다른 화면을 확인합니다.'],
    decisions: ids.map((id, index) => (index % 2 ? { id, adopted: false, reason: '티켓에서 새 파일로 나누라고 했습니다.' } : { id, adopted: true, reason: '코드를 보니 실제로 빠져 있었습니다.' })),
  });
}

/** 여러 AI에게 물었을 때의 답과, 받은 답을 합친 답 */
async function runCompare() {
  await tool('Read', { file_path: join(process.cwd(), 'src/page.txt') });
  if (prompt.includes('<answers>')) {
    await wait(3000);
    return finish({ headline: '작은 곳부터 한 번에 바꿉니다', answer: '받은 답을 합쳤습니다.\n\n1. 한 화면의 문구를 한 번에 바꿉니다.\n2. 확인한 뒤 나머지 화면에 넓힙니다.', caution: '' });
  }
  await wait(2500);
  finish({ headline: '한 화면씩 나눠 바꾸는 편이 낫습니다', answer: '`src/page.txt`를 보면 문구가 한 곳에 모여 있습니다.\n\n1. 한 화면만 먼저 바꿉니다.\n2. 문제가 없으면 나머지로 넓힙니다.', caution: '끝날 때까지 두 가지 문구가 함께 보입니다.' });
}

if (stage.includes('headline')) await runCompare();
else if (stage.includes('decisions')) await runMerge();
else if (stage.includes('answer') || stage.includes('moreFiles')) await runFolder();
else if (tour) await runTour();
else if (stage.includes('kind')) {
  await wait();
  if (has('hang')) await wait(60_000);
  const kind = has('release') ? 'not_dev' : has('sql') ? 'sql' : 'code';
  const repos = kind !== 'code' ? [] : has('two-repos') ? ['demo-api', 'demo-web'] : ['demo-web'];
  finish({ kind, reason: '연습용 판단입니다.', branchSlug: 'Demo Change!', repos: repos.map((id) => ({ id, reason: '티켓 내용과 맞습니다' })) });
} else if (stage.includes('confirmedFacts')) {
  const targets = (prompt.match(/현재 대상 저장소: (.*)/)?.[1] ?? '').split(', ').filter((id) => id.startsWith('demo-'));
  const ids = targets.length ? targets : ['demo-api', 'demo-web'].filter((id) => prompt.includes(`- ${id}/`));
  for (const id of ids) {
    await tool('Grep', { pattern: 'title', path: id });
    await tool('Read', { file_path: join(process.cwd(), id, 'src/page.txt') });
  }
  finish({
    summary: prompt.includes('[사용자 요청]') ? '요청을 반영해 고친 계획입니다.' : '화면 문구를 바꾸고 관련 값을 맞춥니다.',
    confirmedFacts: ids.map((id) => `${id}/src/page.txt에 바꿀 문구가 있습니다.`),
    assumptions: ['모바일 화면은 대상이 아니라고 추정했습니다.'],
    questions: has('question') ? [{ id: 'q1', text: '비회원에게도 새 문구를 보여줄까요?', required: true }] : [],
    unreadable: [],
    changes: ids.flatMap((id) => has('rename-case') ? [{ repo: id, path: 'src/page.txt', action: 'rename', to: 'src/Page.txt', why: '이름 맞춤' }] : [
      { repo: id, path: 'src/page.txt', action: 'modify', why: '문구 변경' },
      { repo: id, path: 'src/added.txt', action: 'create', why: '새 값 추가' },
      { repo: id, path: 'src/old.txt', action: 'delete', why: '쓰지 않는 파일' },
    ]),
    steps: ['문구를 바꿉니다.', '새 값을 추가합니다.', '쓰지 않는 파일을 지웁니다.'],
    verification: ['등록된 검증 명령'],
    ruleObligations: [],
    queryPerformance: '해당 없음',
    deployOrder: ids,
    risks: [],
  });
} else if (stage.includes('commits')) {
  const plan = JSON.parse(prompt.match(/\[승인된 계획\]\n(.*)/)[1]);
  const fixing = prompt.includes('[검증 실패');
  const revising = prompt.includes('[사용자의 수정 요청');
  for (const change of plan.changes) {
    if (['delete', 'rename'].includes(change.action)) continue;
    const path = join(process.cwd(), change.repo, change.path);
    await tool(change.action === 'create' ? 'Write' : 'Edit', { file_path: path });
    mkdirSync(dirname(path), { recursive: true });
    const broken = has('always-broken') || (has('fail-once') && !fixing) ? 'BROKEN\n' : '';
    const current = existsSync(path) ? readFileSync(path, 'utf8').replaceAll('BROKEN\n', '') : '';
    writeFileSync(path, `${current}${fixing ? '' : `${key} ${revising ? '수정 요청 반영' : '변경'}\n`}${broken}`);
    if (has('hang-edit')) await wait(60_000);
  }
  if (has('unplanned')) writeFileSync(join(process.cwd(), 'demo-web/package.json'), '{}\n');
  if (has('sql')) {
    await tool('Write', { file_path: join(process.cwd(), '_output/change.sql') });
    writeFileSync('_output/change.sql', '-- 1. 롤백용 조회\nSELECT 1;\n-- 2. 미리보기\nSELECT COUNT(*) FROM item;\n-- 3. 적용\n-- 4. 확인\n');
  }
  finish({
    summary: '계획대로 고쳤습니다.',
    deletes: plan.changes.filter((change) => change.action === 'delete').map(({ repo, path }) => ({ repo, path })),
    renames: plan.changes.filter((change) => change.action === 'rename').map(({ repo, path, to }) => ({ repo, from: path, to })),
    notes: [],
    commits: [...new Set(plan.changes.map((change) => change.repo))].map((repo) => ({
      repo,
      title: `${key} 화면 문구 변경 #time 10m`,
      body: '문구를 바꿨습니다.\n\nCo-Authored-By: Someone <a@b.c>',
    })),
  });
} else {
  await wait();
  finish({
    summary: '계획과 변경이 맞습니다.',
    findings: has('finding') ? [{ severity: 'medium', repo: 'demo-web', file: 'src/page.txt', line: 2, text: '문구 끝에 마침표가 없습니다.' }] : [],
  });
}
