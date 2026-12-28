// 거북선에 탄 사람들의 기준점과, 도구를 쥔 모습을 그리는 방법. 좌표는 art/army.glsl의 한 칸(300×320)이다.
// 두 발 사이가 (150, 300)이고, 도구의 손잡이와 팔의 어깨는 (150, 150)에 그려져 있다.

const base = { foot: [150, 300], neck: [150, 184], hips: [131, 168], hip: 245, arm: { pivot: [150, 152], length: 45 } };
const SHOULDER = [180, 192];
const FAR = [128, 196];

/** 한 손으로 도구를 쥔다. tilt는 가만히 있을 때의 기울기다. */
const oneHand = (tilt) => (actor, target) => {
  const { hand, prop, propX, propY } = actor.pose;
  const at = [hand[0] + propX, hand[1] + propY];
  actor.part('prop', { pivot: [150, 150], angle: tilt + prop, dx: at[0] - 150, dy: at[1] - 150 }, target);
  actor.reach(SHOULDER, at, target);
};

/** 두 손으로 받쳐 든다. grip은 가운데에서 두 손까지의 거리, [x, y]는 드는 자리다. */
const bothHands = (grip, [x, y]) => (actor, target) => {
  const { propX, propY, sway, lean, prop } = actor.pose;
  const at = [x + propX, y + propY + Math.abs(sway) * 1.5];
  actor.part('prop', { pivot: [150, 150], angle: prop + sway * 0.02 - lean * 0.4, dx: at[0] - 150, dy: at[1] - 150 }, target);
  actor.reach(FAR, [at[0] - grip, at[1] + 6], target);
  actor.reach([184, 194], [at[0] + grip, at[1] + 6], target);
};

/** 노를 뱃전에 건 자리, 그림에서의 노걸이 자리, 노를 늘리는 정도 */
const OAR = { lock: [212, 324], pivot: [85, 150], stretch: 1.85, thick: 1.5 };
/** 노는 뱃전에 걸려 있고 손잡이 쪽이 두 손을 따라 움직인다. pose.prop이 노의 기울기다. */
function row(actor, target) {
  const { lock, pivot, stretch, thick } = OAR;
  const angle = 1.13 + actor.pose.prop;
  target.save();
  target.translate(...lock);
  target.rotate(angle);
  target.scale(stretch, thick);
  target.translate(-pivot[0], -pivot[1]);
  actor.part('rower.prop', {}, target);
  target.restore();
  const grip = (along) => [lock[0] - Math.cos(angle) * along, lock[1] - Math.sin(angle) * along];
  actor.reach(FAR, grip(126), target);
  actor.reach(SHOULDER, grip(98), target);
}

export const RIGS = {
  flag: { ...base, top: 15, hand: [220, 196], held: oneHand(0.12), wide: 300, shift: -22 },
  general: { ...base, top: 8, hand: [216, 202], held: oneHand(0.35), wide: 250, shift: -8 },
  hammer: { ...base, top: 22, hand: [214, 206], held: oneHand(0.25), wide: 250, shift: -8 },
  rammer: {
    ...base, top: 15, hand: [222, 178], wide: 270, shift: -12,
    held(actor, target) {
      const { hand, prop, propX, propY } = actor.pose;
      const at = [hand[0] + propX, hand[1] + propY];
      actor.part('prop', { pivot: [150, 150], angle: prop, dx: at[0] - 150, dy: at[1] - 150 }, target);
      actor.reach([158, 202], [at[0] - Math.sin(prop) * 46, at[1] + Math.cos(prop) * 46], target);
      actor.reach(SHOULDER, at, target);
    },
  },
  ledger: { ...base, top: 20, held: bothHands(36, [176, 222]), wide: 250 },
  keg: { ...base, top: 22, held: bothHands(36, [172, 226]) },
  nap: { ...base, seated: true, top: 15, nose: [174, 150] },
  // 배경 인물
  rower: { ...base, top: 22, held: row },
  oarsman: { ...base, top: 22, held: row },
  drummer: {
    ...base, top: 15, hand: [222, 176],
    held(actor, target) {
      // 두 손의 북채를 번갈아 친다. pose.prop은 오른손, pose.propX는 왼손 북채의 기울기다.
      const { hand, prop, propX } = actor.pose;
      for (const [shoulder, at, turn] of [[FAR, [hand[0] - 26, hand[1] + 26], propX], [SHOULDER, hand, prop]]) {
        actor.part('prop', { pivot: [150, 150], angle: 0.9 + turn, dx: at[0] - 150, dy: at[1] - 150 }, target);
        actor.reach(shoulder, at, target);
      }
    },
  },
  cook: { ...base, top: 31, hand: [224, 158], held: oneHand(-0.9) },
  guard: { ...base, top: 15, hand: [216, 172], held: oneHand(0) },
  gunner: { ...base, top: 15, hand: [216, 200], held: oneHand(0.5) },
};
