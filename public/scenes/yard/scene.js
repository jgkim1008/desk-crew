import { goHome, hops, lerp, nod, path, random, settle, together, tween, wait, walk } from '../../motion.js';
import { chips, dust, emit, float, puff, sparks, splash, steam } from '../../particles.js';
import { PARTS } from './parts.js';
import { RIGS } from './rigs.js';

// 마당 디오라마. 이 폴더에는 앞에 놓이는 그림과, 그 그림의 좌표에 맞춘 것만 둔다.
// 계절 풍경, 하늘, 날씨, 시간은 어느 디오라마에서나 함께 쓴다.

/** 장작을 패면 바닥에 남고 빗자루가 쓸어 치우는 나무 조각 */
let litter = [];
let logOnBlock = true;

/** 들고 있던 장작을 모탕에 돌려놓는다. */
function putLogBack(actor) {
  if (!actor.carrying) return;
  actor.carrying = false;
  logOnBlock = true;
}

// ── 일하는 동작 ──────────────────────────────────────
// 되풀이하다가, actor.leaving이 켜지면 하던 것을 마무리하고 끝난다.

function* chopWood(actor) {
  const { pose } = actor;
  let split = false;
  while (true) {
    if (!logOnBlock) {
      // 새 장작을 가지러 모탕 뒤쪽으로 다녀온다.
      yield* walk(actor, 640, 646);
      if (actor.leaving && split) return;
      yield* walk(actor, 553, 642);
      if (actor.leaving && split) return;
      yield* tween(0.3, (k) => { pose.squash = 1 - 0.07 * k; pose.lean = 0.12 * k; });
      actor.carrying = true;
      yield* settle(actor, 0.3);
      yield* walk(actor, 640, 646);
    }
    yield* walk(actor, 694, 694);
    actor.face = -1;
    if (!logOnBlock) {
      yield* wait(0.25);
      logOnBlock = true;
      actor.carrying = false;
      puff(594, 668, 5, '214,186,144');
    }
    const blows = 3;
    for (let blow = 1; blow <= blows; blow += 1) {
      if (actor.leaving) blow = blows;
      yield* tween(0.55, (k) => { pose.prop = lerp(0, -0.42, k); pose.propY = -34 * k; pose.propX = 10 * k; pose.lean = -0.1 * k; pose.head = -0.05 * k; pose.squash = 1 + 0.03 * k; });
      yield* wait(0.14);
      yield* tween(0.13, (k) => { pose.prop = lerp(-0.42, 0.72, k); pose.propY = lerp(-34, 2, k); pose.propX = lerp(10, 12, k); pose.lean = lerp(-0.1, 0.17, k); pose.head = lerp(-0.05, 0.07, k); pose.squash = lerp(1.03, 0.95, k); }, (k) => k * k);
      chips(594, 660, blow === blows ? 16 : 7);
      if (blow === blows) {
        logOnBlock = false;
        split = true;
        splitLog();
      }
      yield* wait(0.2);
      yield* settle(actor, 0.35);
      yield* wait(random(0.05, 0.25));
    }
    if (actor.leaving) return;
    yield* wait(0.3);
  }
}

function* sweepYard(actor) {
  const { pose } = actor;
  const spots = [[848, 836], [886, 745], [836, 682], [800, 738], [900, 850]];
  let at = 0;
  while (true) {
    const messy = litter.length > 0;
    const [x, y] = messy ? [764, 722] : spots[at % spots.length];
    at += 1;
    yield* walk(actor, x, y, messy ? 110 : 80);
    actor.face = messy || at % 2 ? 1 : -1;
    for (let stroke = 0; stroke < 5; stroke += 1) {
      yield* tween(0.34, (k) => { pose.prop = lerp(-0.26, 0.34, k); pose.lean = lerp(0.05, -0.07, k); pose.head = lerp(0.03, -0.02, k); pose.propX = lerp(6, -4, k); });
      const brush = actor.point(590, 398);
      dust(brush[0], brush[1], -actor.face);
      if (messy) sweepLitter(brush[0]);
      const step = actor.x - actor.face * 5;
      const from = actor.x;
      yield* tween(0.36, (k) => {
        pose.prop = lerp(0.34, -0.26, k); pose.lean = lerp(-0.07, 0.05, k); pose.head = lerp(-0.02, 0.03, k); pose.propX = lerp(-4, 6, k);
        actor.x = lerp(from, step, k); pose.legL = Math.sin(k * Math.PI) * 6;
      });
      if (actor.leaving && stroke >= 1 && !(messy && litter.length)) break;
    }
    yield* settle(actor, 0.2);
    if (actor.leaving) return;
    yield* wait(0.3);
  }
}

