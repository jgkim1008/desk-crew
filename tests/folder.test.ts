import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { DEFAULT_SETTINGS } from '../src/config.ts';
import { createDemoRepos, DemoTickets, FAKE_ADVISOR, FAKE_CLAUDE } from '../src/demo/demo.ts';
import { editablePath, findPlaces, findRepos, Folders, ruleFiles } from '../src/folder.ts';
import { Pipeline } from '../src/pipeline.ts';
import { cleanEnv } from '../src/process.ts';
import { Store } from '../src/store.ts';
import type { Run, RunStatus } from '../src/types.ts';
import { sh, temporary, write } from './helpers.ts';

function setup() {
  const root = temporary('folder');
  const dataDir = join(root, 'data');
  const folder = join(root, 'work');
  mkdirSync(dataDir);
  mkdirSync(folder);
  const repos = createDemoRepos(folder);
  write(folder, 'memo.txt', '메모\n');
  const store = new Store(dataDir);
  const settings = structuredClone(DEFAULT_SETTINGS);
  const build = (from = store) =>
    new Pipeline({ store: from, settings, codexBinary: FAKE_ADVISOR, repos, tickets: new DemoTickets(), dataDir, env: cleanEnv(), claudeBinary: FAKE_CLAUDE });
  const web = join(folder, 'demo-web');
  const read = (path: string) => readFileSync(join(web, 'src', path), 'utf8');
  return { root, dataDir, folder, repos, settings, store, build, pipeline: build(), web, read };
}
const status = (run: Run, expected: RunStatus) => assert.equal(run.status, expected, run.message);

async function toApproval(context: ReturnType<typeof setup>, request: string) {
  const run = await context.pipeline.startRequest(request, context.folder);
  await context.pipeline.idle();
  status(run, 'awaiting_approval');
  return run;
}
async function finish(context: ReturnType<typeof setup>, run: Run) {
  await context.pipeline.approve(run.id, { planVersion: run.plan!.version, answers: {} });
  await context.pipeline.idle();
}

