import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseRepos } from '../config.ts';
import { JiraError } from '../jira.ts';
import type { TicketSource } from '../jira.ts';
import type { RepoConfig, TicketMaterial, TicketRef } from '../types.ts';
import { TOUR_FILES, TOUR_REPO } from './tour.ts';

export const FAKE_CLAUDE = fileURLToPath(new URL('./fake-claude.mjs', import.meta.url));
/** 연습 모드에서 계획에 의견을 내는 가짜 Codex, Gemini, Antigravity */
export const FAKE_ADVISOR = fileURLToPath(new URL('./fake-advisor.mjs', import.meta.url));

const TICKETS: [string, string, string, string][] = [
  ['DEMO-6', '비회원 매물 사진 3장 제한 (전체 과정 예시)', '새 기능', '로그인하지 않은 사용자에게는 매물 상세 화면의 사진을 3장까지만 보여주세요. 나머지는 로그인하면 볼 수 있다고 안내해 주세요. [demo:tour]'],
  ['DEMO-1', '상세 페이지 안내 문구 변경', '개선', '안내 문구를 바꿔주세요. [demo:slow] [demo:finding]'],
  ['DEMO-2', '비회원 사진 제한 (API + 화면)', '새 기능', '비회원은 3장까지만 보이게 해주세요. [demo:slow] [demo:two-repos] [demo:question] [demo:fail-once]'],
  ['DEMO-3', '부품 가격 20% 인상', '작업', '대상 부품의 가격을 올려주세요. [demo:slow] [demo:sql]'],
  ['DEMO-4', '1.0.38 버전 릴리스', '작업', '릴리스 기록입니다. [demo:slow] [demo:release]'],
  ['DEMO-5', '계획에 없는 파일이 바뀌는 경우', '버그', '안전장치 확인용입니다. [demo:slow] [demo:unplanned]'],
];

/** 연습용 티켓. 본문의 [demo:…] 표시가 가짜 claude의 행동을 정한다. */
export class DemoTickets implements TicketSource {
  bodies = new Map(TICKETS.map(([key, , , body]) => [key, body]));
  stamp = '2026-12-23T00:00:00';

  async list(): Promise<TicketRef[]> {
    return TICKETS.map(([key, summary, type]) => ({ key, summary, type, status: '할 일', priority: 'Medium', updated: this.stamp, url: '' }));
  }

  async projects(): Promise<string[]> {
    return ['DEMO'];
  }

  async updated(): Promise<string> {
    return this.stamp;
  }

  async load(key: string): Promise<TicketMaterial> {
    const ticket = (await this.list()).find((item) => item.key === key);
    if (!ticket) throw new JiraError('티켓을 찾을 수 없습니다.');
    return {
      ...ticket,
      description: this.bodies.get(key)!,
      reporter: '연습용',
      comments: [],
      related: [],
      attachments: [],
      unreadable: key === 'DEMO-2' ? ['첨부 화면설계.xlsx'] : [],
    };
  }
}

/** 원격까지 갖춘 작은 저장소들을 만든다. */
export function createDemoRepos(root: string): RepoConfig[] {
  const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, stdio: 'pipe' });
  const descriptions: Record<string, string> = { 'demo-api': '연습용 서버', 'demo-web': '연습용 화면', [TOUR_REPO]: '연습용 매물 상세 화면' };
  const ids = Object.keys(descriptions);
  for (const id of ids) {
    const origin = join(root, 'origins', id);
    const path = join(root, id);
    if (existsSync(path)) continue;
    const files = id === TOUR_REPO ? TOUR_FILES : { 'src/page.txt': `${id} 기존 문구\n`, 'src/old.txt': '쓰지 않는 파일\n', 'CLAUDE.md': `# ${id} 규칙\n연습용 저장소입니다.\n` };
    for (const [name, content] of Object.entries(files)) {
      mkdirSync(dirname(join(origin, name)), { recursive: true });
      writeFileSync(join(origin, name), content);
    }
    git(origin, 'init', '-q', '-b', 'master');
    git(origin, 'config', 'user.name', 'demo');
    git(origin, 'config', 'user.email', 'demo@example.com');
    git(origin, 'add', '-A');
    git(origin, 'commit', '-qm', '첫 커밋');
    git(root, 'clone', '-q', origin, path);
    git(path, 'config', 'user.name', 'demo');
    git(path, 'config', 'user.email', 'demo@example.com');
  }
  return parseRepos(
    ids.map((id) => ({
      id,
      path: join(root, id),
      trunk: 'master',
      description: descriptions[id],
      prepare: ['true'],
      verify: [id === TOUR_REPO ? 'node --test' : '! grep -rn BROKEN src'],
    })),
    root,
  );
}

/** 연습용 지난 대화. 진짜 대화 기록은 연습 모드에서 읽지 않는다. */
export function createDemoSessions(dataDir: string): string {
  const root = join(dataDir, 'claude-projects');
  const talks: [string, string, string, [string, string][]][] = [
    ['11111111-1111-4111-8111-111111111111', '상세 페이지 문구 검토', '2026-12-21', [
      ['DEMO-1 문구를 어디서 고쳐야 하는지 찾아줘', '`src/page.txt` 한 곳입니다.\n\n- 다른 화면에서는 쓰지 않습니다.\n- 바꾸면 **상세 페이지**에만 보입니다.'],
      ['그럼 문구 후보 두 개만 뽑아줘', 'DEMO-1에 맞춰 두 가지를 골랐습니다.\n\n1. 로그인하면 사진을 모두 볼 수 있습니다\n2. 사진을 더 보려면 로그인해 주세요'],
    ]],
    ['22222222-2222-4222-8222-222222222222', '안내 문구 말투 정리', '2026-12-18', [['DEMO-1처럼 말투가 섞인 문구가 더 있어?', '두 곳이 더 있습니다. 함께 고칠지는 정하지 않았습니다.']]],
  ];
  const folder = join(root, 'demo');
  mkdirSync(folder, { recursive: true });
  for (const [id, title, day, turns] of talks) {
    const base = { sessionId: id, cwd: join(dataDir, 'repos', 'demo-web') };
    const records = turns.flatMap(([ask, answer], at) => [
      { ...base, type: 'user', timestamp: `${day}T0${at + 1}:00:00.000Z`, message: { role: 'user', content: ask } },
      { ...base, type: 'assistant', timestamp: `${day}T0${at + 1}:01:00.000Z`, message: { role: 'assistant', content: [{ type: 'text', text: answer }] } },
    ]);
    writeFileSync(join(folder, `${id}.jsonl`), [{ type: 'custom-title', customTitle: title, sessionId: id }, ...records].map((record) => `${JSON.stringify(record)}\n`).join(''));
  }
  return root;
}
