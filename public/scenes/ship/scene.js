import { goHome, hops, lerp, nod, path, random, settle, together, tween, wait, walk } from '../../motion.js';
import { chips, emit, float, puff } from '../../particles.js';
import { PARTS } from './parts.js';
import { RIGS } from './rigs.js';

// 해적선 디오라마. 그림은 art/ship.glsl과 art/crew.glsl로 만들었다.

/** 망치질하면 바닥에 남고 대걸레가 치우는 나무 부스러기 */
let shavings = [];

const glint = (x, y) => emit({ kind: 'spark', x: x + random(-26, 26), y: y + random(-12, 8), vx: random(-10, 10), vy: random(-34, -14), gravity: 0, life: random(0.6, 1.1), size: random(2, 4), color: '255,214,110' });

/** 손과 도구를 정한 자세로 옮긴다. */
function* reachTo(actor, seconds, [x, y], turn) {
  const { pose } = actor;
  const [fromX, fromY] = pose.hand;
  const from = pose.prop;
  yield* tween(seconds, (k) => { pose.hand = [lerp(fromX, x, k), lerp(fromY, y, k)]; pose.prop = lerp(from, turn, k); });
}

// ── 일하는 동작 ──────────────────────────────────────
// 되풀이하다가, actor.leaving이 켜지면 하던 것을 마무리하고 끝난다.

/** 뱃머리와 난간을 오가며 망원경으로 바다를 살핀다. */
function* keepWatch(actor) {
  const { pose } = actor;
  const spots = [[556, 426, -1], [560, 640, -1], [720, 678, 1]];
  for (let at = 0; ; at += 1) {
    const [x, y, face] = spots[at % spots.length];
    yield* walk(actor, x, y, 85);
    actor.face = face;
    yield* reachTo(actor, 0.45, [214, 158], 0.3);
    yield* tween(2.6, (k) => { pose.prop = 0.3 + Math.sin(k * Math.PI * 2) * 0.1; pose.lean = 0.05 + Math.sin(k * Math.PI * 2) * 0.03; pose.head = Math.sin(k * Math.PI * 2) * 0.03; });
    yield* settle(actor, 0.4);
    if (actor.leaving) return;
    yield* wait(random(0.2, 0.6));
  }
}

/** 지도 위에 항로를 그린다. */
function* drawMap(actor) {
  const { pose } = actor;
  while (true) {
    yield* walk(actor, ...actor.role.home);
    actor.face = 1;
    yield* reachTo(actor, 0.35, [226, 204], 0.15);
    const lines = actor.leaving ? 1 : 3;
    for (let line = 0; line < lines; line += 1) {
      yield* tween(1.3, (k) => {
        pose.hand = [226 + k * 16 + Math.sin(k * Math.PI * 7) * 4, 204 + Math.sin(k * Math.PI * 5) * 4];
        pose.prop = 0.15 + Math.sin(k * Math.PI * 7) * 0.12;
        pose.lean = 0.06; pose.head = 0.05 + Math.sin(k * Math.PI * 3) * 0.02;
      }, (k) => k);
      if (actor.leaving) break;
      yield* reachTo(actor, 0.3, [226, 204], 0.15);
    }
    yield* settle(actor, 0.35);
    if (actor.leaving) return;
    // 한 발 물러나 고개를 갸웃한다.
    yield* walk(actor, actor.x - 46, actor.y + 22, 70);
    actor.face = 1;
    yield* tween(1.2, (k) => { pose.head = Math.sin(k * Math.PI) * -0.13; });
    if (Math.random() < 0.5) float(actor.x + 20, actor.y - 140, '?');
    yield* wait(0.5);
  }
}

/** 나무 상자에 널빤지를 박는다. */
function* hammerCrate(actor) {
  const { pose } = actor;
  while (true) {
    yield* walk(actor, ...actor.role.home);
    actor.face = -1;
    let blows = actor.leaving ? 1 : 4;
    while (blows > 0) {
      yield* tween(0.42, (k) => { pose.hand = [lerp(214, 206, k), lerp(206, 166, k)]; pose.prop = lerp(0, -0.75, k); pose.lean = -0.08 * k; pose.squash = 1 + 0.02 * k; });
      yield* wait(0.08);
      yield* tween(0.15, (k) => { pose.hand = [lerp(206, 226, k), lerp(166, 206, k)]; pose.prop = lerp(-0.75, 0.95, k); pose.lean = lerp(-0.08, 0.13, k); pose.squash = lerp(1.02, 0.96, k); }, (k) => k * k);
      chips(628, 508, 5);
      if (shavings.length < 14) shavings.push({ x: random(640, 720), y: random(596, 636), angle: random(0, 3), size: random(6, 11) });
      yield* wait(0.18);
      yield* settle(actor, 0.3);
      blows = actor.leaving ? 0 : blows - 1;
    }
    if (actor.leaving) return;
    // 뒤에 쌓아 둔 널빤지를 고르러 다녀온다.
    yield* walk(actor, 560, 446, 80);
    yield* tween(0.35, (k) => { pose.squash = 1 - 0.07 * k; pose.lean = 0.1 * k; });
    yield* settle(actor, 0.3);
    yield* walk(actor, 690, 500, 80);
  }
}

