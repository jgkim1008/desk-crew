import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { DEFAULT_SETTINGS } from '../src/config.ts';
import { createDemoRepos, DemoTickets, FAKE_CLAUDE } from '../src/demo/demo.ts';
import { commitMessage, Pipeline } from '../src/pipeline.ts';
import { cleanEnv } from '../src/process.ts';
import { Store } from '../src/store.ts';
import type { RepoConfig, Run, RunStatus } from '../src/types.ts';
import { sh, temporary } from './helpers.ts';

function setup(body: string, change: (repos: RepoConfig[]) => void = () => {}) {
  const root = temporary('pipeline');
  const dataDir = join(root, 'data');
  mkdirSync(dataDir);
  const repos = createDemoRepos(root);
  change(repos);
  const tickets = new DemoTickets();
  tickets.bodies.set('DEMO-1', body);
  const notices: string[] = [];
  const opened: string[] = [];
  const settings = structuredClone(DEFAULT_SETTINGS);
  const codexBinary = join(root, 'codex');
  const gemini = { binary: join(root, 'gemini'), key: async () => 'test-key' };
  const build = (claudeBinary = FAKE_CLAUDE) => {
    const store = new Store(dataDir);
    const pipeline = new Pipeline({
      store,
      settings,
      repos,
      tickets,
      dataDir,
      env: cleanEnv(),
      claudeBinary,
      codexBinary,
      gemini,
      notify: (title) => notices.push(title),
      openSession: async (session) => void opened.push(session),
    });
    return { store, pipeline };
  };
  return { root, dataDir, settings, codexBinary, gemini, tickets, notices, opened, build, ...build(), web: join(root, 'demo-web'), api: join(root, 'demo-api') };
}

/** 멈춘 뒤 이어서 할 때는 고치다 기다리지 않게 한다. */
function stopHanging(context: ReturnType<typeof setup>, run: Run) {
  const file = join(context.store.runDir(run.id), 'ticket.json');
  writeFileSync(file, readFileSync(file, 'utf8').replace('[demo:hang-edit]', ''));
}

/** 구현을 시작해 첫 파일을 고친 직후에 중지한다. 고치던 파일의 경로를 돌려준다. */
async function stopWhileEditing(context: ReturnType<typeof setup>, run: Run, start: () => Promise<void>) {
  await start();
  const file = join(run.repos[0].worktree, 'src/page.txt');
  while (run.status !== 'running' || run.stage !== 'implement' || !readFileSync(file, 'utf8').includes('변경')) await new Promise((done) => setTimeout(done, 20));
  await context.pipeline.cancel(run.id);
  status(run, 'interrupted');
  return file;
}

const status = (run: Run, expected: RunStatus) => assert.equal(run.status, expected, run.message);

async function toApproval(context: ReturnType<typeof setup>): Promise<Run> {
  const run = await context.pipeline.start('DEMO-1');
  await context.pipeline.idle();
  status(run, 'awaiting_approval');
  return run;
}

