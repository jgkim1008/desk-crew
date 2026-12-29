import { goHome, hops, lerp, nod, path, random, settle, together, tween, wait, walk } from '../../motion.js';
import { chips, emit, float, puff, sparks } from '../../particles.js';
import { PARTS } from './parts.js';
import { RIGS } from './rigs.js';

// 지붕을 걷어 안이 보이는 거북선. 그림은 art/turtle.glsl과 art/army.glsl로 만들었다.
// 단계를 맡은 일곱 명 말고도 배를 움직이는 배경 인물(extras)이 있다.

/** 손과 도구를 정한 자세로 옮긴다. */
function* reachTo(actor, seconds, [x, y], turn) {
  const { pose } = actor;
  const [fromX, fromY] = pose.hand;
  const from = pose.prop;
  yield* tween(seconds, (k) => { pose.hand = [lerp(fromX, x, k), lerp(fromY, y, k)]; pose.prop = lerp(from, turn, k); });
}

// ── 일하는 동작 ──────────────────────────────────────
// 되풀이하다가, actor.leaving이 켜지면 하던 것을 마무리하고 끝난다.

/** 포문 사이로 바다를 살피고 깃발로 알린다. */
function* keepWatch(actor) {
  const { pose } = actor;
  const spots = [[1320, 492], [1142, 478]];
  for (let at = 0; ; at += 1) {
    const [x, y] = spots[at % 2];
    if (at) yield* path(actor, at % 2 ? [[1306, 538], [1160, 536]] : [[1160, 536], [1306, 538]], 85);
    yield* walk(actor, x, y, 85);
    actor.face = -1;
    if (!actor.leaving) yield* tween(1.8, (k) => { pose.lean = 0.07 * Math.sin(k * Math.PI); pose.head = Math.sin(k * Math.PI * 2) * 0.06; });
    actor.face = 1;
    yield* reachTo(actor, 0.4, [216, 150], 0);
    yield* tween(2.2, (k) => { pose.prop = Math.sin(k * Math.PI * 4) * 0.34; pose.lean = Math.sin(k * Math.PI * 4) * 0.03; }, (k) => k);
    yield* settle(actor, 0.4);
    if (actor.leaving) return;
    yield* wait(random(0.3, 0.8));
  }
}

/** 지도를 지휘봉으로 짚으며 작전을 짠다. */
function* pointMap(actor) {
  const { pose } = actor;
  while (true) {
    yield* walk(actor, ...actor.role.home);
    actor.face = 1;
    const marks = actor.leaving ? [[232, 186, 1.5]] : [[232, 186, 1.5], [238, 196, 1.7], [228, 178, 1.35]];
    for (const [x, y, turn] of marks) {
      yield* reachTo(actor, 0.5, [x, y], turn);
      yield* tween(0.7, (k) => { pose.prop = turn + Math.sin(k * Math.PI * 4) * 0.05; pose.lean = 0.06; pose.head = 0.04; });
    }
    yield* settle(actor, 0.4);
    if (actor.leaving) return;
    // 한 발 물러나 수염을 쓰다듬듯 생각에 잠긴다.
    yield* walk(actor, actor.x - 40, actor.y + 4, 65);
    actor.face = 1;
    yield* tween(1.6, (k) => { pose.head = Math.sin(k * Math.PI) * -0.1; });
    yield* nod(actor);
    yield* wait(0.4);
  }
}

/** 지붕에 얹을 철갑판을 두드린다. */
function* hammerPlate(actor) {
  const { pose } = actor;
  while (true) {
    yield* walk(actor, ...actor.role.home);
    actor.face = -1;
    let blows = actor.leaving ? 1 : 4;
    while (blows > 0) {
      yield* tween(0.42, (k) => { pose.hand = [lerp(214, 206, k), lerp(206, 166, k)]; pose.prop = lerp(0, -0.75, k); pose.lean = -0.08 * k; pose.squash = 1 + 0.02 * k; });
      yield* wait(0.08);
      yield* tween(0.15, (k) => { pose.hand = [lerp(206, 226, k), lerp(166, 206, k)]; pose.prop = lerp(-0.75, 0.95, k); pose.lean = lerp(-0.08, 0.13, k); pose.squash = lerp(1.02, 0.96, k); }, (k) => k * k);
      sparks(866, 540);
      yield* wait(0.18);
      yield* settle(actor, 0.3);
      blows = actor.leaving ? 0 : blows - 1;
    }
    if (actor.leaving) return;
    // 쌓아 둔 널빤지를 고르러 다녀온다.
    yield* path(actor, [[916, 540], [896, 492], [776, 490]], 80);
    yield* tween(0.35, (k) => { pose.squash = 1 - 0.07 * k; pose.lean = 0.1 * k; });
    chips(738, 508, 4);
    yield* settle(actor, 0.3);
    yield* path(actor, [[896, 492], [916, 540]], 80);
  }
}

