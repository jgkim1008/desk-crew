// 전체 과정 예시(DEMO-6). 실제로 돌아가는 작은 저장소와, 분석부터 리뷰까지 가짜 claude가 내는 답을 담는다.

import type { Analysis, Plan } from '../types.ts';

export const TOUR_REPO = 'demo-shop';

/** 저장소의 처음 상태 */
export const TOUR_FILES: Record<string, string> = {
  'CLAUDE.md': '# demo-shop 규칙\n- 화면 동작을 바꾸면 tests/에 테스트를 함께 추가한다.\n',
  'src/gallery.mjs': `/** 매물 상세 화면에 보여줄 사진을 고른다. */
export function visiblePhotos(photos) {
  return { photos, notice: '' };
}
`,
  'src/page.mjs': `import { visiblePhotos } from './gallery.mjs';

/** 매물 상세 화면의 사진 영역 */
export function photoSection(photos) {
  const view = visiblePhotos(photos);
  const images = view.photos.map((url) => \`<img src="\${url}" alt="매물 사진">\`).join('');
  return \`<section>\${images}</section>\`;
}
`,
  'tests/gallery.test.mjs': `import assert from 'node:assert/strict';
import { test } from 'node:test';
import { visiblePhotos } from '../src/gallery.mjs';

const five = ['1.jpg', '2.jpg', '3.jpg', '4.jpg', '5.jpg'];

test('로그인한 회원은 모든 사진을 본다', () => {
  assert.deepEqual(visiblePhotos(five, true), { photos: five, notice: '' });
});
`,
};

const QUESTION = '비회원에게 보여줄 안내 문구를 정해 주세요. 적은 문구가 코드에 그대로 들어갑니다.';
const DEFAULT_NOTICE = '로그인하면 모든 사진을 볼 수 있습니다';

export const tourAnalysis: Analysis = {
  kind: 'code',
  reason: '매물 상세 화면의 사진 개수를 바꾸는 일이라 화면 저장소만 고치면 됩니다.',
  branchSlug: 'limit-guest-photos',
  repos: [{ id: TOUR_REPO, reason: '매물 상세 화면의 사진 영역이 이 저장소에 있습니다' }],
};

const limitIn = (text?: string) => Number(text?.match(/(\d+)장/)?.[1]) || undefined;

export function tourPlan(prompt: string): Omit<Plan, 'version'> {
  const limit = limitIn(prompt.match(/\[사용자 요청\]\n(.*)/)?.[1]) ?? 3;
  return {
    summary: `비회원에게는 매물 사진을 ${limit}장까지만 보여주고, 가려진 사진이 있으면 로그인 안내를 붙입니다.`,
    confirmedFacts: [
      'src/gallery.mjs의 visiblePhotos가 로그인 여부와 상관없이 모든 사진을 돌려줍니다.',
      'src/page.mjs의 photoSection은 로그인 정보를 받지 않습니다.',
      '회원이 모든 사진을 보는 테스트가 tests/gallery.test.mjs에 있습니다.',
    ],
    assumptions: ['사진이 제한보다 적은 매물에는 안내가 필요 없다고 추정했습니다.'],
    questions: [{ id: 'notice', text: QUESTION, required: true }],
    unreadable: [],
    changes: [
      { repo: TOUR_REPO, path: 'src/gallery.mjs', action: 'modify', why: '비회원이면 사진을 줄이고 안내 문구를 돌려줌' },
      { repo: TOUR_REPO, path: 'src/page.mjs', action: 'modify', why: '로그인 정보를 넘기고 안내 문구를 화면에 표시' },
      { repo: TOUR_REPO, path: 'tests/gallery.test.mjs', action: 'modify', why: '비회원 제한과 안내 문구 테스트 추가' },
    ],
    steps: [
      `visiblePhotos에 로그인 여부를 받아 비회원이면 앞의 ${limit}장만 돌려줍니다.`,
      'photoSection이 사용자 정보를 받아 visiblePhotos에 넘기고, 안내 문구를 사진 아래에 붙입니다.',
      '비회원 제한, 사진이 적은 매물 두 경우의 테스트를 추가합니다.',
    ],
    verification: ['node --test'],
    ruleObligations: ['CLAUDE.md: 화면 동작을 바꾸면 테스트를 함께 추가'],
    queryPerformance: '해당 없음',
    deployOrder: [TOUR_REPO],
    risks: [],
  };
}

