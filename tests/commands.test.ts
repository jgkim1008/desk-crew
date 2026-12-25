import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { buildArgs, READ_TOOLS } from '../src/claude.ts';
import { COMMAND_TOOLS, commandName, findCommand, screen } from '../src/commands.ts';
import type { Command } from '../src/commands.ts';
import { DEFAULT_SETTINGS } from '../src/config.ts';
import { createDemoRepos, DemoTickets, FAKE_CLAUDE } from '../src/demo/demo.ts';
import { Pipeline } from '../src/pipeline.ts';
import { cleanEnv } from '../src/process.ts';
import { Store } from '../src/store.ts';
import type { Run } from '../src/types.ts';
import { temporary } from './helpers.ts';

function setup() {
  const root = temporary('commands');
  const dataDir = join(root, 'data');
  mkdirSync(dataDir);
  const repos = createDemoRepos(root);
  const store = new Store(dataDir);
  const notices: string[] = [];
  const settings = structuredClone(DEFAULT_SETTINGS);
  const pipeline = new Pipeline({ store, settings, repos, tickets: new DemoTickets(), dataDir, env: cleanEnv(), claudeBinary: FAKE_CLAUDE, notify: (title) => notices.push(title) });
  const folder = join(root, 'demo-web');
  const page = () => readFileSync(join(folder, 'src/page.txt'), 'utf8');
  const start = async (text: string) => pipeline.startRequest(text, folder, [], undefined, findCommand(commandName(text)!, await pipeline.commands(folder)) as Command);
  return { store, pipeline, settings, folder, page, start, notices };
}

/** 다음 물음이 올 때까지 기다린다. */
async function asked(run: Run, before = '') {
  for (let waited = 0; waited < 10_000; waited += 10) {
    if (run.asking && run.asking.id !== before) return run.asking;
    assert.ok(['queued', 'running'].includes(run.status), run.message);
    await new Promise((done) => setTimeout(done, 10));
  }
  throw new Error('물어보지 않았습니다');
}