function* stirPot(actor) {
  const { pose } = actor;
  while (true) {
    yield* walk(actor, 818, 506);
    actor.face = -1;
    yield* tween(0.4, (k) => { pose.hand = [lerp(actor.rig.hand[0], 262, k), lerp(actor.rig.hand[1], 206, k)]; pose.prop = lerp(0, -2.55, k); });
    let turn = 0;
    while (turn < Math.PI * 2 * (actor.leaving ? 1 : 5)) {
      turn += (yield) * 4.2;
      pose.hand = [262 + Math.cos(turn) * 9, 206 + Math.sin(turn) * 5];
      pose.prop = -2.55 + Math.sin(turn) * 0.16;
      pose.lean = Math.cos(turn) * 0.03 + 0.03;
      pose.head = Math.sin(turn) * 0.03;
      if (Math.random() < 0.05) steam(762, 392);
    }
    // 한 술 떠서 간을 본다.
    yield* tween(0.45, (k) => { pose.hand = [lerp(262, 246, k), lerp(206, 236, k)]; pose.prop = lerp(-2.55, 0.62, k); });
    yield* tween(0.7, (k) => { pose.headDy = Math.sin(k * Math.PI * 4) * 1.6; pose.squash = 1 + Math.sin(k * Math.PI * 4) * 0.012; });
    yield* settle(actor, 0.3);
    if (actor.leaving) return;
    // 장작을 하나 집어 아궁이에 넣는다.
    yield* walk(actor, 916, 496);
    yield* tween(0.3, (k) => { pose.squash = 1 - 0.08 * k; pose.lean = 0.1 * k; });
    yield* settle(actor, 0.25);
    yield* walk(actor, 876, 498);
    actor.face = 1;
    yield* tween(0.25, (k) => { pose.lean = -0.1 * k; pose.squash = 1 - 0.05 * k; });
    sparks(870, 436);
    yield* settle(actor, 0.3);
  }
}

function* fetchWater(actor) {
  const { pose } = actor;
  const dip = function* (x, y) {
    yield* tween(0.4, (k) => { pose.squash = 1 - 0.09 * k; pose.propY = 7 * k; });
    splash(x, y);
    yield* wait(0.45);
    yield* settle(actor, 0.45);
    yield* tween(0.8, (k) => { pose.sway = Math.sin(k * Math.PI * 4) * (1 - k); });
  };
  while (true) {
    yield* walk(actor, 1086, 696);
    yield* dip(1172, 676);
    if (actor.leaving) return;
    yield* walk(actor, 962, 690, 80);
    yield* walk(actor, 868, 606, 80);
    if (actor.leaving) return;
    yield* dip(790, 582);
    yield* walk(actor, 962, 690, 100);
  }
}

function* tasteFood(actor) {
  const { pose } = actor;
  while (true) {
    // 밥을 떠서 입으로 가져가 꼭꼭 씹는다.
    yield* tween(0.4, (k) => { pose.propX = -22 * k; pose.propY = 20 * k; pose.prop = -0.25 * k; pose.head = 0.04 * k; });
    yield* wait(0.12);
    yield* tween(0.45, (k) => { pose.propX = -22 * (1 - k); pose.propY = 20 * (1 - k); pose.prop = -0.25 * (1 - k); pose.head = 0.04 * (1 - k); });
    yield* tween(1.1, (k) => { pose.headDy = Math.sin(k * Math.PI * 8) * 1.8; pose.squash = 1 + Math.sin(k * Math.PI * 8) * 0.01; pose.propX = 5 * Math.sin(k * Math.PI); }, (k) => k);
    if (actor.leaving) return;
    if (Math.random() < 0.4) {
      yield* tween(0.9, (k) => { pose.head = Math.sin(k * Math.PI * 4) * 0.07; pose.lean = Math.sin(k * Math.PI * 2) * 0.03; });
      float(actor.x + 20, actor.y - 135, '♪');
    }
  }
}

