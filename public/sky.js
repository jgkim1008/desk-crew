// 어느 디오라마에서나 함께 쓰는 하늘과 날씨. 좌표는 그림 크기(1920×1200) 기준이다.
// size와 scene은 화면에 보이는 범위(left, width, height)다. 자리가 넓으면 left가 0보다 작다.
// 해, 달, 무지개, 번개는 뒤 캔버스에 그리므로 앞 디오라마의 모양을 몰라도 그 뒤로 가려진다.

const random = (a, b) => a + Math.random() * (b - a);
/** 비가 아래로 1만큼 갈 때 왼쪽으로 가는 거리 */
const RAIN_SLANT = 0.16;
const SUN = [345, 44];
/** 저녁 해와 달이 뜨는 자리 */
const LOW_SUN = [1456, 96];
const MOON = [1456, 52];
const RAINBOW = ['226,84,84', '240,150,70', '246,214,92', '112,190,110', '92,150,224', '142,108,204'];

const drops = [];
const ripples = [];
const gusts = [];
const clouds = [];
let clock = 0;
let sunSheets;
const meteor = { age: 9, wait: 1, x: 0, y: 0, side: 1 };
const STARS = Array.from({ length: 70 }, (_, i) => [(i * 733) % 1920, 6 + ((i * 197) % 150), 1.4 + (i % 4) * 0.7, i]);
let flash = { age: 1, wait: 3, bolt: [] };

export function advanceSky(seconds, scene, { kind }) {
  clock += seconds;
  advanceRain(seconds, scene, (({ rain: 110, storm: 160 }[kind] ?? 0) * scene.width) / 1920);
  advanceGusts(seconds, scene, kind === 'wind');
  advanceClouds(seconds, scene, kind);
  advanceFlash(seconds, kind === 'storm');
  meteor.age += seconds;
  if (kind === 'meteor' && (meteor.wait -= seconds) <= 0) {
    const left = Math.random() < 0.5;
    Object.assign(meteor, { age: 0, wait: random(2.5, 5), x: left ? random(60, 300) : random(1560, 1860), y: random(5, 50), side: left ? 1 : -1 });
  }
}

/**
 * 뒤 캔버스에 그리는 하늘. light는 시간대마다 0~1의 세기이고, clear는 해와 달이 구름에 가리지 않은 정도다.
 */
export function drawSky(pen, size, light, { kind, strength }, clear) {
  const { dawn = 0, dusk = 0, night = 0 } = light;
  tint(pen, size, light);
  if (dawn) glow(pen, 120, 210, 620, '255,214,150', 0.7 * dawn * clear);
  if (dusk) {
    glow(pen, ...LOW_SUN, 760, '255,120,50', 0.75 * dusk * clear);
    disc(pen, LOW_SUN, 44, `rgba(255,214,140,${dusk * clear})`);
  }
  if (night) {
    cover(pen, size, '10,16,52', 0.35 * night);
    for (const [x, y, radius, seed] of STARS) disc(pen, [size.left + (x * size.width) / 1920, y], radius, `rgba(255,250,225,${night * clear * (0.55 + 0.4 * Math.sin(clock * 1.3 + seed))})`);
    glow(pen, ...MOON, 210, '220,228,255', 0.55 * night * clear);
    disc(pen, MOON, 30, `rgba(255,250,228,${night * clear})`);
  }
  if (kind === 'sun') {
    glow(pen, ...SUN, 150, '255,240,180', 0.9 * strength);
    disc(pen, SUN, 34, `rgba(255,250,226,${strength})`);
  }
  if (kind === 'rainbow') drawRainbow(pen, strength);
  if (kind === 'meteor') drawMeteor(pen, strength);
  if (kind === 'storm') drawBolt(pen, strength);
}

