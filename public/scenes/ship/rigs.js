// 해적의 기준점과, 도구를 쥔 모습을 그리는 방법. 좌표는 art/crew.glsl의 한 칸(300×320)이다.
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

export const RIGS = {
  spyglass: { ...base, top: 45, hand: [218, 196], held: oneHand(-0.35), wide: 300, shift: -18 },
  quill: { ...base, top: 6, hand: [216, 204], held: oneHand(0) },
  hammer: { ...base, top: 45, hand: [214, 206], held: oneHand(0.25), wide: 260, shift: -10 },
  mop: {
    ...base, top: 45, hand: [222, 178], wide: 270, shift: -12,
    held(actor, target) {
      const { hand, prop, propX, propY } = actor.pose;
      const at = [hand[0] + propX, hand[1] + propY];
      actor.part('prop', { pivot: [150, 150], angle: prop, dx: at[0] - 150, dy: at[1] - 150 }, target);
      actor.reach([158, 202], [at[0] - Math.sin(prop) * 46, at[1] + Math.cos(prop) * 46], target);
      actor.reach(SHOULDER, at, target);
    },
  },
  lens: { ...base, top: 30, hand: [218, 200], held: oneHand(0.15), wide: 250, shift: -8 },
  chest: {
    ...base, top: 24,
    held(actor, target) {
      const { propX, propY, sway, lean } = actor.pose;
      const [dx, dy] = [6 + propX, 76 + propY + Math.abs(sway) * 1.5];
      actor.part('prop', { pivot: [150, 150], angle: sway * 0.02 - lean * 0.4, dx, dy }, target);
      actor.reach(FAR, [102 + dx, 164 + dy], target);
      actor.reach([184, 194], [198 + dx, 160 + dy], target);
    },
  },
  nap: { ...base, seated: true, top: 45, nose: [174, 150] },
};