describe('고른 폴더에서 바로 작업', { concurrency: 4 }, () => {
test('승인한 뒤에만 원본을 고치고 커밋과 브랜치는 그대로 두며, 되돌리면 처음과 같다', async () => {
  const context = setup();
  const { web, read } = context;
  writeFileSync(join(web, 'src/page.txt'), '커밋 안 한 내 작업\n');
  const head = sh(web, 'rev-parse', 'HEAD');
  const run = await toApproval(context, '문구를 바꿔줘 [demo:secret]');
  assert.equal(read('page.txt'), '커밋 안 한 내 작업\n');
  assert.deepEqual(run.places, [{ path: 'demo-web', branch: 'master', dirty: 1 }]);
  assert.equal(run.plan!.changes.length, 3);
  assert.equal(run.plan!.risks.filter((risk) => risk.startsWith('계획에서 뺐습니다')).length, 2);

  await finish(context, run);
  status(run, 'done');
  assert.equal(read('page.txt'), '커밋 안 한 내 작업\n고친 내용\n');
  assert.ok(existsSync(join(web, 'src/added.txt')) && !existsSync(join(web, 'src/old.txt')));
  assert.equal(existsSync(join(web, 'src/more.txt')), false, '승인하지 않은 파일은 고칠 수 없다');
  assert.equal(sh(web, 'rev-parse', 'HEAD'), head);
  assert.equal(sh(web, 'branch', '--format=%(refname:short)'), 'master');
  assert.deepEqual(run.checks!.map((item) => [item.command.split(':')[0], item.current]), [['demo-web', 'pass']]);
  const diff = await context.pipeline.diff(run);
  assert.match(diff, /diff --git a\/demo-web\/src\/page\.txt b\/demo-web\/src\/page\.txt\n@@[^]*\+고친 내용/);

  await context.pipeline.undo(run.id);
  assert.equal(read('page.txt'), '커밋 안 한 내 작업\n');
  assert.equal(read('old.txt'), '쓰지 않는 파일\n');
  assert.equal(existsSync(join(web, 'src/added.txt')), false);
  await assert.rejects(context.pipeline.undo(run.id), /되돌릴 파일이 없습니다/);
});

test('유동형이면 폴더 작업도 작은 일은 리뷰 없이 끝내고, 답만 하는 요청에는 과정을 정하지 않는다', async () => {
  const context = setup();
  context.settings.flow = 'flexible';
  const run = await toApproval(context, '문구를 바꿔줘');
  assert.equal(run.team!.review, false);
  await finish(context, run);
  status(run, 'done');
  assert.deepEqual([run.reviewSummary, run.sessions?.review], ['', undefined]);
  await context.pipeline.say(run.id, { text: '어디를 고쳤어?', answers: {} });
  await context.pipeline.idle();
  assert.ok(run.answer && !run.team);
});

test('폴더 작업의 계획에도 의견을 받고, 답만 하는 요청에는 받지 않는다', async () => {
  const context = setup();
  Object.assign(context.settings, { advisors: ['codex'], autoAdvise: true });
  const run = await toApproval(context, '문구를 바꿔줘');
  assert.deepEqual([run.plan!.version, run.advice!.version, run.advice!.opinions[0].points[0].adopted, run.plan!.changes.length], [1, 1, true, 3]);
  await context.pipeline.advise(run.id, { models: ['codex'], answers: {} });
  await context.pipeline.idle();
  assert.deepEqual([run.status, run.plan!.version, run.advice!.version, run.talk?.length ?? 1], ['awaiting_approval', 2, 2, 1]);
  await finish(context, run);
  status(run, 'done');
  assert.equal(context.read('page.txt').includes('고친 내용'), true);

  const question = await context.pipeline.startRequest('이 폴더는 무엇이야?', context.folder);
  await context.pipeline.idle();
  status(question, 'done');
  assert.equal(question.advice, undefined);
});

test('폴더 작업의 구현도 다른 회사의 AI가 승인한 파일만 고치고, 되돌리면 처음과 같다', async () => {
  const context = setup();
  const run = await toApproval(context, '문구를 바꿔줘 [demo:secret]');
  const codex = join(context.root, 'codex');
  const answer = { summary: '고쳤습니다', deletes: [{ path: 'demo-web/src/old.txt' }], renames: [], notes: [], moreFiles: [] };
  const events = [{ type: 'item.completed', item: { type: 'agent_message', text: JSON.stringify(answer) } }, { type: 'turn.completed', usage: { input_tokens: 1, output_tokens: 1 } }];
  writeFileSync(codex, `#!/bin/bash\ncat > /dev/null\nprintf '%s\\n' "$@" > '${context.root}/args'\necho '고친 내용' >> demo-web/src/page.txt\n${events.map((event) => `echo '${JSON.stringify(event)}'`).join('\n')}\n`, { mode: 0o755 });
  context.settings.models.implement = 'codex';
  const pipeline = new Pipeline({ store: context.store, settings: context.settings, codexBinary: codex, repos: context.repos, tickets: new DemoTickets(), dataDir: context.dataDir, env: cleanEnv(), claudeBinary: FAKE_CLAUDE });
  const before = context.read('page.txt');
  await pipeline.approve(run.id, { planVersion: 1, answers: {} });
  await pipeline.idle();
  status(run, 'done');
  const allowed = [...readFileSync(join(context.root, 'args'), 'utf8').matchAll(/"([^"]+)"="write"/g)].map((match) => match[1]).sort();
  assert.deepEqual(allowed, ['added.txt', 'old.txt', 'page.txt'].map((name) => join(context.web, 'src', name)));
  assert.deepEqual([context.read('page.txt'), existsSync(join(context.web, 'src/old.txt'))], [`${before}고친 내용\n`, false]);
  await pipeline.undo(run.id);
  assert.deepEqual([context.read('page.txt'), context.read('old.txt')], [before, '쓰지 않는 파일\n']);
});

test('목록에서 지워도 사용자의 폴더와 고친 파일은 남는다', async () => {
  const context = setup();
  const run = await toApproval(context, '바꿔줘');
  await finish(context, run);
  await context.pipeline.discard(run.id);
  status(run, 'discarded');
  assert.match(context.read('page.txt'), /고친 내용/);
  assert.equal(readFileSync(join(context.folder, 'memo.txt'), 'utf8'), '메모\n');
});

test('고친 뒤 사용자가 손댄 파일은 되돌리지 않는다', async () => {
  const context = setup();
  const run = await toApproval(context, '바꿔줘');
  await finish(context, run);
  writeFileSync(join(context.web, 'src/page.txt'), '내가 다시 고침\n');
  await context.pipeline.revise(run.id, '더 고쳐줘');
  await context.pipeline.idle();
  writeFileSync(join(context.web, 'src/added.txt'), '내가 쓴 내용\n');
  await context.pipeline.undo(run.id);
  assert.match(run.message, /그대로 두었습니다: demo-web\/src\/added\.txt/);
  assert.equal(context.read('page.txt'), '내가 다시 고침\n', '그 뒤에 앱이 고친 것만 되돌린다');
  assert.equal(context.read('added.txt'), '내가 쓴 내용\n');
  assert.equal(context.read('old.txt'), '쓰지 않는 파일\n');
});

test('작업 중 앱이 꺼져도 사용자가 손댄 내용을 앱의 수정으로 여기지 않는다', async () => {
  const context = setup();
  const run = await toApproval(context, '바꿔줘');
  await finish(context, run);
  writeFileSync(join(context.web, 'src/page.txt'), '내가 다시 고침\n');
  Object.assign(run, { status: 'running', stage: 'plan' });
  context.store.save(run);
  const store = new Store(context.dataDir);
  const again = context.build(store);
  await again.recover();
  const restarted = store.get(run.id)!;
  status(restarted, 'interrupted');
  await again.undo(run.id);
  assert.equal(context.read('page.txt'), '내가 다시 고침\n');
  assert.equal(context.read('old.txt'), '쓰지 않는 파일\n');
});

test('계획에 없는 파일은 허용해야 고친다', async () => {
  const context = setup();
  const run = await toApproval(context, '바꿔줘 [demo:more]');
  await finish(context, run);
  status(run, 'needs_attention');
  assert.deepEqual(run.unplannedFiles, ['work/demo-web/src/more.txt']);
  assert.equal(existsSync(join(context.web, 'src/more.txt')), false);
  await context.pipeline.accept(run.id);
  await context.pipeline.idle();
  status(run, 'done');
  assert.equal(context.read('more.txt'), '고친 내용\n');
});

test('검증이 실패하면 고치고, 중간에 멈춰도 되돌릴 수 있다', async () => {
  const context = setup();
  const run = await toApproval(context, '바꿔줘 [demo:fail-once]');
  await finish(context, run);
  status(run, 'done');
  assert.equal(run.fixAttempts, 1);

  const other = setup();
  const stopped = await toApproval(other, '바꿔줘 [demo:hang-edit]');
  await other.pipeline.approve(stopped.id, { planVersion: 1, answers: {} });
  while (!existsSync(join(other.web, 'src/added.txt'))) await new Promise((done) => setTimeout(done, 20));
  await other.pipeline.cancel(stopped.id);
  status(stopped, 'interrupted');
  await other.pipeline.undo(stopped.id);
  assert.equal(other.read('page.txt'), 'demo-web 기존 문구\n');
  assert.equal(existsSync(join(other.web, 'src/added.txt')), false);
});

test('수정 전 상태를 확인하는 동안 저장한 내용은 되돌리기로 지우지 않는다', async () => {
  const context = setup();
  context.repos.find(({ id }) => id === 'demo-web')!.verify = ['sleep 1.5'];
  const run = await toApproval(context, '바꿔줘');
  await context.pipeline.approve(run.id, { planVersion: 1, answers: {} });
  while (!context.store.activities(run.id).some(({ text }) => text.includes('수정 전 상태 확인'))) await new Promise((done) => setTimeout(done, 20));
  writeFileSync(join(context.web, 'src/page.txt'), '방금 저장한 내용\n');
  await context.pipeline.idle();
  status(run, 'done');
  assert.equal(context.read('page.txt'), '방금 저장한 내용\n고친 내용\n');
  await context.pipeline.undo(run.id);
  assert.equal(context.read('page.txt'), '방금 저장한 내용\n');
});

test('이름의 대소문자만 바꿔도 결과에 보이고, 되돌리면 처음과 같다', async () => {
  const context = setup();
  const names = () => readdirSync(join(context.web, 'src'));
  const run = await toApproval(context, '바꿔줘 [demo:rename-case]');
  await finish(context, run);
  status(run, 'done');
  assert.deepEqual(names(), ['Page.txt', 'old.txt']);
  await context.pipeline.undo(run.id);
  assert.deepEqual(names(), ['old.txt', 'page.txt']);
  assert.equal(context.read('page.txt'), 'demo-web 기존 문구\n');

  // 이름을 바꾼 파일에 사용자가 손댔으면 옛 이름으로 덮어쓰지 않는다.
  await context.pipeline.say(run.id, { text: '다시 바꿔줘 [demo:rename-case]' });
  await context.pipeline.idle();
  await finish(context, run);
  writeFileSync(join(context.web, 'src/Page.txt'), '내가 고침\n');
  await context.pipeline.undo(run.id);
  assert.equal(context.read('Page.txt'), '내가 고침\n');
});

test('사용자가 손댄 파일의 이름을 앱이 바꿔도, 되돌리면 손댄 내용이 옛 이름으로 돌아온다', async () => {
  const context = setup();
  const run = await toApproval(context, '바꿔줘');
  await finish(context, run);
  writeFileSync(join(context.web, 'src/page.txt'), '내가 다시 고침\n');
  await context.pipeline.say(run.id, { text: '이름도 바꿔줘 [demo:rename-case]' });
  await context.pipeline.idle();
  await finish(context, run);
  assert.ok(readdirSync(join(context.web, 'src')).includes('Page.txt'));
  await context.pipeline.undo(run.id);
  assert.ok(readdirSync(join(context.web, 'src')).includes('page.txt'));
  assert.equal(context.read('page.txt'), '내가 다시 고침\n');
});

test('앱이 고치는 도중에 저장한 내용은 되돌린 뒤에도 따로 남는다', async () => {
  const context = setup();
  const run = await toApproval(context, '바꿔줘 [demo:hang-edit]');
  await context.pipeline.approve(run.id, { planVersion: 1, answers: {} });
  while (!existsSync(join(context.web, 'src/added.txt'))) await new Promise((done) => setTimeout(done, 20));
  writeFileSync(join(context.web, 'src/page.txt'), '도중에 저장한 내용\n');
  await context.pipeline.cancel(run.id);
  await context.pipeline.undo(run.id);
  const kept = run.message.match(/보관했습니다: (\S+)/)![1].replace(/^~/, homedir());
  assert.equal(readFileSync(join(kept, 'demo-web/src/page.txt'), 'utf8'), '도중에 저장한 내용\n');
});

test('질문이면 고치지 않고 답하고, 이어서 요청하면 계획을 세운다', async () => {
  const context = setup();
  const run = await context.pipeline.startRequest('어디에 있어? [demo:answer]', context.folder);
  await context.pipeline.idle();
  status(run, 'done');
  assert.match(run.answer!, /연습용 답/);
  await context.pipeline.replan(run.id, { feedback: '그럼 고쳐줘', repos: [], answers: {} });
  await context.pipeline.idle();
  status(run, 'awaiting_approval');
  assert.equal(run.answer, '');
});

test('고친 뒤에도 대화를 이어가고, 다시 고치려면 다시 승인받는다', async () => {
  const context = setup();
  const run = await toApproval(context, '바꿔줘');
  await finish(context, run);
  const edited = context.read('page.txt');
  await context.pipeline.say(run.id, { text: '무엇을 고쳤어?' });
  await context.pipeline.idle();
  status(run, 'done');
  assert.match(run.answer!, /연습용 답/);
  await context.pipeline.say(run.id, { text: '한 번 더 고쳐줘' });
  await context.pipeline.idle();
  status(run, 'awaiting_approval');
  assert.equal(context.read('page.txt'), edited, '승인하기 전에는 고치지 않는다');
  assert.deepEqual(run.talk!.map(({ ask, answer }) => [ask, Boolean(answer)]), [['바꿔줘', true], ['무엇을 고쳤어?', true], ['한 번 더 고쳐줘', true]]);
  await finish(context, run);
  await context.pipeline.undo(run.id);
  assert.equal(context.read('page.txt'), 'demo-web 기존 문구\n', '처음 내용으로 돌아간다');
});

test('고치는 작업이 도는 동안에도 다른 대화에 답한다', async () => {
  const context = setup();
  const work = await toApproval(context, '바꿔줘 [demo:hang-edit]');
  await context.pipeline.approve(work.id, { planVersion: 1, answers: {} });
  const talk = await context.pipeline.startRequest('이건 뭐야?', context.folder);
  while (talk.status !== 'done') await new Promise((done) => setTimeout(done, 20));
  status(work, 'running');
  await assert.rejects(context.pipeline.say(work.id, { text: '더' }), /이어서 말할 수 없습니다/);
  await context.pipeline.cancel(work.id);
  status(work, 'interrupted');
});

test('티켓도 고른 폴더에서 처리한다', async () => {
  const context = setup();
  const run = await context.pipeline.start('DEMO-1', context.folder);
  await context.pipeline.idle();
  await finish(context, run);
  status(run, 'done');
  assert.match(context.read('page.txt'), /고친 내용/);
  assert.equal(sh(context.web, 'worktree', 'list').split('\n').length, 1);
  assert.equal(existsSync(join(context.folder, '_ticket')), false);
});
});