/** 앞 캔버스에 이미 그린 디오라마와 캐릭터를 시간대에 맞게 물들이고, 무대마다 등불을 켠다. */
export function drawLight(pen, size, light, scene, spots) {
  pen.save();
  pen.globalCompositeOperation = 'source-atop';
  tint(pen, size, light);
  pen.restore();
  const { dusk = 0, night = 0 } = light;
  if (!dusk && !night) return;
  for (const { x, y, scale } of spots) {
    pen.save();
    pen.translate(x, y);
    pen.scale(scale, scale);
    drawLamps(pen, scene, Math.min(1, dusk * 0.6 + night));
    pen.restore();
  }
}

/** 앞 캔버스 맨 위에 그리는 날씨 */
export function drawAir(pen, size, { kind, strength }) {
  if (kind === 'sun') drawSunbeams(pen, size, strength);
  if (kind === 'fog' || kind === 'cloud') drawClouds(pen, kind, strength);
  if (drops.length) drawRain(pen, strength);
  if (kind === 'wind') drawGusts(pen, strength);
  if (kind === 'storm') cover(pen, size, '226,234,255', 0.2 * flashLeft() * strength);
}

/** 시간대의 빛깔. 낮은 그림 그대로이므로 아무것도 덮지 않는다. */
function tint(pen, size, { dawn = 0, dusk = 0, night = 0 }) {
  if (dawn) {
    cover(pen, size, '255,196,150', 0.13 * dawn);
    cover(pen, size, '120,140,200', 0.1 * dawn);
  }
  if (dusk) {
    cover(pen, size, '92,34,70', 0.24 * dusk);
    cover(pen, size, '255,128,48', 0.17 * dusk);
  }
  if (night) cover(pen, size, '12,18,58', 0.6 * night);
}

export function cover(pen, { left, width, height }, color, alpha) {
  pen.fillStyle = `rgba(${color},${alpha})`;
  pen.fillRect(left, 0, width, height);
}

function disc(pen, [x, y], size, color) {
  pen.fillStyle = color;
  pen.beginPath();
  pen.arc(x, y, size, 0, 7);
  pen.fill();
}

/** 밤하늘을 가르는 별똥별 */
function drawMeteor(pen, strength) {
  const k = meteor.age / 0.9;
  if (k >= 1) return;
  const x = meteor.x + meteor.side * k * 260;
  const y = meteor.y + k * 120;
  const tail = pen.createLinearGradient(x, y, x - meteor.side * 150, y - 69);
  tail.addColorStop(0, `rgba(255,252,235,${Math.sin(k * Math.PI) * strength})`);
  tail.addColorStop(1, 'rgba(255,252,235,0)');
  pen.lineWidth = 5;
  pen.lineCap = 'round';
  pen.strokeStyle = tail;
  pen.beginPath();
  pen.moveTo(x, y);
  pen.lineTo(x - meteor.side * 150, y - 69);
  pen.stroke();
}

function glow(pen, x, y, size, color, alpha) {
  const light = pen.createRadialGradient(x, y, 0, x, y, size);
  light.addColorStop(0, `rgba(${color},${alpha})`);
  light.addColorStop(0.45, `rgba(${color},${alpha * 0.4})`);
  light.addColorStop(1, `rgba(${color},0)`);
  pen.fillStyle = light;
  pen.fillRect(x - size, y - size, size * 2, size * 2);
}

// ── 비 ───────────────────────────────────────────────

function advanceRain(seconds, { left, width, height }, count) {
  if (!count) {
    drops.length = 0;
    ripples.length = 0;
    return;
  }
  while (drops.length < count) drops.push({ x: left + random(0, width + 200), y: random(-height, height), speed: random(360, 520), length: random(18, 32) });
  for (const drop of drops) {
    drop.y += drop.speed * seconds;
    drop.x -= drop.speed * RAIN_SLANT * seconds;
    if (drop.y > height + 50) Object.assign(drop, { x: left + random(0, width + 200), y: random(-200, -50) });
  }
  // 바닥에 떨어져 퍼지는 물결. 앞 디오라마가 있는 곳에만 그려진다.
  if (Math.random() < seconds * 12) ripples.push({ x: random(260, 1660), y: random(560, height - 60), age: 0 });
  for (let i = ripples.length - 1; i >= 0; i -= 1) if ((ripples[i].age += seconds / 1.1) >= 1) ripples.splice(i, 1);
}