// 각 테스트가 자기 임시 저장소를 쓰므로 함께 돌려도 된다.
describe('전체 흐름', { concurrency: 4 }, () => {
test('승인 한 번으로 새 파일과 삭제까지 로컬 커밋하고 원래 폴더는 그대로 둔다', async () => {
  const context = setup('문구 변경');
  const run = await toApproval(context);
  assert.equal(sh(context.web, 'branch', '--list', 'DEMO-*'), '', '승인 전에는 브랜치가 없어야 한다');
  await context.pipeline.approve(run.id, { planVersion: 1, answers: {} });
  await context.pipeline.idle();
  status(run, 'done');
  assert.equal(run.repos[0].branch, 'DEMO-1-demo-change');
  assert.equal(run.repos[0].verdict, 'pass');
  assert.equal(sh(context.web, 'log', '-1', '--format=%B', 'DEMO-1-demo-change'), 'DEMO-1 화면 문구 변경\n\n문구를 바꿨습니다.');
  const names = sh(context.web, 'show', '--name-status', '--format=', 'DEMO-1-demo-change').split('\n').map((line) => line.replace('\t', ' '));
  assert.deepEqual(names, ['A src/added.txt', 'D src/old.txt', 'M src/page.txt']);
  assert.equal(sh(context.web, 'branch', '--show-current'), 'master');
  assert.equal(sh(join(context.root, 'origins/demo-web'), 'branch', '--list', 'DEMO-*'), '', 'push하지 않는다');
  assert.deepEqual(context.notices, ['DEMO-1 승인 대기', 'DEMO-1 완료']);
  assert.ok(context.store.activities(run.id).some((item) => item.text === 'demo-web/src/page.txt 고치는 중'));
});

test('필수 질문, 낡은 계획, 바뀐 티켓은 승인되지 않는다', async () => {
  const context = setup('[demo:question]');
  const run = await toApproval(context);
  await assert.rejects(context.pipeline.approve(run.id, { planVersion: 1, answers: {} }), /질문/);
  await context.pipeline.replan(run.id, { feedback: '모바일도', repos: ['demo-web', 'demo-api'], answers: {} });
  await context.pipeline.idle();
  status(run, 'awaiting_approval');
  assert.deepEqual(run.repos.map((repo) => repo.id), ['demo-web', 'demo-api']);
  await assert.rejects(context.pipeline.approve(run.id, { planVersion: 1, answers: { q1: '네' } }), /계획이 바뀌/);
  context.tickets.stamp = 'later';
  await assert.rejects(context.pipeline.approve(run.id, { planVersion: 2, answers: { q1: '네' } }), /TICKET_CHANGED/);
  await context.pipeline.approve(run.id, { planVersion: 2, answers: { q1: '네' }, ignoreTicketChange: true });
  await context.pipeline.idle();
  status(run, 'done');
});

test('검증 실패는 자동으로 고치고 두 저장소를 함께 커밋한다', async () => {
  const context = setup('[demo:two-repos] [demo:fail-once] [demo:finding]');
  const run = await toApproval(context);
  await context.pipeline.approve(run.id, { planVersion: 1, answers: {} });
  await context.pipeline.idle();
  status(run, 'done');
  assert.equal(run.fixAttempts, 1);
  assert.equal(run.findings.length, 1, '리뷰에도 티켓 내용이 전달된다');
  assert.deepEqual(run.repos.map((repo) => repo.commits.length), [1, 1]);
});

test('계속 실패하면 어느 저장소도 커밋하지 않고, 수정 요청으로 이어갈 수 있다', async () => {
  const context = setup('[demo:two-repos] [demo:always-broken]');
  const run = await toApproval(context);
  await context.pipeline.approve(run.id, { planVersion: 1, answers: {} });
  await context.pipeline.idle();
  status(run, 'failed');
  assert.deepEqual(run.repos.map((repo) => repo.commits.length), [0, 0]);
  context.tickets.bodies.set('DEMO-1', '[demo:two-repos]');
  await context.pipeline.revise(run.id, '다시 고쳐주세요');
  await context.pipeline.idle();
  status(run, 'done');
});

test('계획에 없는 파일이 바뀌면 검증하지 않고 멈춘다', async () => {
  const context = setup('[demo:unplanned]');
  const run = await toApproval(context);
  await context.pipeline.approve(run.id, { planVersion: 1, answers: {} });
  await context.pipeline.idle();
  status(run, 'needs_attention');
  assert.deepEqual(run.unplannedFiles, ['demo-web/package.json']);
  assert.deepEqual(run.repos[0].checks, []);
  await context.pipeline.accept(run.id);
  await context.pipeline.idle();
  status(run, 'done');
});

test('완료 뒤 수정 요청은 같은 브랜치에 커밋을 더한다', async () => {
  const context = setup('문구');
  const run = await toApproval(context);
  await context.pipeline.approve(run.id, { planVersion: 1, answers: {} });
  await context.pipeline.idle();
  await context.pipeline.cleanup(run.id);
  assert.equal(existsSync(run.repos[0].worktree), false);
  assert.match(await context.pipeline.diff(run), /added\.txt/);
  await context.pipeline.revise(run.id, 'QA 피드백');
  await context.pipeline.idle();
  status(run, 'done');
  assert.equal(run.repos[0].commits.length, 2);
  await context.pipeline.open(run.id, 'demo-web');
  assert.equal(sh(context.web, 'branch', '--show-current'), 'DEMO-1-demo-change');
  assert.match(readFileSync(join(context.web, 'src/page.txt'), 'utf8'), /수정 요청 반영/);
});

test('SQL 티켓은 저장소 없이 파일로 끝나고 개발이 아닌 티켓은 바로 끝난다', async () => {
  const sql = setup('[demo:sql]');
  const run = await toApproval(sql);
  await sql.pipeline.approve(run.id, { planVersion: 1, answers: {} });
  await sql.pipeline.idle();
  status(run, 'done');
  assert.deepEqual(run.outputs, ['change.sql']);
  assert.equal(existsSync(join(sql.store.runDir(run.id), 'outputs/change.sql')), true);
  const release = setup('[demo:release]');
  const other = await release.pipeline.start('DEMO-1');
  await release.pipeline.idle();
  status(other, 'done');
  assert.match(other.message, /개발 건이 아니라/);
});

test('커밋 버튼이 필요한 저장소는 누르기 전까지 커밋하지 않는다', async () => {
  const context = setup('문구', (repos) => repos.forEach((repo) => (repo.commitMode = 'manual')));
  const run = await toApproval(context);
  await context.pipeline.approve(run.id, { planVersion: 1, answers: {} });
  await context.pipeline.idle();
  status(run, 'done');
  assert.equal(run.repos[0].commits.length, 0);
  await context.pipeline.commitManually(run.id, 'demo-web');
  assert.equal(run.repos[0].commits.length, 1);
});

test('수정 도중 중지하면 시작 전으로 되돌린 뒤 이어서 한다', async () => {
  const context = setup('[demo:hang-edit]');
  const run = await toApproval(context);
  await context.pipeline.approve(run.id, { planVersion: 1, answers: {} });
  const page = () => readFileSync(join(run.repos[0].worktree, 'src/page.txt'), 'utf8');
  while (!page().includes('변경')) await new Promise((done) => setTimeout(done, 20));
  await context.pipeline.cancel(run.id);
  status(run, 'interrupted');
  context.tickets.bodies.set('DEMO-1', '문구');
  const file = join(context.store.runDir(run.id), 'ticket.json');
  writeFileSync(file, readFileSync(file, 'utf8').replace('[demo:hang-edit]', ''));
  await context.pipeline.resume(run.id);
  await context.pipeline.idle();
  status(run, 'done');
  const branch = run.repos[0].branch;
  assert.equal(sh(context.web, 'show', `${branch}:src/page.txt`).match(/변경/g)!.length, 1);
});

test('Claude Code로 넘긴 뒤에는 사용자가 고친 파일을 되돌리지 않고 검증해 커밋한다', async () => {
  const context = setup('[demo:hang-edit]');
  const run = await toApproval(context);
  await context.pipeline.approve(run.id, { planVersion: 1, answers: {} });
  const file = join(run.repos[0].worktree, 'src/page.txt');
  while (!readFileSync(file, 'utf8').includes('변경')) await new Promise((done) => setTimeout(done, 20));
  await assert.rejects(context.pipeline.handOff(run.id), /지금 상태/);
  await context.pipeline.cancel(run.id);
  await assert.rejects(context.pipeline.recheck(run.id), /이어받은/);
  const original = run.sessions!.implement;
  await context.pipeline.handOff(run.id);
  assert.deepEqual(context.opened, [`${original}-copy`], '원래 대화의 사본을 연다');
  await context.pipeline.handOff(run.id);
  assert.equal(context.opened[1], context.opened[0], '상태가 그대로면 같은 대화를 다시 연다');
  assert.deepEqual(run.snapshots, {});
  writeFileSync(file, '사용자가 직접 고침\n');
  await context.pipeline.recheck(run.id);
  await context.pipeline.idle();
  status(run, 'done');
  assert.equal(sh(context.web, 'show', `${run.repos[0].branch}:src/page.txt`), '사용자가 직접 고침');
});

test('멈춘 뒤 터미널이나 편집기에서 고친 내용은 이어서 실행해도 남는다', async () => {
  for (const terminal of [true, false]) {
    const context = setup('[demo:hang-edit]');
    const run = await toApproval(context);
    const file = await stopWhileEditing(context, run, () => context.pipeline.approve(run.id, { planVersion: 1, answers: {} }));
    if (terminal) await context.pipeline.takeOver(run.id);
    writeFileSync(file, '내가 고침\n');
    stopHanging(context, run);
    await context.pipeline.resume(run.id);
    await context.pipeline.idle();
    status(run, 'done');
    assert.match(sh(context.web, 'show', `${run.repos[0].branch}:src/page.txt`), /^내가 고침/);
    assert.ok(run.handoff, '직접 고친 내용을 되돌리지 말라고 알린다');
  }
});

test('이어받아 고친 내용의 검증이 실패해 자동으로 고쳐도 그 내용은 남는다', async () => {
  const context = setup('[demo:hang-edit]');
  const run = await toApproval(context);
  await stopWhileEditing(context, run, () => context.pipeline.approve(run.id, { planVersion: 1, answers: {} }));
  await context.pipeline.takeOver(run.id);
  const file = await stopWhileEditing(context, run, () => context.pipeline.resume(run.id));
  writeFileSync(file, '내가 고침\nBROKEN\n');
  stopHanging(context, run);
  await context.pipeline.recheck(run.id);
  await context.pipeline.idle();
  status(run, 'done');
  assert.equal(run.fixAttempts, 1);
  assert.match(sh(context.web, 'show', `${run.repos[0].branch}:src/page.txt`), /^내가 고침/);
});

test('검증하는 동안 저장한 내용은 커밋에 들어가지 않아도 따로 남는다', async () => {
  // 수정 전 상태를 확인할 때도 도는 명령이라 고친 뒤에만 신호를 남긴다.
  const started = join(temporary('verify'), 'started');
  const context = setup('문구', (repos) => repos.forEach((repo) => (repo.verify = [`if [ -e src/added.txt ]; then touch ${started}; sleep 1; fi`])));
  const run = await toApproval(context);
  await context.pipeline.approve(run.id, { planVersion: 1, answers: {} });
  while (!existsSync(started)) await new Promise((done) => setTimeout(done, 20));
  writeFileSync(join(run.repos[0].worktree, 'src/page.txt'), '검증 중에 저장\n');
  await context.pipeline.idle();
  status(run, 'done');
  const kept = context.store.activities(run.id).map(({ text }) => text.match(/보관했습니다: (\S+)/)?.[1]).find(Boolean)!;
  assert.equal(readFileSync(join(kept.replace(/^~/, homedir()), 'src/page.txt'), 'utf8'), '검증 중에 저장\n');
});

test('대소문자만 바꾸는 이동도 파일을 잃지 않고 커밋한다', async () => {
  const context = setup('[demo:rename-case]');
  const run = await toApproval(context);
  await context.pipeline.approve(run.id, { planVersion: 1, answers: {} });
  await context.pipeline.idle();
  status(run, 'done');
  assert.deepEqual(sh(context.web, 'ls-tree', '--name-only', `${run.repos[0].branch}:src`).split('\n'), ['Page.txt', 'old.txt']);
});

test('승인 전에는 계획 대화를 열고, 폴더를 정리하면 열지 않는다', async () => {
  const context = setup('문구');
  const run = await toApproval(context);
  await context.pipeline.handOff(run.id);
  assert.equal(run.planSessionId, context.opened[0], '다시 계획할 때 의논한 대화를 이어간다');
  status(run, 'awaiting_approval');
  await context.pipeline.approve(run.id, { planVersion: 1, answers: {} });
  await context.pipeline.idle();
  await context.pipeline.cleanup(run.id);
  await assert.rejects(context.pipeline.handOff(run.id), /정리해/);
});

test('앱이 꺼졌다 켜지면 남은 프로세스를 끝내고 중단으로 표시한다', async () => {
  const context = setup('[demo:hang]');
  const run = await context.pipeline.start('DEMO-1');
  while (!run.active) await new Promise((done) => setTimeout(done, 20));
  const pid = run.active.pid;
  const next = context.build();
  await next.pipeline.recover();
  const reopened = next.store.get(run.id)!;
  status(reopened, 'interrupted');
  assert.throws(() => process.kill(pid, 0));
  await context.pipeline.idle();
});

test('사용량이 한도에 가까우면 실패가 아니라 일시정지한다', async () => {
  const context = setup('문구');
  const resetsAt = Math.floor(Date.now() / 1000) + 3600;
  context.pipeline.limit = { sevenDay: { utilization: 0.96, resetsAt }, rejected: false, at: 0 };
  const run = await context.pipeline.start('DEMO-1');
  await context.pipeline.idle();
  status(run, 'paused');
  assert.equal(run.resumeAt, resetsAt * 1000);
  context.pipeline.limit = undefined;
  await context.pipeline.resume(run.id);
  await context.pipeline.idle();
  status(run, 'awaiting_approval');
});

test('저장된 사용량이 한도에 가까워도 그 사이 초기화됐으면 멈추지 않는다', async () => {
  const context = setup('문구');
  const resetsAt = Math.floor(Date.now() / 1000) + 3600;
  const event = { type: 'rate_limit_event', rate_limit_info: { status: 'allowed', unifiedWindows: { seven_day: { utilization: 0.01, resetsAt } } } };
  const binary = join(context.root, 'claude');
  writeFileSync(binary, `#!/bin/sh\ncase "$*" in *--no-session-persistence*) echo '${JSON.stringify(event)}';; *) exec '${FAKE_CLAUDE}' "$@";; esac\n`, { mode: 0o755 });
  const { pipeline } = context.build(binary);
  pipeline.limit = { sevenDay: { utilization: 0.99, resetsAt }, rejected: false, at: 0 };
  const run = await pipeline.start('DEMO-1');
  await pipeline.idle();
  status(run, 'awaiting_approval');
  assert.equal(pipeline.limit?.sevenDay?.utilization, 0.01);
});

test('리뷰를 Codex에 맡기고, 한도에 걸리면 Claude로 바꿔 이어갈 수 있다', async () => {
  const context = setup('문구 변경');
  const codex = (...lines: object[]) => {
    writeFileSync(context.codexBinary, `#!/bin/bash\nprintf '%s\\n' "$@" > '${context.root}/args'\ncat > '${context.root}/asked'\n${lines.map((line) => `echo '${JSON.stringify(line)}'`).join('\n')}\n`);
    chmodSync(context.codexBinary, 0o755);
  };
  context.settings.models.review = 'codex';
  context.settings.privateFolders = ['/숨긴/폴더'];
  codex({ type: 'turn.failed', error: { message: 'usage limit' } });
  const run = await toApproval(context);
  await context.pipeline.approve(run.id, { planVersion: 1, answers: {} });
  await context.pipeline.idle();
  status(run, 'paused');
  assert.deepEqual([run.stage, run.resumeAt, run.repos[0].commits.length], ['review', undefined, 0]);
  assert.match(run.message, /Codex 사용 한도.*Claude로 바꾸고/);

  const review = { summary: 'Codex 검토', findings: [{ severity: 'low', repo: 'demo-web', file: 'src/page.txt', line: 1, text: '확인' }] };
  codex({ type: 'item.completed', item: { type: 'agent_message', text: JSON.stringify(review) } }, { type: 'turn.completed', usage: { input_tokens: 1, output_tokens: 1 } });
  await context.pipeline.resume(run.id);
  await context.pipeline.idle();
  status(run, 'done');
  assert.deepEqual([run.reviewSummary, run.findings.length, run.sessions?.review], ['Codex 검토', 1, undefined]);
  assert.match(readFileSync(join(context.root, 'asked'), 'utf8'), /변경 내용/);
  assert.match(readFileSync(join(context.root, 'args'), 'utf8'), /"\/숨긴\/폴더"="deny"/);

  codex({ type: 'turn.failed', error: { message: 'usage limit' } });
  context.settings.models.review = 'sonnet';
  await context.pipeline.revise(run.id, '한 번 더');
  await context.pipeline.idle();
  status(run, 'done');
  assert.notEqual(run.reviewSummary, 'Codex 검토');
});

test('리뷰를 Gemini에 맡긴다', async () => {
  const context = setup('문구 변경');
  const review = { summary: 'Gemini 검토', findings: [] };
  const lines = [{ type: 'message', role: 'assistant', content: JSON.stringify(review), delta: true }, { type: 'result', status: 'success', stats: { input_tokens: 5 } }];
  writeFileSync(context.gemini.binary, `#!/usr/bin/env node\nconsole.log(${JSON.stringify(lines.map((line) => JSON.stringify(line)).join('\n'))});\n`);
  chmodSync(context.gemini.binary, 0o755);
  context.settings.models.review = 'gemini:flash';
  const run = await toApproval(context);
  await context.pipeline.approve(run.id, { planVersion: 1, answers: {} });
  await context.pipeline.idle();
  status(run, 'done');
  assert.deepEqual([run.reviewSummary, run.sessions?.review], ['Gemini 검토', undefined]);
});

test('커넥터가 붙은 채 시작되면 바로 멈춘다', async () => {
  const context = setup('[demo:mcp-leak]');
  const run = await context.pipeline.start('DEMO-1');
  await context.pipeline.idle();
  status(run, 'failed');
  assert.match(run.message, /atlassian/);
});

test('승인 대기 중에도 다른 티켓을 진행하고, 폐기하면 흔적이 남지 않는다', async () => {
  const context = setup('문구');
  const first = await toApproval(context);
  await assert.rejects(context.pipeline.start('DEMO-1'), /이미 진행 중/);
  context.tickets.bodies.set('DEMO-3', '문구');
  const second = await context.pipeline.start('DEMO-3');
  await context.pipeline.idle();
  status(second, 'awaiting_approval');
  await context.pipeline.approve(first.id, { planVersion: 1, answers: {} });
  await context.pipeline.idle();
  await context.pipeline.discard(first.id);
  assert.equal(sh(context.web, 'branch', '--list', 'DEMO-1*'), '');
  assert.equal(existsSync(first.workspace), false);
});

const approveAndWait = async (context: ReturnType<typeof setup>, run: Run) => {
  await context.pipeline.approve(run.id, { planVersion: run.plan!.version, answers: {} });
  await context.pipeline.idle();
};

test('폐기해도 사용자가 더한 커밋은 남기고, 브랜치가 열려 있으면 아무것도 지우지 않는다', async () => {
  const context = setup('[demo:two-repos]');
  const run = await toApproval(context);
  await approveAndWait(context, run);
  const [api, web] = run.repos;
  await context.pipeline.open(run.id, 'demo-web');
  await assert.rejects(context.pipeline.discard(run.id), /열려 있습니다/);
  assert.equal(existsSync(api.worktree), true);
  sh(context.web, 'commit', '-q', '--allow-empty', '-m', '직접 한 커밋');
  sh(context.web, 'switch', '-q', 'master');
  const branch = web.branch;
  await context.pipeline.discard(run.id);
  status(run, 'discarded');
  assert.match(run.message, /demo-web의 DEMO-1/);
  assert.equal(sh(context.web, 'log', '-1', '--format=%s', branch), '직접 한 커밋');
  assert.equal(sh(context.api, 'branch', '--list', 'DEMO-*'), '');
});

for (const old of [false, true]) test(`직접 더한 커밋 위에 앱이 다시 커밋해도 폐기할 때 브랜치를 남긴다${old ? ' (옛 기록)' : ''}`, async () => {
  const context = setup('문구');
  const run = await toApproval(context);
  await approveAndWait(context, run);
  const { branch, worktree } = run.repos[0];
  // 앱이 만든 커밋을 따로 적기 전에 끝난 작업에서도 구분한다.
  if (old) delete run.repos[0].made;
  sh(worktree, 'commit', '-q', '--allow-empty', '-m', '직접 한 커밋');
  await context.pipeline.revise(run.id, '더 고쳐주세요');
  await context.pipeline.idle();
  assert.equal(run.repos[0].commits.length, 3);
  await context.pipeline.discard(run.id);
  assert.match(run.message, /남겼습니다/);
  assert.match(sh(context.web, 'log', '--format=%s', branch), /직접 한 커밋/);
});

test('브랜치나 작업 폴더를 직접 지웠어도 폐기하고, 열기에 실패하면 작업 폴더를 남긴다', async () => {
  const context = setup('문구');
  const run = await toApproval(context);
  await approveAndWait(context, run);
  writeFileSync(join(context.web, '.git/index.lock'), '');
  await assert.rejects(context.pipeline.open(run.id, 'demo-web'), /진행 중/);
  assert.equal(existsSync(run.repos[0].worktree), true);
  rmSync(join(context.web, '.git/index.lock'));
  rmSync(run.repos[0].worktree, { recursive: true });
  sh(context.web, 'worktree', 'prune');
  sh(context.web, 'branch', '-D', run.repos[0].branch);
  await assert.rejects(context.pipeline.revise(run.id, '더'), /브랜치가 없어/);
  status(run, 'done');
  await context.pipeline.discard(run.id);
  status(run, 'discarded');
});

test('계획에 없던 파일은 버튼으로 되돌리고 이어서 할 수 있다', async () => {
  const context = setup('[demo:unplanned]');
  const run = await toApproval(context);
  await approveAndWait(context, run);
  status(run, 'needs_attention');
  await context.pipeline.revert(run.id);
  await context.pipeline.idle();
  status(run, 'done');
  assert.equal(sh(context.web, 'ls-tree', '--name-only', run.repos[0].branch, 'package.json'), '');
});

test('SQL 티켓에 저장소를 더하면 코드까지 커밋한다', async () => {
  const context = setup('[demo:sql]');
  const run = await toApproval(context);
  await context.pipeline.replan(run.id, { feedback: '화면도', repos: ['demo-web'], answers: {} });
  await context.pipeline.idle();
  status(run, 'awaiting_approval');
  await assert.rejects(context.pipeline.replan(run.id, { feedback: '빼기', repos: [], answers: {} }), /하나 이상/);
  await approveAndWait(context, run);
  status(run, 'done');
  assert.equal(run.repos[0].commits.length, 1);
  assert.deepEqual(run.outputs, ['change.sql']);
});

test('검증 명령이 바꾼 파일은 커밋되지 않고, 끝나지 않은 검증은 통과로 보이지 않는다', async () => {
  const context = setup('문구', (repos) => repos.forEach((repo) => (repo.verify = ['echo x >> src/page.txt; echo y > src/extra.txt', 'sleep 30'])));
  const run = await toApproval(context);
  await context.pipeline.approve(run.id, { planVersion: 1, answers: {} });
  while (run.stage !== 'verify' || run.repos[0].checks.length < 1) await new Promise((done) => setTimeout(done, 20));
  assert.equal(run.repos[0].verdict, 'pending');
  await context.pipeline.cancel(run.id);
  assert.notEqual(run.repos[0].verdict, 'pass');
  assert.equal(existsSync(join(run.repos[0].worktree, 'src/extra.txt')), false);
  assert.doesNotMatch(readFileSync(join(run.repos[0].worktree, 'src/page.txt'), 'utf8'), /^x$/m);
});

test('수동 커밋 저장소는 수정 요청 뒤에도 커밋할 수 있고, 검증 뒤 바뀐 파일은 다시 검증한다', async () => {
  const context = setup('문구', (repos) => repos.forEach((repo) => (repo.commitMode = 'manual')));
  const run = await toApproval(context);
  await approveAndWait(context, run);
  const [repo] = run.repos;
  await context.pipeline.commitManually(run.id, 'demo-web');
  assert.equal(repo.uncommitted, false);
  await context.pipeline.revise(run.id, '더 고쳐주세요');
  await context.pipeline.idle();
  assert.equal(repo.uncommitted, true);
  writeFileSync(join(repo.worktree, 'src/page.txt'), '직접 고침\n');
  await assert.rejects(context.pipeline.commitManually(run.id, 'demo-web'), /검증부터 다시/);
  await context.pipeline.idle();
  status(run, 'done');
  await context.pipeline.commitManually(run.id, 'demo-web');
  assert.equal(repo.commits.length, 2);
  assert.equal(sh(context.web, 'show', `${repo.branch}:src/page.txt`), '직접 고침');
});

test('커밋 메시지에서 금지 항목을 거르고 티켓 번호를 붙인다', () => {
  const message = commitMessage(
    { ticket: { key: 'AB-1', summary: '요약' } as Run['ticket'] },
    { commitTitle: '문구 변경 #time 10m', commitBody: '바꿨습니다.\nCo-Authored-By: x' },
  );
  assert.equal(message, 'AB-1 문구 변경\n\n바꿨습니다.\n');
});
});
