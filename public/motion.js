import { float } from './particles.js';

// 어느 디오라마에서나 쓰는 캐릭터 움직임. 동작은 제너레이터로 쓴다.
// yield마다 한 장면이 지나가고, 지난 시간(초)을 돌려받는다.

export const lerp = (a, b, k) => a + (b - a) * k;
export const ease = (k) => (k < 0.5 ? 2 * k * k : 1 - (2 - 2 * k) ** 2 / 2);
export const random = (a, b) => a + Math.random() * (b - a);

export function restPose() {
  return { hop: 0, lean: 0, squash: 1, head: 0, headDy: 0, legL: 0, legR: 0, prop: 0, propX: 0, propY: 0, hand: null, sway: 0, bubble: 1 };
}

export function* tween(seconds, step, curve = ease) {
  let passed = 0;
  while (passed < seconds) {
    passed += yield;
    step(curve(Math.min(1, passed / seconds)));
  }
}

export function* wait(seconds) {
  yield* tween(seconds, () => {});
}

export function* walk(actor, x, y, speed = 95) {
  const [fromX, fromY] = [actor.x, actor.y];
  const distance = Math.hypot(x - fromX, (y - fromY) * 1.5);
  if (distance < 3) return;
  if (Math.abs(x - fromX) > 6) actor.face = Math.sign(x - fromX) * actor.front;
  let gone = 0;
  let stepPhase = 0;
  while (gone < distance) {
    const dt = yield;
    gone = Math.min(distance, gone + speed * dt * Math.min(1, 0.35 + gone / 40, 0.35 + (distance - gone) / 30));
    stepPhase += dt * speed * 0.092;
    actor.x = lerp(fromX, x, gone / distance);
    actor.y = lerp(fromY, y, gone / distance);
    const swing = Math.sin(stepPhase);
    const { pose } = actor;
    pose.legL = Math.max(0, swing) * 11;
    pose.legR = Math.max(0, -swing) * 11;
    pose.hop = Math.abs(swing) * 5;
    pose.lean = swing * 0.035;
    pose.head = -swing * 0.03;
    pose.sway = Math.sin(stepPhase - 0.7);
  }
  yield* settle(actor, 0.18);
}

/** 지금 자세에서 기본 자세로 부드럽게 돌아온다. */
export function* settle(actor, seconds = 0.3) {
  const from = { ...actor.pose };
  const to = restPose();
  yield* tween(seconds, (k) => {
    for (const name of Object.keys(to)) if (typeof to[name] === 'number') actor.pose[name] = lerp(from[name], to[name], k);
    if (from.hand) actor.pose.hand = from.hand.map((value, index) => lerp(value, actor.rig.hand[index], k));
  });
}

export function* goHome(actor) {
  const [x, y] = actor.role.home;
  yield* settle(actor, 0.25);
  yield* walk(actor, x, y);
  actor.face = actor.front;
  actor.role.arrive?.(actor);
  yield* settle(actor);
}

/** 확인을 기다릴 때: 가끔 폴짝 뛰어 알린다. */
export function* callUser(actor) {
  yield* goHome(actor);
  while (true) {
    for (let jump = 0; jump < 2; jump += 1) {
      yield* tween(0.14, (k) => { actor.pose.squash = 1 - 0.07 * k; });
      yield* tween(0.36, (k) => { const up = Math.sin(k * Math.PI); actor.pose.hop = up * 26; actor.pose.squash = 0.93 + 0.1 * Math.min(1, k * 3); actor.pose.legL = up * 7; actor.pose.legR = up * 5; }, (k) => k);
      yield* settle(actor, 0.14);
    }
    yield* wait(1.8);
  }
}

export function* droop(actor) {
  yield* goHome(actor);
  yield* tween(0.5, (k) => { actor.pose.head = 0.1 * k; actor.pose.headDy = 5 * k; actor.pose.squash = 1 - 0.04 * k; });
  while (true) yield* tween(1.4, (k) => { actor.pose.head = 0.1 + Math.sin(k * Math.PI * 2) * 0.05; });
}

export function* celebrate(actor, [x, y]) {
  yield* walk(actor, x, y);
  actor.face = actor.front;
  for (let jump = 0; jump < 3; jump += 1) {
    yield* tween(0.42, (k) => { const up = Math.sin(k * Math.PI); actor.pose.hop = up * 30; actor.pose.lean = up * 0.05 * (jump % 2 ? 1 : -1); }, (k) => k);
  }
  yield* settle(actor);
  while (true) yield* wait(10);
}

export function* nap(actor) {
  while (true) {
    yield* tween(3.4, (k) => {
      const breath = Math.sin(k * Math.PI * 2 - Math.PI / 2) * 0.5 + 0.5;
      actor.pose.squash = 1 + breath * 0.02;
      actor.pose.head = 0.03 + breath * 0.025;
      actor.pose.bubble = 0.35 + breath * 1.15;
    }, (k) => k);
    float(actor.x + 34, actor.y - 150, 'z');
  }
}

/** 여러 캐릭터의 동작을 함께 시작하고 모두 끝날 때까지 기다린다. */
export function* together(...scripts) {
  const started = scripts.map(([actor, script]) => {
    actor.script = script;
    if (script.next().done) actor.script = undefined;
    return [actor, script];
  });
  while (started.some(([actor, script]) => actor.script === script)) yield;
}

export function* path(actor, points, speed = 135) {
  for (const [x, y] of points) yield* walk(actor, x, y, speed);
}

export function* hops(actor, count = 2, height = 20) {
  for (let jump = 0; jump < count; jump += 1) {
    yield* tween(0.32, (k) => { const up = Math.sin(k * Math.PI); actor.pose.hop = up * height; actor.pose.legL = up * 6; actor.pose.legR = up * 4; }, (k) => k);
  }
  yield* settle(actor, 0.12);
}

export function* nod(actor, count = 2) {
  yield* tween(0.36 * count, (k) => { const down = Math.sin(k * Math.PI * count) ** 2; actor.pose.headDy = down * 7; actor.pose.head = down * 0.07; }, (k) => k);
  yield* settle(actor, 0.12);
}

/** 앞 디오라마가 일하는 동작을 따로 정하지 않았을 때: 자기 자리 둘레를 오가며 일한다. */
export function* bustle(actor) {
  const [x, y] = actor.role.home;
  while (true) {
    for (const [dx, dy] of [[56, 8], [-48, 14], [0, 0]]) {
      yield* walk(actor, x + dx, y + dy, 75);
      if (actor.leaving) return;
      yield* nod(actor);
      yield* wait(random(0.3, 0.9));
    }
  }
}
