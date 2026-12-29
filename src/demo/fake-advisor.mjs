#!/usr/bin/env node
// 연습 모드에서 쓰는 가짜 Codex, Gemini, Antigravity. 실제 모델을 부르지 않고 계획에 의견을 내는 척한다.
import { readFileSync } from 'node:fs';

if (process.argv[2] === 'login') process.exit(0);
const codex = process.argv[2] === 'exec';
const antigravity = process.argv.includes('--input-format');
const input = readFileSync(0, 'utf8');
const prompt = antigravity ? JSON.parse(input).message.content : input;
const emit = (event) => process.stdout.write(`${JSON.stringify(event)}\n`);
const plan = JSON.parse(prompt.match(/\[계획 초안\]\n(.*)/)?.[1].replace(/\\@/g, '@') ?? '{"changes":[]}');
const comparing = /\[사용자가 (지금 묻는|물은) 것\]/.test(prompt);
const path = [plan.changes[0]?.repo, plan.changes[0]?.path].filter(Boolean).join('/');
await new Promise((done) => setTimeout(done, codex ? 4000 : 6000));
if (prompt.includes(`[demo:no-${codex ? 'codex' : antigravity ? 'antigravity' : 'gemini'}]`)) process.exit(1);
const answer = JSON.stringify(comparing ? take() : antigravity
  ? { summary: '계획은 맞습니다. 되돌리는 방법만 더하면 좋겠습니다.', points: [{ kind: 'risk', path, text: '문구가 길어지면 작은 화면에서 줄이 넘칠 수 있습니다.' }] }
  : codex
  ? { summary: '방향은 맞지만 확인할 곳이 하나 빠졌습니다.', points: [{ kind: 'missing', path, text: '이 값을 쓰는 다른 화면도 같은 문구가 나오는지 확인하는 단계가 필요합니다.' }] }
  : { summary: '계획대로 해도 됩니다. 줄일 수 있는 곳이 있습니다.', points: [{ kind: 'better', path, text: '새 파일을 만들지 않고 이미 있는 파일에 넣는 방법도 있습니다.' }] });
/** 여러 AI에게 물었을 때 저마다 다르게 하는 답 */
function take() {
  if (codex) return { headline: '한 번에 바꾸는 편이 낫습니다', answer: '바꿀 곳이 적어 나눌 이유가 없습니다.\n\n1. `src/page.txt`의 문구를 바꿉니다.\n2. 화면을 한 번 확인합니다.', caution: '문제가 생기면 전체를 되돌려야 합니다.' };
  if (antigravity) return { headline: '먼저 사용자에게 물어보는 편이 낫습니다', answer: '지금 문구가 왜 불편한지 알려주는 자료가 없습니다.\n\n- 문의 내용을 먼저 모읍니다.\n- 그 뒤에 문구를 정합니다.', caution: '' };
  return { headline: '두 가지를 만들어 비교하는 편이 낫습니다', answer: '짧은 문구와 자세한 문구를 만들어 반응을 비교합니다.', caution: '결과를 볼 때까지 시간이 걸립니다.' };
}

if (codex) {
  emit({ type: 'item.completed', item: { type: 'agent_message', text: answer } });
  emit({ type: 'turn.completed', usage: { input_tokens: 1000, output_tokens: 200 } });
} else if (antigravity) {
  emit({ event: 'result', result: { status: 'SUCCESS', structured_output: JSON.parse(answer), usage: { input_tokens: 1000, output_tokens: 200 } } });
} else {
  emit({ type: 'message', role: 'assistant', content: answer, delta: true });
  emit({ type: 'result', status: 'success', stats: { input_tokens: 1000, output_tokens: 200 } });
}