function drawRain(pen, strength) {
  pen.save();
  pen.lineCap = 'round';
  pen.lineWidth = 2.4;
  pen.strokeStyle = `rgba(222,234,248,${0.42 * strength})`;
  pen.beginPath();
  for (const { x, y, length } of drops) {
    pen.moveTo(x, y);
    pen.lineTo(x + length * RAIN_SLANT, y - length);
  }
  pen.stroke();
  pen.lineWidth = 2;
  pen.globalCompositeOperation = 'source-atop';
  for (const { x, y, age } of ripples) {
    pen.strokeStyle = `rgba(235,243,252,${0.55 * (1 - age) * strength})`;
    pen.beginPath();
    pen.ellipse(x, y, 4 + age * 18, (4 + age * 18) * 0.5, 0, 0, 7);
    pen.stroke();
  }
  pen.restore();
}

// ── 번개 ─────────────────────────────────────────────

/** 눈이 부시지 않게 몇 초에 한 번만, 약하게 번쩍인다. */
function advanceFlash(seconds, on) {
  flash.age += seconds;
  if (!on || (flash.wait -= seconds) > 0) return;
  const bolt = [[Math.random() < 0.5 ? random(120, 380) : random(1540, 1800), -10]];
  while (bolt.at(-1)[1] < 260) bolt.push([bolt.at(-1)[0] + random(-42, 42), bolt.at(-1)[1] + random(28, 52)]);
  flash = { age: 0, wait: random(5, 8), bolt };
}

const flashLeft = () => Math.max(0, 1 - flash.age / 0.7);

function drawBolt(pen, strength) {
  if (!flashLeft()) return;
  pen.lineJoin = 'round';
  for (const [size, alpha] of [[18, 0.25], [5, 0.95]]) {
    pen.lineWidth = size;
    pen.strokeStyle = `rgba(250,248,255,${alpha * flashLeft() * strength})`;
    pen.beginPath();
    for (const [x, y] of flash.bolt) pen.lineTo(x, y);
    pen.stroke();
  }
}

// ── 바람 ─────────────────────────────────────────────

function advanceGusts(seconds, { left, width, height }, on) {
  if (!on) {
    gusts.length = 0;
    return;
  }
  // 눈이 피로하지 않게 몇 줄만 천천히 지나간다.
  if (gusts.length < 3 && Math.random() < seconds * 0.9) {
    gusts.push({ x: left - 500, y: random(80, height - 160), speed: random(260, 380), length: random(380, 620), bend: random(12, 30), phase: random(0, 7) });
  }
  for (let i = gusts.length - 1; i >= 0; i -= 1) if ((gusts[i].x += gusts[i].speed * seconds) > left + width + 100) gusts.splice(i, 1);
}

/** 바람이 지나간 자리를 가늘게 휘는 흰 선으로 보여준다. */
function drawGusts(pen, strength) {
  pen.save();
  pen.lineCap = 'round';
  pen.lineWidth = 3.4;
  for (const { x, y, length, bend, phase } of gusts) {
    const fade = pen.createLinearGradient(x, 0, x + length, 0);
    fade.addColorStop(0, 'rgba(255,255,255,0)');
    fade.addColorStop(0.75, `rgba(255,255,255,${0.32 * strength})`);
    fade.addColorStop(1, 'rgba(255,255,255,0)');
    pen.strokeStyle = fade;
    pen.beginPath();
    for (let step = 0; step <= 16; step += 1) {
      const along = x + (length * step) / 16;
      pen.lineTo(along, y + Math.sin(along / 130 + phase) * bend);
    }
    pen.stroke();
  }
  pen.restore();
}

// ── 안개와 구름 그림자 ───────────────────────────────

