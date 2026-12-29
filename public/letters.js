import { ease } from './motion.js';

// LLM끼리 묻고 답할 때 무대 사이를 오가는 문서. 실제로 묻고 답이 온 때에만 움직인다.

const FLIGHT = 2.6;
/** 한 번에 보내는 문서의 수와, 다음 문서가 떠나기까지의 시간 */
const SHEETS = 3;
const GAP = 0.55;
const COLORS = { ask: '#4f7f5e', answer: '#c07a2c' };

const letters = [];
/** 답을 기다리는 사이. [묻는 LLM, 답할 LLM, 단계] */
let waiting = [];

export function sendLetters(from, to, stage, kind) {
  for (let at = 0; at < SHEETS; at += 1) letters.push({ from, to, stage, kind, age: -at * GAP });
}

export function setWaiting(next) { waiting = next; }
export function clearLetters() { letters.length = 0; }
/** 이 LLM과 주고받는 문서가 아직 가는 중인지 */
export const isWriting = (llm) => letters.some(({ from, to }) => from === llm || to === llm);
export const lettersMoving = () => letters.length > 0 || waiting.length > 0;

/** 마지막 문서가 도착했으면 true */
export function advanceLetters(seconds) {
  const before = letters.length;
  for (const letter of letters) letter.age += seconds;
  for (let at = letters.length - 1; at >= 0; at -= 1) if (letters[at].age >= FLIGHT) letters.splice(at, 1);
  return before > 0 && !letters.length;
}

/** 두 자리를 잇는 둥근 길의 한 점 */
function along([ax, ay], [bx, by], k) {
  // 멀수록 높이 돌아가야 가운데 무대로 가는 길과 겹치지 않는다. 위아래로 놓인 사이는 옆으로 휜다.
  const wide = Math.abs(bx - ax);
  const [mx, my] = [(ax + bx) / 2 + (wide < 300 ? 260 : 0), Math.min(ay, by) - (wide < 300 ? 0 : Math.max(120, wide * 0.28))];
  const left = 1 - k;
  return [left * left * ax + 2 * left * k * mx + k * k * bx, left * left * ay + 2 * left * k * my + k * k * by];
}

/** where는 LLM과 단계를 받아 그 캐릭터의 자리를 돌려준다. 무대가 없으면 undefined다. */
export function drawLetters(pen, clock, where) {
  const roads = new Map();
  for (const [from, to, stage] of waiting) roads.set(`${from}>${to}`, { from, to, stage, way: 1 });
  for (const { from, to, stage, kind } of letters) roads.set(kind === 'answer' ? `${to}>${from}` : `${from}>${to}`, kind === 'answer' ? { from: to, to: from, stage, way: -1 } : { from, to, stage, way: 1 });
  pen.save();
  pen.lineCap = 'round';
  pen.setLineDash([1, 21]);
  for (const { from, to, stage, way } of roads.values()) {
    const [a, b] = [where(from, stage), where(to, stage)];
    if (!a || !b) continue;
    pen.lineDashOffset = -way * clock * 20;
    pen.beginPath();
    for (let at = 0; at <= 30; at += 1) pen.lineTo(...along(a, b, at / 30));
    // 눈밭처럼 밝은 곳에서도 보이게 어두운 테두리를 두른다.
    for (const [width, color] of [[12, 'rgba(70,50,20,0.55)'], [7, '#fff3c4']]) {
      Object.assign(pen, { lineWidth: width, strokeStyle: color });
      pen.stroke();
    }
  }
  pen.restore();
  for (const { from, to, stage, kind, age } of letters) {
    const [a, b] = [where(from, stage), where(to, stage)];
    if (age < 0 || !a || !b) continue;
    const k = age / FLIGHT;
    drawSheet(pen, along(a, b, ease(k)), Math.sin(age * 2) * 0.18, COLORS[kind], Math.min(1, k * 8, (1 - k) * 8));
  }
}

function drawSheet(pen, [x, y], tilt, color, alpha) {
  pen.save();
  pen.globalAlpha = alpha;
  pen.translate(x, y);
  pen.rotate(tilt);
  const glow = pen.createRadialGradient(0, 0, 4, 0, 0, 62);
  glow.addColorStop(0, 'rgba(255,240,180,0.8)');
  glow.addColorStop(1, 'rgba(255,240,180,0)');
  pen.fillStyle = glow;
  pen.fillRect(-62, -62, 124, 124);
  Object.assign(pen, { fillStyle: '#fffdf4', strokeStyle: color, lineWidth: 3 });
  pen.beginPath();
  pen.roundRect(-19, -25, 38, 50, 6);
  pen.fill();
  pen.stroke();
  pen.fillStyle = color;
  for (const [at, width] of [22, 16, 22].entries()) pen.fillRect(-11, -13 + at * 11, width, 4);
  pen.restore();
}