function* carryWood(actor) {
  const { pose } = actor;
  while (true) {
    yield* walk(actor, 604, 590, 75);
    yield* tween(0.35, (k) => { pose.squash = 1 - 0.06 * k; });
    yield* settle(actor, 0.3);
    yield* walk(actor, 880, 560, 75);
    yield* walk(actor, 930, 498, 75);
    yield* tween(0.35, (k) => { pose.lean = 0.12 * k; pose.squash = 1 - 0.08 * k; });
    puff(930, 440, 8, '214,186,144');
    yield* wait(0.3);
    yield* settle(actor, 0.4);
    if (actor.leaving) return;
    yield* walk(actor, 880, 560, 100);
  }
}

// ── 넘겨주기 ─────────────────────────────────────────
// 단계가 바뀔 때 앞 캐릭터와 다음 캐릭터가 함께 하는 짧은 장면

/** 길어 온 물을 가마솥에 붓는다. */
function* pourWater(actor) {
  const { pose } = actor;
  yield* path(actor, actor.x > 940 ? [[962, 690], [868, 606], [706, 524]] : [[706, 524]]);
  actor.face = 1;
  yield* tween(0.35, (k) => { pose.lean = 0.16 * k; pose.propY = -12 * k; pose.hop = 5 * k; });
  let poured = 0;
  while (poured < 0.7) {
    poured += yield;
    emit({ kind: 'spark', x: actor.x + 66 + random(-5, 5), y: 452, vx: random(-4, 14), vy: random(-190, -160), gravity: 420, life: 0.62, size: random(2.5, 4.5), color: '150,205,225' });
  }
  for (let i = 0; i < 9; i += 1) steam(760, 390);
  yield* settle(actor, 0.35);
}

/** 국자를 들어 흔든다. */
function* beckon(actor) {
  const { pose, rig } = actor;
  yield* goHome(actor);
  yield* tween(0.25, (k) => { pose.hand = [lerp(rig.hand[0], 262, k), lerp(rig.hand[1], 200, k)]; pose.prop = lerp(0, -2.2, k); });
  yield* tween(0.9, (k) => { pose.prop = -2.2 + Math.sin(k * Math.PI * 6) * 0.4; pose.lean = Math.sin(k * Math.PI * 6) * 0.03; }, (k) => k);
  yield* settle(actor, 0.25);
}

function* call(actor, mark) {
  float(actor.x + 26, actor.y - 150, mark);
  yield* hops(actor);
}

const handoff = {
  *'analyze>plan'(water, ladle) {
    yield* together([water, pourWater(water)]);
    yield* together([ladle, nod(ladle)]);
  },
  *'plan>implement'(ladle, axe) {
    float(ladle.x - 34, ladle.y - 165, '!');
    yield* together([ladle, beckon(ladle)], [axe, wait(0.9)]);
    yield* together([axe, hops(axe)]);
  },
  *'implement>verify'(axe, broom) {
    yield* together([axe, goHome(axe)], [broom, walk(broom, 764, 722, 125)]);
    yield* together([axe, nod(axe)]);
  },
  /** 검증이 실패해 다시 고치러 갈 때 */
  *'verify>implement'(broom, axe) {
    yield* together([broom, walk(broom, 772, 708, 125)]);
    yield* together([broom, call(broom, '!')], [axe, wait(0.5)]);
    yield* together([axe, nod(axe)]);
  },
  *'verify>review'(broom, table) {
    yield* together([broom, path(broom, [[886, 640]])]);
    yield* together([broom, call(broom, '✓')], [table, wait(0.4)]);
    yield* together([table, nod(table)]);
  },
  *'review>commit'(table, jige) {
    float(table.x + 24, table.y - 135, '♪');
    yield* together([table, nod(table, 3)], [jige, wait(0.6)]);
    yield* together([jige, hops(jige, 2, 14)]);
  },
};

// ── 마당에 놓인 것 ───────────────────────────────────

function splitLog() {
  for (let i = 0; i < 4 && litter.length < 14; i += 1) {
    litter.push({ x: random(634, 704), y: random(702, 738), angle: random(0, 3), size: random(6, 11), color: Math.random() < 0.6 ? '#dcb482' : '#85502e' });
  }
  for (const side of [-1, 1]) emit({ kind: 'half', piece: PARTS.log, side, x: 594 + side * 8, y: 672, vx: side * random(70, 100), vy: random(-120, -90), gravity: 480, life: 0.75, spin: side * 5 });
}