/** 화포를 돌아가며 꽂을대로 닦는다. */
function* swabCannon(actor) {
  const { pose } = actor;
  const spots = [[990, 516], [1176, 540], [916, 490]];
  for (let at = 0; ; at += 1) {
    const [x, y] = spots[at % spots.length];
    yield* walk(actor, x, y, 85);
    actor.face = at % spots.length === 2 ? -1 : 1;
    yield* tween(0.35, (k) => { pose.prop = -0.5 * k; pose.propY = -10 * k; });
    for (let stroke = 0; stroke < 4; stroke += 1) {
      yield* tween(0.45, (k) => { pose.propX = 16 * k; pose.propY = -10 + 9 * k; pose.lean = 0.07 * k; });
      const [dustX, dustY] = actor.point(276, 268);
      emit({ kind: 'smoke', x: dustX, y: dustY, vx: random(-8, 8), vy: random(-16, -6), life: random(0.8, 1.3), size: random(6, 9), grow: 9, color: '92,84,74', alpha: 0.32 });
      yield* tween(0.45, (k) => { pose.propX = 16 * (1 - k); pose.propY = -1 - 9 * k; pose.lean = 0.07 * (1 - k); });
      if (actor.leaving && stroke >= 1) break;
    }
    yield* settle(actor, 0.3);
    if (actor.leaving) return;
    yield* nod(actor, 1);
    yield* wait(0.3);
  }
}

/** 장부를 넘기며 포환과 화약통의 수를 맞춰 본다. */
function* checkLedger(actor) {
  const { pose } = actor;
  const spots = [[1306, 774], [1312, 716]];
  for (let at = 0; ; at += 1) {
    const [x, y] = spots[at % 2];
    yield* walk(actor, x, y, 80);
    actor.face = -1;
    for (let line = 0; line < 3; line += 1) {
      yield* tween(0.9, (k) => { pose.head = 0.09 * Math.sin(k * Math.PI); pose.headDy = 4 * Math.sin(k * Math.PI); pose.propY = -4 * Math.sin(k * Math.PI); });
      yield* tween(0.5, (k) => { pose.head = -0.06 * Math.sin(k * Math.PI); });
      if (actor.leaving) break;
    }
    if (actor.leaving) { yield* settle(actor, 0.3); return; }
    if (Math.random() < 0.5) float(actor.x + 20, actor.y - 150, '✓');
    yield* nod(actor);
    yield* wait(0.3);
  }
}

