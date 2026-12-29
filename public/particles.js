// 톱밥, 먼지, 김, 불티처럼 잠깐 나타났다 사라지는 것들

export let particles = [];
/** 무대마다 제 것을 쓴다. */
export const useParticles = (list) => { particles = list; };
const random = (a, b) => a + Math.random() * (b - a);

export function emit(particle) {
  if (particles.length < 160) particles.push({ age: 0, life: 0.7, vx: 0, vy: 0, gravity: 0, size: 4, grow: 0, spin: 0, angle: 0, ...particle });
}

export function chips(x, y, count) {
  for (let i = 0; i < count; i += 1) emit({ kind: 'chip', x, y, vx: random(-120, 120), vy: random(-190, -60), gravity: 520, life: random(0.45, 0.8), size: random(3, 7), spin: random(-12, 12), color: Math.random() < 0.6 ? '222,184,132' : '132,78,44' });
}
export function puff(x, y, count, color) {
  for (let i = 0; i < count; i += 1) emit({ kind: 'smoke', x: x + random(-14, 14), y, vx: random(-22, 22), vy: random(-26, -6), life: random(0.5, 0.9), size: random(5, 9), grow: 14, color, alpha: 0.5 });
}
export function dust(x, y, direction) {
  for (let i = 0; i < 4; i += 1) emit({ kind: 'smoke', x: x + random(-10, 10), y: y + random(-4, 4), vx: direction * random(14, 60), vy: random(-24, -6), life: random(0.5, 1), size: random(4, 8), grow: 17, color: '232,212,176', alpha: 0.6 });
}
export function steam(x, y) {
  emit({ kind: 'smoke', x: x + random(-18, 18), y, vx: random(-5, 5), vy: random(-34, -20), life: random(1.2, 2), size: random(6, 10), grow: 15, color: '255,250,240', alpha: 0.3 });
}
export function sparks(x, y) {
  for (let i = 0; i < 14; i += 1) emit({ kind: 'spark', x, y, vx: random(-50, 60), vy: random(-120, -30), gravity: 60, life: random(0.4, 0.9), size: random(1.5, 3.5), color: '255,170,60' });
}
export function splash(x, y) {
  for (let i = 0; i < 12; i += 1) emit({ kind: 'spark', x: x + random(-12, 12), y, vx: random(-50, 50), vy: random(-130, -50), gravity: 420, life: random(0.35, 0.6), size: random(2, 4), color: '150,205,225' });
}
export function float(x, y, text) {
  emit({ kind: 'text', x, y, vx: 9, vy: -22, life: 2.2, size: 22, grow: 5, text, color: '70,62,52' });
}

/** wind는 연기와 김을 옆으로 미는 속도다. */
export function advanceParticles(dt, wind) {
  for (let i = particles.length - 1; i >= 0; i -= 1) {
    const particle = particles[i];
    particle.age += dt;
    particle.vy += particle.gravity * dt;
    particle.x += (particle.vx + (particle.kind === 'smoke' ? wind * 0.25 : 0)) * dt;
    particle.y += particle.vy * dt;
    particle.size += particle.grow * dt;
    particle.angle += particle.spin * dt;
    if (particle.age >= particle.life) particles.splice(i, 1);
  }
}

export function drawParticle(pen, sheet, particle) {
  const left = 1 - particle.age / particle.life;
  const { x, y, size, color } = particle;
  pen.save();
  pen.translate(x, y);
  pen.rotate(particle.angle);
  if (particle.kind === 'half') {
    // 그림 조각을 반으로 쪼갠 한쪽
    const [sx, sy, w, height] = particle.piece;
    pen.globalAlpha = Math.min(1, left * 3);
    pen.drawImage(sheet, sx + (particle.side < 0 ? 0 : w / 2), sy, w / 2, height, -w / 4, -height / 2, w / 2, height);
  } else if (particle.kind === 'text') {
    pen.globalAlpha = Math.min(1, left * 2);
    pen.fillStyle = `rgb(${color})`;
    pen.font = `700 ${size}px -apple-system, sans-serif`;
    pen.fillText(particle.text, 0, 0);
  } else if (particle.kind === 'chip') {
    pen.globalAlpha = Math.min(1, left * 3);
    pen.fillStyle = `rgb(${color})`;
    pen.fillRect(-size / 2, -size / 4, size, size / 2);
  } else {
    const soft = particle.kind === 'smoke';
    const glow = pen.createRadialGradient(0, 0, 0, 0, 0, size);
    glow.addColorStop(0, `rgba(${color},${(particle.alpha ?? 1) * left})`);
    glow.addColorStop(soft ? 0.3 : 0.7, `rgba(${color},${(particle.alpha ?? 1) * left * 0.8})`);
    glow.addColorStop(1, `rgba(${color},0)`);
    pen.fillStyle = glow;
    pen.beginPath();
    pen.arc(0, 0, size, 0, 7);
    pen.fill();
  }
  pen.restore();
}