function advanceClouds(seconds, { left, width, height }, kind) {
  if (kind !== 'fog' && kind !== 'cloud') {
    clouds.length = 0;
    return;
  }
  const fog = kind === 'fog';
  while (clouds.length < (fog ? 9 : 3)) {
    const at = clouds.length;
    clouds.push({
      x: left + (fog ? random(0, width) : -300 + at * 900), y: fog ? 120 + at * 120 : 320 + (at % 2) * 420, speed: fog ? random(24, 60) : 95,
      puffs: Array.from({ length: fog ? 2 : 4 }, () => [random(-190, 190), random(-60, 60), fog ? random(300, 440) : random(210, 300)]),
    });
  }
  for (const cloud of clouds) {
    cloud.x += cloud.speed * seconds;
    if (cloud.x > left + width + 550) cloud.x = left - 550;
    cloud.y = Math.min(cloud.y, height);
  }
}

function drawClouds(pen, kind, strength) {
  const [color, alpha] = kind === 'fog' ? ['240,243,244', 0.42] : ['30,34,52', 0.26];
  for (const { x, y, puffs } of clouds) {
    for (const [dx, dy, size] of puffs) {
      pen.save();
      pen.translate(x + dx, y + dy);
      pen.scale(1, 0.5);
      glow(pen, 0, 0, size, color, alpha * strength);
      pen.restore();
    }
  }
}

// ── 해, 무지개, 등불 ──────────────────────────

/** 햇살은 넓어서 매번 칠하면 느리다. 작은 그림 두 장에 한 번만 그려 두고 번갈아 밝힌다. */
function sunlight({ left, width, height }) {
  const [x, y] = SUN;
  return [0, 1].map((turn) => {
    const sheet = document.createElement('canvas');
    sheet.width = width / 4;
    sheet.height = height / 4;
    const pen = sheet.getContext('2d');
    pen.scale(0.25, 0.25);
    pen.translate(-left, 0);
    if (!turn) {
      pen.fillStyle = 'rgba(255,236,178,0.1)';
      pen.fillRect(left, 0, width, height);
      glow(pen, x, y, 1000, '255,226,150', 0.34);
    }
    const beam = pen.createRadialGradient(x, y, 40, x, y, 1500);
    beam.addColorStop(0, 'rgba(255,232,170,0.34)');
    beam.addColorStop(1, 'rgba(255,232,170,0)');
    pen.fillStyle = beam;
    for (let i = turn; i < 6; i += 2) {
      const half = 0.035 + (i % 3) * 0.014;
      pen.beginPath();
      pen.moveTo(x, y);
      for (const side of [-half, half]) pen.lineTo(x + Math.cos(0.28 + i * 0.2 + side) * 1600, y + Math.sin(0.28 + i * 0.2 + side) * 1600);
      pen.fill();
    }
    return sheet;
  });
}

function drawSunbeams(pen, scene, strength) {
  if (sunSheets?.width !== scene.width) sunSheets = Object.assign(sunlight(scene), { width: scene.width });
  pen.save();
  sunSheets.forEach((sheet, turn) => {
    pen.globalAlpha = strength * (0.8 + 0.2 * Math.sin(clock * 0.8 + turn * Math.PI));
    pen.drawImage(sheet, scene.left, 0, scene.width, scene.height);
  });
  pen.restore();
}

function drawRainbow(pen, strength) {
  pen.lineWidth = 13;
  RAINBOW.forEach((color, at) => {
    pen.strokeStyle = `rgba(${color},${0.38 * strength})`;
    pen.beginPath();
    pen.ellipse(960, 430, 800 - at * 12, 418 - at * 12, 0, Math.PI, Math.PI * 2);
    pen.stroke();
  });
}

function drawLamps(pen, { lanterns = [], windows = [], fires = [] }, strength) {
  pen.save();
  pen.globalCompositeOperation = 'lighter';
  lanterns.forEach(([x, y], at) => glow(pen, x, y, 120, '255,160,80', (0.52 + 0.05 * Math.sin(clock * 3 + at * 2)) * strength));
  for (const [x, y] of fires) glow(pen, x, y, 110, '255,140,60', (0.24 + 0.06 * Math.sin(clock * 9 + x)) * strength);
  // 문창살 안쪽에 켜 둔 불빛
  for (const [x, y] of windows) glow(pen, x, y, 120, '255,206,120', 0.24 * strength);
  pen.restore();
}
