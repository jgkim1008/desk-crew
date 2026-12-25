import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, test } from 'node:test';
import { adfToText, Jira } from '../src/jira.ts';
import { temporary } from './helpers.ts';

const settings = { email: 'me@example.com', cloudId: 'cloud', siteUrl: 'https://x.atlassian.net', jql: 'assignee = currentUser()' };
const original = globalThis.fetch;
afterEach(() => (globalThis.fetch = original));

const adf = (text: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });

test('본문 형식을 줄글로 바꾼다', () => {
  const document = {
    type: 'doc',
    content: [
      { type: 'heading', content: [{ type: 'text', text: '제목' }] },
      { type: 'bulletList', content: [{ type: 'listItem', content: [adf('하나').content[0]] }] },
      { type: 'paragraph', content: [{ type: 'text', text: '링크', marks: [{ type: 'link', attrs: { href: 'https://a.b' } }] }] },
    ],
  };
  assert.equal(adfToText(document), '제목\n- 하나\n링크 (https://a.b)\n');
});

test('댓글, 상위 이슈, 이미지를 읽고 못 읽은 자료를 알린다', async () => {
  const requests: { url: string; method: string }[] = [];
  globalThis.fetch = (async (input: string, init: RequestInit) => {
    const url = String(input);
    requests.push({ url, method: init.method ?? 'GET' });
    const reply = (body: unknown) => new Response(JSON.stringify(body));
    if (url.includes('/comment')) return reply({ total: 1, comments: [{ author: { displayName: 'QA' }, created: '2026-12-01T00:00:00', body: adf('모바일도요 https://figma.com/x') }] });
    if (url.includes('/remotelink')) return reply([{ object: { title: '기획서', url: 'https://x/wiki/1' } }]);
    if (url.includes('/attachment/content/')) return new Response(new Uint8Array([1, 2]));
    if (url.includes('/issue/AB-9')) return new Response('{}', { status: 403 });
    if (url.includes('/issue/AB-2')) return reply({ fields: { summary: '상위', description: adf('상위 본문') } });
    return reply({
      key: 'AB-1',
      fields: {
        summary: '제목',
        description: adf('본문'),
        parent: { key: 'AB-2' },
        issuelinks: [{ outwardIssue: { key: 'AB-9' }, type: { outward: 'blocks' } }],
        attachment: [
          { id: 5, filename: '../../evil.png', mimeType: 'image/png', size: 2 },
          { id: 6, filename: '표.xlsx', mimeType: 'application/xlsx', size: 2 },
        ],
      },
    });
  }) as typeof fetch;
  const dir = temporary('jira');
  const ticket = await new Jira(settings, async () => 'token').load('AB-1', dir);
  assert.equal(ticket.comments[0].body, '모바일도요 https://figma.com/x');
  assert.equal(ticket.related[0].description, '상위 본문');
  assert.equal(ticket.attachments[0].localPath, '_ticket/image-5.png');
  assert.equal(existsSync(join(dir, 'image-5.png')), true);
  assert.equal(ticket.unreadable.length, 4);
  assert.ok(requests.every((request) => request.method === 'GET' && request.url.startsWith('https://api.atlassian.com/ex/jira/cloud/')));
});

test('연결 문제를 할 일로 설명한다', async () => {
  await assert.rejects(new Jira(settings, async () => '').list(), /연결 정보가 없습니다/);
  globalThis.fetch = (async () => new Response('', { status: 401 })) as typeof fetch;
  await assert.rejects(new Jira(settings, async () => 't').list(), /토큰이 만료/);
});