test('고를 수 있는 폴더만 고르고 기억한다', () => {
  const root = temporary('home');
  const dataDir = temporary('home-data');
  for (const path of ['work/app', '.ssh', 'Library/x', 'work/app/.git']) mkdirSync(join(root, path), { recursive: true });
  symlinkSync('/etc', join(root, 'work/etc'));
  const settings = structuredClone(DEFAULT_SETTINGS);
  const folders = new Folders({ dataDir, settings, root });
  for (const path of ['', 'work', root, '/etc', join(root, '.ssh'), join(root, 'Library/x'), join(root, 'work/etc'), join(root, 'work/app/.git'), join(root, 'none')]) {
    assert.throws(() => folders.check(path), /폴더/, path);
  }
  folders.choose(join(root, 'work'));
  assert.equal(folders.choose(join(root, 'work/app')).recent.length, 2);
  assert.equal(settings.folder, join(root, 'work/app'));
  assert.equal(folders.choose('').current, undefined);
  assert.equal(folders.list('/etc').path, root, '밖의 폴더 이름은 보여주지 않는다');
});

test('고칠 수 없는 경로를 걸러낸다', () => {
  const folder = temporary('paths');
  write(folder, 'a.txt', 'a');
  mkdirSync(join(folder, 'dir'));
  symlinkSync('/etc/hosts', join(folder, 'link'));
  symlinkSync('/tmp', join(folder, 'away'));
  assert.deepEqual(editablePath(folder, './a.txt'), { path: 'a.txt' });
  assert.deepEqual(editablePath(folder, 'new/b.txt'), { path: 'new/b.txt' });
  for (const path of ['../x', '/etc/hosts', 'link', 'away/x', 'dir', '.env', 'x/api.local.env.bak', 'k.pem', 'r/.git/config', 'src/application-real.properties']) {
    assert.ok('problem' in editablePath(folder, path), path);
  }
});

test('저장소, 규칙 파일, 브랜치를 찾는다', async () => {
  const folder = temporary('find');
  for (const path of ['group/api', 'group/node_modules/x', 'web']) {
    mkdirSync(join(folder, path), { recursive: true });
    sh(join(folder, path), 'init', '-q', '-b', 'main');
  }
  write(folder, 'group/AGENTS.md', '모둠 규칙');
  write(folder, 'group/api/CLAUDE.md', '규칙');
  assert.deepEqual(findRepos(folder), ['group/api', 'web']);
  assert.deepEqual(ruleFiles(folder, ['group/api/src/a.ts']), [join(folder, 'group/AGENTS.md'), join(folder, 'group/api/CLAUDE.md')]);
  assert.deepEqual(await findPlaces(folder, ['group/api/new/a.ts', 'web/b.ts', 'c.txt']), [
    { path: 'group/api', branch: 'main', dirty: 1 },
    { path: 'web', branch: 'main', dirty: 0 },
  ]);
  rmSync(folder, { recursive: true });
});