describe('명령어', { concurrency: 4 }, () => {
test('명령어와 보통 글을 구분하고, 쓸 수 없는 명령어는 이유를 알린다', async () => {
  assert.deepEqual(['/context', ' /code-review high\n다음', '/Users/me/a.txt 봐줘', '경로는 /api', '/ 뭐지', '/상세 고쳐줘'].map(commandName), ['context', 'code-review', undefined, undefined, undefined, undefined]);
  const commands = await setup().pipeline.commands('/tmp');
  assert.ok(commands.some(({ name }) => name === 'context') && !commands.some(({ name }) => ['loop', 'model'].includes(name)));
  assert.equal((findCommand('brainstorming', commands) as Command).name, 'superpowers:brainstorming');
  for (const [name, reason] of [['model', /에이전트 설정/], ['loop', /쓸 수 없습니다/], ['constructor', /쓸 수 없습니다/]] as const) assert.match((findCommand(name, commands) as { problem: string }).problem, reason);
});

test('허용 규칙이 있어도 물어보게 하고, 보통 대화의 실행 방식은 그대로다', () => {
  const base = { model: 'm', prompt: '', cwd: '/w', timeoutMs: 1, idleMs: 1 };
  const settings = (builtin: boolean) => {
    const args = buildArgs({ ...base, tools: COMMAND_TOOLS, builtin, onAsk: async () => ({ allow: true }) }, 'id');
    assert.ok(args.includes('--strict-mcp-config') && args.includes('--permission-prompt-tool') && !args.includes('--restricted'));
    assert.equal(args[args.indexOf('--permission-mode') + 1], 'default');
    return JSON.parse(args[args.indexOf('--settings') + 1]);
  };
  assert.ok(settings(false).permissions.ask.includes('Bash'));
  assert.match(settings(true).hooks.PreToolUse[0].hooks[0].command, /"permissionDecision":"ask"/);
  for (const builtin of [true, false]) assert.ok(['Edit', 'Write'].every((tool) => settings(builtin).permissions.ask.includes(tool)) && settings(builtin).permissions.deny.includes('Read(**/.env)'));
  const talk = buildArgs({ ...base, tools: READ_TOOLS }, 'id');
  assert.ok(talk.includes('--restricted') && !talk.includes('--permission-prompt-tool'));
});

test('push, 배포, SQL과 비밀 파일은 묻지도 않고 막는다', () => {
  const { folder } = setup();
  const bash = (command: string) => 'problem' in screen(folder, { tool: 'Bash', input: { command } });
  for (const command of [
    'git push', 'git -C a push origin x', 'npm test && git push', 'bash -c "git push"', 'gh pr create --fill', 'gh api -X POST /x', 'aws s3 ls', 'cd a; kubectl get pods', '/usr/local/bin/psql -c "select 1"',
    'bash -c "mysql -e x"', 'echo x | sqlplus a', 'docker push a', 'npm run deploy:prod', './gradlew publish', 'ssh host', 'cat .env', 'cat config/application-prod.yml', 'cp a.pem /tmp',
    'AWS_PROFILE=prod aws s3 sync . s3://a', 'A="x y" PGPASSWORD=x psql -c "select 1"', 'env A=1 aws s3 ls', 'docker exec -it db psql -c x', 'docker compose exec -e A=1 db mysql', 'for i in 1 2; do aws ecs update-service; done',
    'timeout 60 ssh host', 'timeout -k 5 60s ssh host', 'npx vercel --prod', 'npx -y firebase deploy', 'pnpm dlx vercel', 'cdk deploy', './gradlew jib', 'gh api /x -XDELETE', 'git \\\n  push', 'git -c a=b push', 'git -C "my dir" push',
    'timeout 5 git push', 'if true; then git push; fi', '{ git push; }', 'bash -lc "git push"', 'eval "git push"', 'git subtree push --prefix a origin b', 'node -e "execSync(\'git push\')"', 'find . -name a -exec ssh host \\;', 'sudo -u me psql', 'npm test -- a && npm run deploy',
    "git submodule foreach 'git push origin main'", 'ls | xargs -I {} git -C {} push', 'git --git-dir /a/.git push', 'SHA=$(git rev-parse HEAD) git push', 'case x in a) git push;; esac', 'timeout -s KILL 1.5 git push', '/usr/bin/env git push',
    '>/dev/null git push', '\\git push', "trap 'git push' EXIT", 'npx concurrently "npm test" "git push"', 'echo "$(git push)"', "bash <<'EOF'\ngit push\nEOF", 'python3 -c "import os; os.system(\'git push\')"', 'doppler run -- git push', 'unbuffer git push', 'mise exec -- git push', "alias gp='git push'", 'bundle exec fastlane beta',
    'npx vercel@latest --prod', 'npx firebase-tools deploy', 'npx -p firebase-tools firebase deploy', 'npx aws-cdk deploy', 'sam deploy', 'pnpm vercel --prod', 'T=$(cat t) aws s3 ls', 'npm run deploy.prod', 'npm run deploy-v1.2', 'docker buildx build --push .',
    `${'x '.repeat(40_000)}`, `${'$('.repeat(500)}a`,
  ]) assert.ok(bash(command), command);
  for (const command of ['git status', 'git log --oneline', 'git stash list', 'gh pr view 3', 'gh run list', 'npm test', 'grep -rn mysql src', 'ls deploy', 'node -e "console.log(process.env.HOME)"', 'git commit -m "push 버튼"', './gradlew test',
    'git commit -m "fix: push 알림 수정"', 'git commit -m "git push 안내"', 'git stash push -m x', 'git log --grep push', 'npm test -- deploy.test.ts', 'npx vitest run src/deploy/a.test.ts', './gradlew jibDockerBuild', 'echo aws', 'grep -rn "ssh " src', 'AWS=1 npm test', 'docker exec db ls', 'timeout 60 npm test',
    'grep -c mysql pom.xml', 'git switch -c feature/aws', 'command -v aws', 'docker exec -it mysql bash', 'docker run -d --name mysql -e A=1 mysql:8', 'docker compose exec -T mysql ls', 'git commit -m "Retry if psql exits"', 'git commit -m "chore: npx vercel 안내"',
    'node -e "require(\'mysql\')"', `curl -d '{"aws": 1}' localhost`, 'git commit -m "feat(sam): x"', 'grep -rnE "ios|fly" src', 'npm test -- src/deploy', 'sam build', 'npm test 2>&1 | tail -5', 'echo a # git push',
    `git commit -m "$(cat <<'EOF'\nfeat(aws): don't push\n\ngit push 안내)\nEOF\n)"`, "cat > a.md <<'EOF'\ngit push\nEOF\nnpm test"]) assert.ok(!bash(command), command);
  const edit = (path: string) => screen(folder, { tool: 'Edit', input: { file_path: path } });
  assert.deepEqual(edit(join(folder, 'src/page.txt')), { path: 'src/page.txt' });
  for (const path of ['/etc/hosts', join(folder, '../x.txt'), join(folder, '.git/config'), join(folder, '.env'), '']) assert.ok('problem' in edit(path), path);
});

test('고치거나 실행할 때마다 물어보고, 허락한 것만 하며, 되돌릴 수 있다', async () => {
  const { store, pipeline, page, start, folder, notices } = setup();
  const before = page();
  const run = await start('/simplify');
  const edit = await asked(run);
  assert.deepEqual([edit.tool, edit.path, edit.after], ['Edit', 'src/page.txt', '짧게 정리한 문구']);
  assert.equal(page(), before);
  assert.throws(() => pipeline.answer(run.id, { ask: 'old', allow: true, always: false }), /이미 지나간/);
  pipeline.answer(run.id, { ask: edit.id, allow: true, always: false });
  const write = await asked(run, edit.id);
  assert.equal(write.path, 'src/added.txt');
  pipeline.answer(run.id, { ask: write.id, allow: false, always: false });
  const shell = await asked(run, write.id);
  assert.deepEqual([shell.tool, shell.text], ['Bash', 'npm test']);
  pipeline.answer(run.id, { ask: shell.id, allow: false, always: false });
  await pipeline.idle();
  assert.equal(run.status, 'done', run.message);
  assert.match(page(), /^짧게 정리한 문구/);
  assert.equal(existsSync(join(folder, 'src/added.txt')), false);
  assert.match(run.answer!, /테스트: 실행하지 않았습니다[\s\S]*push: push는 데스크 크루에서 하지 않습니다/);
  assert.equal(notices.filter((title) => title.endsWith('허락 필요')).length, 3, 'push는 묻지 않는다');
  assert.ok(store.activities(run.id).some(({ text }) => text.startsWith('막았습니다: git push')));
  await pipeline.undo(run.id);
  assert.equal(page(), before);
});

test('허락을 기다리는 동안 사용자가 고친 파일은 되돌리지 않고, 허락한 명령이 고친 것은 되돌린다', async () => {
  const mine = setup();
  const run = await mine.start('/simplify');
  const edit = await asked(run);
  mine.pipeline.answer(run.id, { ask: edit.id, allow: true, always: true });
  const shell = await asked(run, edit.id);
  writeFileSync(join(mine.folder, 'src/page.txt'), '내가 고침\n');
  mine.pipeline.answer(run.id, { ask: shell.id, allow: true, always: false });
  await mine.pipeline.idle();
  await mine.pipeline.undo(run.id);
  assert.equal(mine.page(), '내가 고침\n');
  assert.equal(existsSync(join(mine.folder, 'src/added.txt')), false);

  const format = setup();
  const before = format.page();
  const other = await format.start('/simplify [demo:format]');
  const first = await asked(other);
  format.pipeline.answer(other.id, { ask: first.id, allow: true, always: true });
  format.pipeline.answer(other.id, { ask: (await asked(other, first.id)).id, allow: true, always: false });
  await format.pipeline.idle();
  assert.match(format.page(), /정리한 줄/);
  await format.pipeline.undo(other.id);
  assert.equal(format.page(), before);
});

test('파일 수정을 모두 허락해도 명령은 다시 물어보고, 다음 명령어에는 이어지지 않는다', async () => {
  const { pipeline, start, folder } = setup();
  const run = await start('/simplify');
  const edit = await asked(run);
  pipeline.answer(run.id, { ask: edit.id, allow: true, always: true });
  const shell = await asked(run, edit.id);
  assert.equal(shell.tool, 'Bash');
  assert.ok(existsSync(join(folder, 'src/added.txt')));
  pipeline.answer(run.id, { ask: shell.id, allow: true, always: true });
  await pipeline.idle();
  await pipeline.say(run.id, { text: '/simplify', command: (await pipeline.commands(folder)).find(({ name }) => name === 'simplify') });
  assert.equal((await asked(run)).tool, 'Edit');
  await pipeline.cancel(run.id);
  assert.deepEqual([run.status, run.asking], ['interrupted', undefined]);
});

test('답을 기다리는 동안에는 시간을 세지 않는다', async () => {
  const { pipeline, settings, start } = setup();
  // 바쁠 때 가짜 Claude가 늦게 켜져도 넘지 않을 만큼 두고, 그보다 오래 기다려 본다.
  settings.timeouts.idleMinutes = settings.timeouts.stageMinutes = 5 / 60;
  const run = await start('/simplify');
  const edit = await asked(run);
  await new Promise((done) => setTimeout(done, 6000));
  assert.equal(run.asking?.id, edit.id);
  await pipeline.cancel(run.id);
});

test('명령어 다음에 보통 말을 하면 읽기만 하는 대화로 돌아간다', async () => {
  const { pipeline, start } = setup();
  const run = await start('/context');
  await pipeline.idle();
  assert.match(run.talk!.at(-1)!.answer, /\| 대화 \| 12k/);
  const session = run.planSessionId;
  await pipeline.say(run.id, { text: '문구가 어디 있어?' });
  await pipeline.idle();
  assert.deepEqual([run.status, run.command, run.planSessionId], ['done', undefined, session]);
  assert.match(run.answer!, /연습용 답/);
  await pipeline.say(run.id, { text: '문구를 바꿔줘' });
  await pipeline.idle();
  assert.equal(run.status, 'awaiting_approval');
  await assert.rejects(pipeline.say(run.id, { text: '/compact', command: (await pipeline.commands(run.folder!))[0] }), /승인을 기다리는 계획/);
});
});