/** 첫 구현에는 일부러 실수를 남긴다. 테스트가 실제로 실패하고, 다시 부르면 고친다. */
export function tourImplementation(prompt: string, plan: Plan) {
  const fixing = prompt.includes('[검증 실패');
  const request = prompt.match(/\[사용자의 수정 요청[^\n]*\n(.*)/)?.[1];
  const limit = limitIn(request) ?? limitIn(plan.summary) ?? 3;
  const notice = prompt.split(`- ${QUESTION}\n  답: `)[1]?.split('\n')[0].trim() || DEFAULT_NOTICE;
  const mistake = !fixing && !request;
  const files: Record<string, string> = {
    'src/gallery.mjs': `export const GUEST_LIMIT = ${limit};
export const GUEST_NOTICE = ${JSON.stringify(notice)};

/** 매물 상세 화면에 보여줄 사진을 고른다. 비회원에게는 앞의 몇 장만 보여준다. */
export function visiblePhotos(photos${request ? ' = []' : ''}, loggedIn) {
  if (loggedIn) return { photos, notice: '' };
  return {
    photos: photos.slice(0, GUEST_LIMIT),
    notice: ${mistake ? 'GUEST_NOTICE' : "photos.length > GUEST_LIMIT ? GUEST_NOTICE : ''"},
  };
}
`,
    'src/page.mjs': `import { visiblePhotos } from './gallery.mjs';

const escapeHtml = (text) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;');

/** 매물 상세 화면의 사진 영역 */
export function photoSection(photos, user) {
  const view = visiblePhotos(photos, Boolean(user));
  const images = view.photos.map((url) => \`<img src="\${url}" alt="매물 사진">\`).join('');
  const notice = view.notice ? \`<p>\${escapeHtml(view.notice)}</p>\` : '';
  return \`<section>\${images}\${notice}</section>\`;
}
`,
    'tests/gallery.test.mjs': `${TOUR_FILES['tests/gallery.test.mjs'].replace('{ visiblePhotos }', '{ GUEST_LIMIT, GUEST_NOTICE, visiblePhotos }').replace(/const five = .*/, "const five = ['1.jpg', '2.jpg', '3.jpg', '4.jpg', '5.jpg'];\nconst many = Array.from({ length: GUEST_LIMIT + 2 }, (_, i) => `${i + 1}.jpg`);")}
test('비회원은 정해진 장수까지만 보고 안내 문구를 본다', () => {
  assert.deepEqual(visiblePhotos(many, false), { photos: many.slice(0, GUEST_LIMIT), notice: GUEST_NOTICE });
});

test('가려진 사진이 없으면 안내 문구도 없다', () => {
  assert.deepEqual(visiblePhotos(['1.jpg'], false), { photos: ['1.jpg'], notice: '' });
});
`,
  };
  return {
    // 고칠 때는 문제가 있는 파일 하나만 다시 쓴다.
    files: fixing ? { 'src/gallery.mjs': files['src/gallery.mjs'] } : files,
    result: {
      summary: fixing ? '가려진 사진이 있을 때만 안내 문구를 보여주도록 고쳤습니다.' : '비회원 사진 제한과 안내 문구를 넣었습니다.',
      deletes: [],
      renames: [],
      notes: [],
      commits: [
        {
          repo: TOUR_REPO,
          title: request ? '비회원 사진 제한 보완' : '비회원 매물 사진 제한',
          body: `배경: 비회원에게 모든 사진이 보였다.\n\n- 비회원은 사진을 ${limit}장까지만 본다\n- 가려진 사진이 있을 때만 로그인 안내를 보여준다`,
        },
      ],
    },
  };
}

export function tourReview(prompt: string) {
  const fixed = prompt.includes('photos = []');
  return {
    summary: '티켓과 승인한 계획대로 바뀌었습니다. 테스트도 함께 추가됐습니다.',
    findings: fixed
      ? []
      : [{ severity: 'low', repo: TOUR_REPO, file: 'src/gallery.mjs', line: 8, text: '사진 목록 없이(undefined) 비회원 화면을 부르면 slice에서 오류가 납니다. 기본값으로 빈 목록을 두면 막을 수 있습니다.' }],
  };
}
