import assert from 'node:assert/strict';
import { appendFileSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { Sessions } from '../src/sessions.ts';
import { temporary, write } from './helpers.ts';

const line = (record: object) => `${JSON.stringify(record)}\n`;
const asked = (text: string, at = '2026-12-01T00:00:00.000Z') => line({ type: 'user', timestamp: at, cwd: '/work', message: { role: 'user', content: text } });
const answered = (text: string) => line({ type: 'assistant', timestamp: '2026-12-01T00:01:00.000Z', cwd: '/work', message: { role: 'assistant', content: [{ type: 'text', text }] } });

test('대화마다 제목과 다룬 티켓을 세고, 목록만 훑은 부분과 요약은 세지 않는다', async () => {
  const root = temporary('sessions');
  write(root, 'p/a.jsonl', asked('AB-12 봐줘') + answered('봤습니다'));
  write(root, 'p/b.jsonl', line({ type: 'custom-title', customTitle: '제목' }) + asked('AB-12') + answered('AB-12 고쳤습니다'));
  write(root, 'p/list.jsonl', asked('AB-10 AB-11 AB-12 AB-13'));
  write(root, 'p/other.jsonl', asked('AB-123 과 XAB-12'));
  write(root, 'p/summary.jsonl', line({ type: 'user', isCompactSummary: true, message: { content: 'AB-12' } }));
  const sessions = new Sessions(root, join(root, 'cache.json'));
  const found = Object.fromEntries((await sessions.list()).map(({ id, title, keys }) => [id, [title, keys['AB-12'] ?? 0]]));
  assert.deepEqual(found, { a: ['AB-12 봐줘', 1], b: ['제목', 2], list: ['AB-10 AB-11 AB-12 AB-13', 0], other: ['AB-123 과 XAB-12', 0] });
});

test('프로그램이 부른 기록은 빼고, 사람이 이어서 말하면 보여준다', async () => {
  const root = temporary('sessions');
  const record = { type: 'user', cwd: '/work', message: { role: 'user', content: 'AB-1 자동' } };
  write(root, 'p/auto.jsonl', line({ ...record, entrypoint: 'sdk-cli' }) + answered('끝'));
  const sessions = new Sessions(root, join(root, 'cache.json'));
  assert.deepEqual(await sessions.list(), []);
  appendFileSync(join(root, 'p/auto.jsonl'), line({ ...record, entrypoint: 'claude-desktop' }));
  assert.equal((await sessions.list()).length, 1);
});

test('늘어난 부분만 이어서 읽고, 쓰는 중인 줄은 다음에 읽고, 지운 대화는 뺀다', async () => {
  const root = temporary('sessions');
  const cache = join(root, 'cache.json');
  const file = join(root, 'p/a.jsonl');
  const next = answered('AB-1 끝');
  write(root, 'p/a.jsonl', asked('AB-1') + next.slice(0, 40));
  const count = async (sessions: Sessions) => (await sessions.list())[0]?.keys['AB-1'];
  assert.equal(await count(new Sessions(root, cache)), 1);
  appendFileSync(file, next.slice(40));
  const again = new Sessions(root, cache);
  assert.equal(await count(again), 2);
  assert.equal(await count(again), 2);
  assert.ok(!readFileSync(cache, 'utf8').includes('끝'), '대화 내용은 저장하지 않는다');
  rmSync(file);
  assert.equal(await count(again), undefined);
});

test('사용자가 한 말과 마지막 답만 뽑고, 앞부분이 더 있으면 알려준다', async () => {
  const root = temporary('sessions');
  const tool = line({ type: 'user', toolUseResult: {}, message: { content: [{ type: 'tool_result', tool_use_id: 't', content: 'AB-1' }] } });
  write(root, 'p/a.jsonl', asked('첫 질문') + answered('찾는 중') + tool + answered('첫 답') + asked('다른 이야기') + answered('다른 답') + asked('<system-reminder>숨김</system-reminder>AB-1 다시') + answered('둘째 답'));
  const sessions = new Sessions(root, join(root, 'cache.json'));
  await sessions.refresh();
  const read = async (count: number) => {
    const { turns, more } = await sessions.turns('a', count);
    return [more, ...turns.map(({ ask, answer }) => `${ask}: ${answer}`)];
  };
  assert.deepEqual(await read(3), [false, '첫 질문: 첫 답', '다른 이야기: 다른 답', 'AB-1 다시: 둘째 답']);
  assert.deepEqual(await read(1), [true, 'AB-1 다시: 둘째 답']);
  assert.deepEqual(await sessions.turns('none', 9), { turns: [], more: false });
});