/** 갑판을 닦는다. 나무 부스러기가 있으면 먼저 치운다. */
function* mopDeck(actor) {
  const { pose } = actor;
  const spots = [[860, 556], [1000, 548], [760, 530], [700, 660], [930, 520]];
  for (let at = 0; ; at += 1) {
    const messy = shavings.length > 0;
    const [x, y] = messy ? [748, 622] : spots[at % spots.length];
    yield* walk(actor, x, y, messy ? 110 : 80);
    actor.face = messy || at % 2 ? -1 : 1;
    for (let stroke = 0; stroke < 5; stroke += 1) {
      yield* tween(0.42, (k) => { pose.prop = lerp(-0.18, 0.26, k); pose.lean = lerp(0.05, -0.05, k); pose.propX = lerp(5, -5, k); });
      const [wetX, wetY] = actor.point(214, 298);
      for (let i = 0; i < 3; i += 1) emit({ kind: 'smoke', x: wetX + random(-14, 14), y: wetY + random(-3, 3), life: random(1.4, 2.2), size: random(9, 14), grow: 7, color: '190,226,236', alpha: 0.28 });
      if (messy) for (const piece of shavings.splice(-3)) emit({ kind: 'chip', x: piece.x, y: piece.y, vx: random(-60, -20), vy: random(-40, -10), gravity: 160, life: 0.5, size: piece.size, spin: random(-6, 6), color: '214,170,110' });
      yield* tween(0.42, (k) => { pose.prop = lerp(0.26, -0.18, k); pose.lean = lerp(-0.05, 0.05, k); pose.propX = lerp(-5, 5, k); });
      if (actor.leaving && stroke >= 1 && !(messy && shavings.length)) break;
    }
    yield* settle(actor, 0.25);
    if (actor.leaving) return;
    yield* wait(0.3);
  }
}

/** 보물을 돋보기로 하나씩 살펴본다. */
function* inspectGold(actor) {
  const { pose } = actor;
  while (true) {
    yield* walk(actor, ...actor.role.home);
    actor.face = 1;
    yield* reachTo(actor, 0.4, [226, 176], 0.45);
    yield* tween(1.9, (k) => { pose.hand = [226 + Math.sin(k * Math.PI * 4) * 9, 176 + Math.sin(k * Math.PI * 2) * 7]; pose.lean = 0.09; pose.head = 0.05 + Math.sin(k * Math.PI * 4) * 0.03; if (Math.random() < 0.06) glint(978, 386); }, (k) => k);
    yield* settle(actor, 0.35);
    if (actor.leaving) return;
    yield* nod(actor);
    if (Math.random() < 0.4) float(actor.x + 24, actor.y - 145, '♪');
    yield* wait(0.5);
  }
}

/** 보물 상자를 난간 옆으로 나른다. */
function* carryChest(actor) {
  const { pose } = actor;
  while (true) {
    yield* path(actor, [[776, 566], [1010, 560], [1062, 664]], 75);
    yield* tween(0.35, (k) => { pose.lean = 0.1 * k; pose.squash = 1 - 0.07 * k; pose.propY = 10 * k; });
    puff(actor.x + 14, actor.y - 4, 7, '222,196,150');
    for (let i = 0; i < 6; i += 1) glint(actor.x, actor.y - 40);
    yield* wait(0.3);
    yield* settle(actor, 0.4);
    if (actor.leaving) return;
    yield* path(actor, [[1010, 560], [776, 566], [782, 672]], 95);
    yield* tween(0.3, (k) => { pose.squash = 1 - 0.06 * k; });
    yield* settle(actor, 0.3);
  }
}

// ── 넘겨주기 ─────────────────────────────────────────
// 단계가 바뀔 때 앞 캐릭터와 다음 캐릭터가 함께 하는 짧은 장면

function* call(actor, mark) {
  float(actor.x + 26, actor.y - 150, mark);
  yield* hops(actor);
}

/** 손에 든 것을 높이 들어 흔든다. */
function* wave(actor) {
  const { pose } = actor;
  yield* goHome(actor);
  yield* reachTo(actor, 0.25, [212, 142], 0);
  yield* tween(1.1, (k) => { pose.prop = Math.sin(k * Math.PI * 5) * 0.3; pose.lean = Math.sin(k * Math.PI * 5) * 0.03; }, (k) => k);
  yield* settle(actor, 0.3);
}

