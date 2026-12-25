// 마당 캐릭터의 기준점과, 도구를 쥔 모습을 그리는 방법. 좌표는 원본 캐릭터 그림의 것이다.
// foot은 두 발 사이, front가 -1이면 왼쪽을 보고 선다. behind는 몸 뒤, held는 몸 앞에 그린다.

const ARM = { pivot: [1486, 249], length: 44 };

const drawBuckets = (actor, target) => {
  for (const [name, x, turn] of [['bucketL', 1294, 1], ['bucketR', 1592, -1]]) {
    const angle = actor.pose.sway * 0.13 + turn * actor.pose.lean * 0.4;
    target.save();
    target.translate(x, 222);
    target.rotate(angle);
    target.strokeStyle = '#c99b55';
    target.lineWidth = 3.2;
    target.beginPath();
    target.moveTo(0, 0);
    target.lineTo(0, 66 + actor.pose.propY);
    target.stroke();
    target.translate(-x, -222);
    actor.part(name, { dy: actor.pose.propY }, target);
    target.restore();
  }
};

export const RIGS = {
  water: { foot: [1447, 372], neck: [1447, 250], hips: [1422, 1468], top: 95, wide: 370, under: drawBuckets },
  ladle: {
    foot: [187, 370], neck: [187, 250], hips: [168, 214], top: 95, front: -1, hand: [256, 262], arm: ARM,
    held(actor, target) {
      const { hand, prop } = actor.pose;
      actor.part('prop', { pivot: [226, 257], angle: prop, dx: hand[0] - 226, dy: hand[1] - 257 }, target);
      actor.reach([222, 254], hand, target);
    },
  },
  axe: {
    foot: [408, 370], neck: [408, 250], hips: [390, 436], top: 95, front: -1, arm: ARM,
    held(actor, target) {
      const { pose } = actor;
      const pivot = [433, 294];
      const grip = [464 - pivot[0], 249 - pivot[1]];
      const hand = [
        pivot[0] + pose.propX + grip[0] * Math.cos(pose.prop) - grip[1] * Math.sin(pose.prop),
        pivot[1] + pose.propY + grip[0] * Math.sin(pose.prop) + grip[1] * Math.cos(pose.prop),
      ];
      actor.part('prop', { pivot, angle: pose.prop, dx: pose.propX, dy: pose.propY }, target);
      actor.part('grip', { dx: pose.propX, dy: pose.propY }, target);
      actor.reach([444, 250], hand, target);
      if (actor.carrying) actor.part('log', { dx: 387, dy: 48 }, target);
    },
  },
  broom: {
    foot: [693, 374], neck: [693, 250], hips: [668, 720], top: 95,
    held(actor, target) {
      const { pose } = actor;
      actor.part('prop', { pivot: [718, 272], angle: pose.prop, dx: pose.propX, dy: pose.propY }, target);
      actor.part('grip', { dx: pose.propX, dy: pose.propY }, target);
    },
  },
  jige: {
    foot: [955, 376], neck: [950, 248], hips: [940, 984], top: 70, wide: 270, shift: 28,
    behind(actor, target) {
      const { pose } = actor;
      actor.part('prop', { pivot: [930, 300], angle: pose.sway * 0.022 - pose.lean * 0.3, dy: Math.abs(pose.sway) * 1.5 }, target);
    },
  },
  eat: {
    foot: [1171, 384], neck: [1171, 282], seated: true, top: 128,
    held(actor, target) {
      const { pose } = actor;
      actor.part('prop', { pivot: [1207, 291], angle: pose.prop, dx: pose.propX, dy: pose.propY }, target);
    },
  },
  sleep: { foot: [1731, 384], neck: [1731, 282], seated: true, top: 128, nose: [1731, 256] },
};