/** 화약통을 화포 옆으로 나른다. */
function* carryKeg(actor) {
  const { pose } = actor;
  while (true) {
    yield* path(actor, [[800, 650], [1000, 650], [1180, 716]], 75);
    yield* tween(0.35, (k) => { pose.lean = 0.1 * k; pose.squash = 1 - 0.07 * k; pose.propY = 10 * k; });
    puff(actor.x + 14, actor.y - 4, 6, '222,196,150');
    yield* wait(0.3);
    yield* settle(actor, 0.4);
    if (actor.leaving) return;
    yield* path(actor, [[1000, 650], [800, 650]], 90);
    yield* walk(actor, 690, 620, 90);
    yield* tween(0.3, (k) => { pose.squash = 1 - 0.06 * k; });
    yield* settle(actor, 0.3);
    if (actor.leaving) return;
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
  *'analyze>plan'(watch, general) {
    yield* together([watch, path(watch, [[1150, 538], [1040, 558], [1010, 596]])]);
    watch.face = 1;
    yield* together([watch, call(watch, '!')], [general, wait(0.4)]);
    yield* together([general, nod(general)]);
  },
  *'plan>implement'(general, smith) {
    float(general.x - 34, general.y - 165, '!');
    yield* together([general, wave(general)], [smith, wait(0.9)]);
    yield* together([smith, hops(smith)]);
  },
  *'implement>verify'(smith, gunner) {
    yield* together([smith, goHome(smith)], [gunner, walk(gunner, 1000, 580, 125)]);
    yield* together([smith, nod(smith)]);
  },
  /** 검증이 실패해 다시 고치러 갈 때 */
  *'verify>implement'(gunner, smith) {
    yield* together([gunner, walk(gunner, 1000, 580, 125)]);
    yield* together([gunner, call(gunner, '!')], [smith, wait(0.5)]);
    yield* together([smith, nod(smith)]);
  },
  *'verify>review'(gunner, clerk) {
    yield* together([gunner, path(gunner, [[1010, 556], [1010, 652], [1096, 704]])]);
    yield* together([gunner, call(gunner, '✓')], [clerk, wait(0.4)]);
    yield* together([clerk, nod(clerk)]);
  },
  *'review>commit'(clerk, porter) {
    float(clerk.x + 24, clerk.y - 150, '♪');
    yield* together([clerk, nod(clerk, 3)], [porter, wait(0.6)]);
    yield* together([porter, hops(porter, 2, 14)]);
  },
};

// ── 배경 인물 ────────────────────────────────────────
// 작업과 상관없이 늘 제 일을 한다. 북소리와 노가 맞도록 한 번 젓는 시간을 함께 쓴다.

const STROKE = 3.6;
/** 노를 젓는 정도. -1은 다 당긴 때, 1은 다 민 때다. 물결도 이것을 따라 그린다. */
let pull = 0;

function* rowOar(actor) {
  const { pose } = actor;
  const late = (actor.role.home[0] % 7) * 0.012;
  while (true) {
    yield* tween(STROKE, (k) => {
      const swing = Math.sin((k - late) * Math.PI * 2);
      pull = swing;
      pose.prop = swing * 0.2;
      pose.lean = -swing * 0.07;
      pose.head = swing * 0.04;
      pose.squash = 1 - 0.02 * Math.abs(swing);
    }, (k) => k);
    if (Math.random() < 0.03) float(actor.x - 14, actor.y - 118, '영차');
  }
}

/** 노 젓는 박자에 맞춰 북을 친다. 가끔 용머리가 연기를 뿜는다. */
function* beatDrum(actor) {
  const { pose } = actor;
  for (let bar = 1; ; bar += 1) {
    // 노와 박자가 어긋나지 않게 한 번 젓는 시간을 통째로 쓰고, 그 안에서 세 번 치고 한 번 쉰다.
    yield* tween(STROKE, (k) => {
      const at = Math.min(3, Math.floor(k * 4));
      const part = k * 4 - at;
      // 천천히 들었다가 내려친다.
      const up = at === 3 ? 0 : part < 0.7 ? Math.sin((part / 0.7) * Math.PI * 0.5) : 1 - (part - 0.7) / 0.3;
      pose.prop = at % 2 ? 0 : -0.85 * up;
      pose.propX = at % 2 ? -0.85 * up : 0;
      pose.lean = 0.05 - 0.06 * up;
      pose.headDy = 3 * (1 - up);
    }, (k) => k);
    if (bar % 3 === 0) float(actor.x + 66, actor.y - 118, '둥');
    if (bar % 4 === 0) breathe();
  }
}

/** 용머리의 입에서 나오는 연기 */
function breathe() {
  for (let i = 0; i < 9; i += 1) emit({ kind: 'smoke', x: MOUTH[0] - i * 3, y: MOUTH[1] + random(-5, 5), vx: random(-30, -12), vy: random(-16, -4), life: random(2.2, 3.6), size: random(8, 13), grow: 13, color: '236,232,222', alpha: 0.4 });
}

/** 솥을 젓다가 이마를 닦듯 고개를 든다. */
function* stirPot(actor) {
  const { pose } = actor;
  while (true) {
    for (let round = 0; round < 5; round += 1) {
      yield* tween(1.7, (k) => { pose.propX = Math.sin(k * Math.PI * 2) * 9; pose.propY = Math.cos(k * Math.PI * 2) * 5 - 5; pose.lean = 0.06 + Math.sin(k * Math.PI * 2) * 0.02; }, (k) => k);
    }
    yield* settle(actor, 0.4);
    if (Math.random() < 0.5) float(actor.x - 10, actor.y - 118, '♪');
    yield* tween(1.4, (k) => { pose.head = -0.09 * Math.sin(k * Math.PI); });
    yield* wait(random(0.4, 1.2));
  }
}

/** 창을 들고 가운데 길을 오간다. */
function* patrol(actor) {
  const { pose } = actor;
  const way = [[846, 508], [1010, 536], [1160, 536]];
  while (true) {
    for (const stops of [way, [...way].reverse()]) {
      yield* path(actor, stops, 46);
      yield* tween(2.4, (k) => { pose.head = Math.sin(k * Math.PI * 2) * 0.06; });
      yield* wait(random(1.5, 4));
    }
  }
}

/** 화포 옆에서 포문 밖을 내다보고 조준을 살핀다. */
function* aimCannon(actor) {
  const { pose } = actor;
  while (true) {
    yield* tween(2.6, (k) => { pose.lean = 0.08 * Math.sin(k * Math.PI); pose.squash = 1 - 0.04 * Math.sin(k * Math.PI); pose.head = 0.05 * Math.sin(k * Math.PI * 2); });
    yield* settle(actor, 0.3);
    yield* wait(random(1.5, 3));
    actor.face = -actor.face;
    yield* wait(random(1.5, 3));
    actor.face = -actor.face;
  }
}

/** 뱃전에 노를 건 자리. 노 젓는 사람은 그 왼쪽 안에 선다. */
const LOCKS = [[552, 747], [709, 765], [866, 784], [1026, 802], [1186, 821]];
const NPC = 0.8;
const extras = [
  ...LOCKS.map(([x, y], at) => ({ rig: at % 2 ? 'oarsman' : 'rower', home: [x - 26, y - 10], work: rowOar, size: NPC })),
  { rig: 'drummer', home: [1344, 648], work: beatDrum, size: NPC },
  { rig: 'cook', home: [692, 546], work: stirPot, size: NPC, face: -1 },
  { rig: 'guard', home: [846, 508], work: patrol, size: NPC },
  { rig: 'gunner', home: [764, 470], work: aimCannon, size: NPC, face: -1 },
];

// ── 바다 ─────────────────────────────────────────────

const MOUTH = [168, 386];

/** 바다 위에서 천천히 나타났다 사라지는 잔물결 */
const RIPPLES = [
  [70, 520], [190, 700], [90, 900], [260, 1130], [640, 1110], [760, 1040], [860, 1160], [1010, 1140], [1240, 1130],
  [1330, 1050], [1400, 1160], [1840, 420], [1780, 780], [1830, 960], [1800, 1140], [1740, 640],
];
function drawArc(pen, x, y, half, alpha) {
  pen.strokeStyle = `rgba(235,250,252,${alpha})`;
  pen.beginPath();
  pen.moveTo(x - half, y);
  pen.quadraticCurveTo(x, y - 7, x + half, y);
  pen.stroke();
}
function drawWater(pen, clock) {
  pen.save();
  pen.lineCap = 'round';
  pen.lineWidth = 3;
  RIPPLES.forEach(([x, y], at) => {
    const beat = Math.sin(clock * 0.7 + at * 1.9);
    if (beat > 0) drawArc(pen, x, y, 12 + beat * 14, 0.38 * beat);
  });
  // 노 끝에서 퍼지는 물결
  for (const [x, y] of LOCKS) for (const ring of [0, 1]) drawArc(pen, x + 62 - pull * 30, y + 156 + ring * 13, 24 + ring * 12, 0.5 - ring * 0.2);
  pen.restore();
}

export const scene = {
  name: '거북선',
  sheet: '/scenes/turtle/parts.webp',
  parts: PARTS,
  rigs: RIGS,
  picture: (season) => `/scenes/turtle/${season}.webp`,
  /** 배 둘레가 모두 바다이므로 뒷배경도 바다를 쓴다. */
  backdrop: (season) => `/scenes/turtle/sea-${season}.webp`,
  scale: (y) => 0.46 + ((y - 440) * 0.1) / 360,
  roles: {
    analyze: { rig: 'flag', job: '바다 살피고 깃발로 알리기', home: [1320, 492], work: keepWatch },
    plan: { rig: 'general', job: '지도 짚으며 작전 짜기', home: [1086, 636], work: pointMap },
    implement: { rig: 'hammer', job: '철갑판 고치기', home: [916, 596], work: hammerPlate },
    verify: { rig: 'rammer', job: '화포 닦고 점검하기', home: [990, 516], work: swabCannon },
    review: { rig: 'ledger', job: '장부와 맞춰 보기', home: [1306, 774], work: checkLedger },
    commit: { rig: 'keg', job: '화약통 나르기', home: [756, 634], work: carryKeg },
    rest: { rig: 'nap', job: '낮잠', home: [1418, 780] },
  },
  extras,
  handoff,
  center: [985, 640],
  lanterns: [[784, 273], [1331, 335]],
  fires: [[606, 537]],
  steam: [[611, 466]],
  /** 무대가 여럿일 때 이 선을 따라 오려 한 풍경에 늘어놓는다. soft는 가장자리를 흐리는 너비, sign은 LLM 이름을 놓을 자리다. */
  cut: {
    outline: [
      [88, 290], [150, 220], [270, 165], [380, 150], [560, 112], [600, 170], [1555, 230], [1610, 195], [1700, 210], [1825, 290], [1745, 380], [1725, 480], [1815, 450],
      [1810, 560], [1720, 610], [1690, 905], [1640, 960], [1270, 985], [900, 945], [600, 915], [330, 840], [265, 690], [245, 480], [265, 430], [150, 425], [100, 380],
    ],
    soft: 18,
    sign: [960, 975],
  },
  /** 무대에 남아 다음 동작으로 이어지는 것. 무대가 여럿이면 무대마다 따로 둔다. */
  ground: {
    fresh: () => ({ pull: 0 }),
    read: () => ({ pull }),
    use: (saved) => { ({ pull } = saved); },
  },
  drawGround(pen, sheet, clock) {
    drawWater(pen, clock);
  },
};