const handoff = {
  *'analyze>plan'(watch, map) {
    yield* together([watch, path(watch, [[780, 540], [950, 590]])]);
    yield* together([watch, call(watch, '!')], [map, wait(0.4)]);
    yield* together([map, nod(map)]);
  },
  *'plan>implement'(map, hammer) {
    float(map.x - 34, map.y - 165, '!');
    yield* together([map, wave(map)], [hammer, wait(0.9)]);
    yield* together([hammer, hops(hammer)]);
  },
  *'implement>verify'(hammer, mop) {
    yield* together([hammer, goHome(hammer)], [mop, walk(mop, 800, 600, 125)]);
    yield* together([hammer, nod(hammer)]);
  },
  /** 검증이 실패해 다시 고치러 갈 때 */
  *'verify>implement'(mop, hammer) {
    yield* together([mop, walk(mop, 790, 590, 125)]);
    yield* together([mop, call(mop, '!')], [hammer, wait(0.5)]);
    yield* together([hammer, nod(hammer)]);
  },
  *'verify>review'(mop, captain) {
    yield* together([mop, path(mop, [[850, 566]])]);
    yield* together([mop, call(mop, '✓')], [captain, wait(0.4)]);
    yield* together([captain, nod(captain)]);
  },
  *'review>commit'(captain, porter) {
    float(captain.x + 24, captain.y - 145, '♪');
    yield* together([captain, nod(captain, 3)], [porter, wait(0.6)]);
    yield* together([porter, hops(porter, 2, 14)]);
  },
};

// ── 갑판과 바다 ──────────────────────────────────────

function drawShavings(pen) {
  for (const { x, y, angle, size } of shavings) {
    pen.save();
    pen.translate(x, y);
    pen.scale(1, 0.6);
    pen.rotate(angle);
    pen.fillStyle = 'rgba(62,38,16,0.3)';
    pen.fillRect(-size / 2 + 1, -size / 5 + 2, size, size / 2.5);
    pen.fillStyle = '#e0bb84';
    pen.fillRect(-size / 2, -size / 5, size, size / 2.5);
    pen.restore();
  }
}

/** 바다 위에서 천천히 나타났다 사라지는 잔물결 */
const RIPPLES = [
  [90, 420], [160, 640], [330, 700], [120, 1010], [420, 1090], [470, 800], [640, 1140], [560, 960], [880, 1130],
  [1100, 1130], [1230, 1040], [1400, 1120], [1380, 960], [1660, 740], [1760, 480], [1820, 860], [1780, 1130], [1660, 360],
];
function drawRipples(pen, clock) {
  pen.save();
  pen.lineCap = 'round';
  pen.lineWidth = 3;
  RIPPLES.forEach(([x, y], at) => {
    const beat = Math.sin(clock * 0.7 + at * 1.9);
    if (beat <= 0) return;
    const half = 12 + beat * 14;
    pen.strokeStyle = `rgba(235,250,252,${0.38 * beat})`;
    pen.beginPath();
    pen.moveTo(x - half, y);
    pen.quadraticCurveTo(x, y - 7, x + half, y);
    pen.stroke();
  });
  pen.restore();
}

export const scene = {
  name: '해적선',
  sheet: '/scenes/ship/parts.webp',
  parts: PARTS,
  rigs: RIGS,
  picture: (season) => `/scenes/ship/${season}.webp`,
  /** 배 둘레가 모두 바다이므로 뒷배경도 바다를 쓴다. */
  backdrop: (season) => `/scenes/ship/sea-${season}.webp`,
  scale: (y) => 0.45 + ((y - 440) * 0.05) / 240,
  roles: {
    analyze: { rig: 'spyglass', job: '망원경으로 살피기', home: [560, 640], work: keepWatch },
    plan: { rig: 'quill', job: '지도 그리기', home: [1062, 596], work: drawMap },
    implement: { rig: 'hammer', job: '나무 상자 고치기', home: [698, 556], work: hammerCrate },
    verify: { rig: 'mop', job: '갑판 닦기', home: [884, 548], work: mopDeck },
    review: { rig: 'lens', job: '보물 감정하기', home: [952, 486], work: inspectGold },
    commit: { rig: 'chest', job: '보물 상자 나르기', home: [782, 672], work: carryChest },
    rest: { rig: 'nap', job: '낮잠', home: [1360, 590] },
  },
  handoff,
  center: [890, 562],
  lanterns: [[1556, 262], [1492, 560]],
  windows: [[1268, 748], [1394, 764]],
  /** 무대가 여럿일 때 이 선을 따라 오려 한 풍경에 늘어놓는다. soft는 가장자리를 흐리는 너비, sign은 LLM 이름을 놓을 자리다. */
  cut: {
    outline: [
      [195, 305], [690, 165], [650, 125], [650, 100], [850, 80], [850, 0], [1032, 0], [1032, 85], [1155, 75], [1155, 100], [1115, 170], [1310, 265], [1520, 215], [1580, 215],
      [1575, 350], [1550, 560], [1515, 895], [1380, 870], [1330, 950], [1150, 975], [1110, 900], [960, 880], [970, 1030], [830, 1050], [700, 1010], [690, 800], [560, 770],
      [380, 640], [295, 520], [285, 410], [200, 360],
    ],
    soft: 20,
    sign: [1010, 900],
  },
  /** 무대에 남아 다음 동작으로 이어지는 것. 무대가 여럿이면 무대마다 따로 둔다. */
  ground: {
    fresh: () => ({ shavings: [] }),
    read: () => ({ shavings }),
    use: (saved) => { ({ shavings } = saved); },
  },
  drawGround(pen, sheet, clock) {
    drawRipples(pen, clock);
    drawShavings(pen);
  },
};