/** 빗자루에 가까운 조각부터 쓸려 나간다. */
function sweepLitter(x) {
  litter.sort((a, b) => Math.abs(b.x - x) - Math.abs(a.x - x));
  for (const piece of litter.splice(-Math.max(3, Math.ceil(litter.length / 3)))) {
    emit({ kind: 'chip', x: piece.x, y: piece.y, vx: random(-90, -30), vy: random(-60, -20), gravity: 200, life: 0.5, size: piece.size, spin: random(-8, 8), color: '200,160,110' });
  }
}

function drawLitter(pen) {
  for (const { x, y, angle, size, color } of litter) {
    pen.save();
    pen.translate(x, y);
    pen.scale(1, 0.6);
    pen.rotate(angle);
    pen.fillStyle = 'rgba(62,38,16,0.3)';
    pen.fillRect(-size / 2 + 1, -size / 5 + 2, size, size / 2.5);
    pen.fillStyle = color;
    pen.fillRect(-size / 2, -size / 5, size, size / 2.5);
    pen.restore();
  }
}

export const scene = {
  name: '한옥 마당',
  sheet: '/scenes/yard/parts.webp',
  parts: PARTS,
  rigs: RIGS,
  /** 계절마다 그림이 다르다. 한 장만 있으면 계절과 상관없이 같은 주소를 돌려주면 된다. */
  picture: (season) => `/scenes/yard/${season}.webp`,
  /** 멀리(위쪽) 있을수록 작게 보인다. */
  scale: (y) => 0.5 + ((y - 505) * 0.12) / 328,
  /** home은 서 있는 자리, work는 일하는 동작, rig는 캐릭터다. */
  roles: {
    analyze: { rig: 'water', job: '물 길어 나르기', home: [1000, 742], work: fetchWater },
    plan: { rig: 'ladle', job: '가마솥 젓기', home: [818, 506], work: stirPot },
    implement: { rig: 'axe', job: '장작 패기', home: [692, 662], work: chopWood, arrive: putLogBack },
    verify: { rig: 'broom', job: '마당 쓸기', home: [848, 836], work: sweepYard },
    review: { rig: 'eat', job: '맛보기', home: [966, 566], work: tasteFood },
    commit: { rig: 'jige', job: '나뭇짐 나르기', home: [604, 590], work: carryWood },
    rest: { rig: 'sleep', job: '낮잠', home: [1084, 872] },
  },
  handoff,
  /** 일이 끝나면 모여 기뻐하는 자리 */
  center: [880, 640],
  /** 저녁과 밤에 켜지는 등불과 창문, 늘 타는 불, 김이 나는 곳 */
  lanterns: [[666, 350], [1174, 328], [1326, 390]],
  windows: [[580, 412], [1140, 320], [1250, 350], [1390, 410]],
  fires: [[869, 432], [797, 465]],
  steam: [[762, 392]],
  /** 무대가 여럿일 때 이 선을 따라 오려 한 풍경에 늘어놓는다. soft는 가장자리를 흐리는 너비, sign은 LLM 이름을 놓을 자리다. */
  cut: {
    outline: [
      [424, 187], [960, 28], [1552, 203], [1552, 228], [1497, 300], [1480, 325], [1497, 334], [1488, 420], [1485, 482], [1499, 480], [1560, 503], [1650, 543], [1645, 624],
      [1708, 653], [1708, 694], [965, 1200], [950, 1200], [213, 694], [213, 652], [273, 621], [272, 542], [374, 505], [350, 490], [321, 486], [303, 460], [284, 428],
      [287, 398], [300, 368], [331, 348], [370, 356], [410, 352], [442, 330], [469, 330], [470, 318], [490, 318], [478, 298], [426, 212],
    ],
    soft: 2,
    shadow: true,
    sign: [960, 1010],
  },
  /** 무대에 남아 다음 동작으로 이어지는 것. 무대가 여럿이면 무대마다 따로 둔다. */
  ground: {
    fresh: () => ({ litter: [], logOnBlock: true }),
    read: () => ({ litter, logOnBlock }),
    use: (saved) => { ({ litter, logOnBlock } = saved); },
  },
  /** 캐릭터보다 먼저 바닥에 그릴 것 */
  drawGround(pen, sheet) {
    drawLitter(pen);
    if (!logOnBlock) return;
    const [x, y, w, height] = PARTS.log;
    pen.drawImage(sheet, x, y, w, height, 572, 645, w, height);
  },
};
