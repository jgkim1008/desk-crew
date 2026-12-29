import { advanceSky, cover, drawAir, drawLight, drawSky } from './sky.js';

// 어느 디오라마에서나 함께 쓰는 계절과 시간. 계절은 1분마다, 아침·점심·저녁·밤은 1시간마다 넘어간다.
// 시계를 기준으로 하므로 새로고침해도 이어진다.

const SEASONS = ['spring', 'summer', 'autumn', 'winter'];
const LENGTH = 60_000;
/** 낮 12시가 점심이 되도록 맞춘 순서 */
const PHASES = ['night', 'dawn', 'day', 'dusk'];
const HOUR = 3_600_000;
const PHASE_FADE = 20_000;
/** 평소에 날리는 것: 모양, 개수, 떨어지는 속도, 크기, 색 */
const DRIFT = {
  spring: { kind: 'petal', count: 26, fall: [34, 62], size: [6, 10], colors: ['255,196,216', '255,224,234', '248,176,202'] },
  summer: { kind: 'light', count: 16, fall: [-20, -8], size: [6, 13], colors: ['255,250,190', '240,255,205'] },
  autumn: { kind: 'leaf', count: 20, fall: [46, 82], size: [10, 16], colors: ['204,82,36', '230,140,46', '240,184,70'] },
  winter: { kind: 'snow', count: 60, fall: [44, 92], size: [3, 7], colors: ['255,255,255'] },
};
const GREEN = { kind: 'green', count: 34, fall: [30, 70], size: [9, 14], colors: ['112,168,62', '150,196,84'] };
const FIREFLY = { kind: 'firefly', count: 38, fall: [-14, 14], size: [9, 15], colors: ['214,255,120', '255,240,130'] };
/**
 * 가끔 찾아오는 날씨. drift는 그동안 날리는 것, wind는 옆으로 미는 속도, shade와 dark는 덮는 색과 짙기다.
 * lively는 움직임이 빨라 화면을 자주 그려야 하는 날씨다.
 */
const EVENTS = {
  rain: { drift: (season) => ({ ...DRIFT[season], count: season === 'summer' ? 0 : 12 }), wind: 60, shade: '34,48,72', dark: 0.3, lively: true },
  storm: { drift: () => ({ ...DRIFT.summer, count: 0 }), wind: 80, shade: '20,28,52', dark: 0.46, lively: true },
  wind: { drift: (season) => (season === 'summer' ? GREEN : { ...DRIFT[season], count: DRIFT[season].count * 2 }), wind: 150, shade: '90,90,80', dark: 0.05, lively: true },
  snow: { drift: () => ({ ...DRIFT.winter, count: 230, fall: [90, 190], size: [3, 9] }), wind: 60, shade: '205,216,230', dark: 0.24, lively: true },
  sun: {},
  fog: { wind: 20, shade: '226,231,233', dark: 0.3 },
  cloud: { wind: 40 },
  firefly: { drift: () => FIREFLY },
  meteor: {},
  rainbow: {},
};
/** 계절마다 올 수 있는 날씨. 여러 번 적은 것이 더 자주 온다. */
const FORECAST = {
  spring: ['rain', 'rain', 'wind', 'wind', 'sun', 'fog', 'cloud'],
  summer: ['storm', 'storm', 'rain', 'sun', 'sun', 'firefly', 'firefly', 'cloud', 'wind'],
  autumn: ['wind', 'wind', 'rain', 'sun', 'fog', 'cloud'],
  winter: ['snow', 'snow', 'snow', 'wind', 'sun', 'fog', 'cloud'],
};
const CHANCE = 0.6;
const EVENT_START = 14_000;
const EVENT_LENGTH = 28_000;
const EVENT_FADE = 3_000;
/** 비가 그친 뒤 계절이 바뀌기 전까지 무지개가 뜬다. */
const RAINBOW_CHANCE = 0.6;
const random = (a, b) => a + Math.random() * (b - a);

/** 계절마다 뒤에 깔리는 풍경과 앞에 놓이는 디오라마 그림 */
const pictures = { behind: {}, front: {} };
/** 오려 낸 앞 그림 */
const cuts = new Map();
/** 계절이 바뀔 때 그림이 섞이는 시간 */
const TURN = 3;
/** 앞 그림의 양 끝이 뒷배경으로 흐려지는 너비 */
const EDGE = 210;
const flakes = [];
let now;
let before;
let turned = TURN;
let light = { day: 1 };
const CLEAR = { kind: '', strength: 0 };
let weather = CLEAR;

const seasonAt = (time) => SEASONS[Math.floor(time / LENGTH) % SEASONS.length];

/** 그 시각의 시간대. 정각에 바뀌며 처음 20초 동안은 앞 시간대와 섞인다. */
function lightAt(time) {
  const hour = new Date(time).getHours();
  const k = Math.min(1, (time % HOUR) / PHASE_FADE);
  const at = (hour + 2) % 4;
  return { [PHASES[(at + 3) % 4]]: 1 - k, [PHASES[at]]: k };
}

/** 시간대에 어울리지 않는 날씨를 바꾼다. */
function fit(kind, time) {
  const phase = PHASES[(new Date(time).getHours() + 2) % 4];
  const dark = phase === 'night' || phase === 'dusk';
  if (kind === 'firefly' && !dark) return 'sun';
  if (kind === 'sun' && dark) return phase === 'night' ? 'meteor' : 'cloud';
  if ((kind === 'cloud' || kind === 'rainbow') && phase === 'night') return kind === 'cloud' ? 'meteor' : '';
  return kind;
}

/** 그 시각의 날씨와 세기(0~1). 시계로 정하므로 새로고침해도 이어진다. */
function weatherAt(time) {
  const minute = Math.floor(time / LENGTH);
  const dice = (salt) => {
    const value = Math.sin(minute * 12.9898 + salt * 78.233) * 43758.5453;
    return value - Math.floor(value);
  };
  const between = (start, length) => {
    const since = (time % LENGTH) - start;
    return Math.max(0, Math.min(1, since / EVENT_FADE, (length - since) / EVENT_FADE));
  };
  if (dice(1) >= CHANCE) return CLEAR;
  const choices = FORECAST[seasonAt(time)];
  const kind = fit(choices[Math.floor(dice(2) * choices.length)], time);
  const strength = between(EVENT_START, EVENT_LENGTH);
  if (strength) return { kind, strength };
  const end = EVENT_START + EVENT_LENGTH;
  const rainbow = (kind === 'rain' || kind === 'storm') && dice(3) < RAINBOW_CHANCE ? between(end, LENGTH - end) : 0;
  return rainbow && fit('rainbow', time) ? { kind: 'rainbow', strength: rainbow } : CLEAR;
}

/** 비나 바람처럼 빠르게 움직이는 날씨인지. 그동안은 화면을 자주 그린다. */
export const isStormy = () => Boolean(EVENTS[weather.kind]?.lively);
/** 연기와 김을 옆으로 미는 바람의 속도 */
export const windSpeed = () => (EVENTS[weather.kind]?.wind ?? 0) * weather.strength;

export function loadSeasons(scene) {
  cuts.clear();
  const loaded = {};
  const load = (src) => (loaded[src] ??= Object.assign(new Image(), { src }));
  // 뒷배경은 함께 쓰는 풍경이 기본이고, 테마가 자기 것을 정할 수도 있다.
  const backdrop = scene.backdrop ?? ((season) => `/backdrop/${season}.webp`);
  for (const season of SEASONS) {
    pictures.behind[season] = load(backdrop(season));
    pictures.front[season] = load(scene.picture(season));
  }
  now = seasonAt(Date.now());
}

/** 높이를 맞췄을 때 그림이 기준보다 양옆으로 더 나가는 너비 */
const beyond = (image, { width, height }) => (image?.naturalWidth ? Math.max(0, ((image.naturalWidth / image.naturalHeight) * height - width) / 2) : 0);

/** 지난 계절의 그림 위로 지금 계절의 그림이 서서히 나타나게 한다. */
function* fading(images) {
  const k = turned / TURN;
  for (const [season, alpha] of [[before, k < 1 ? 1 : 0], [now, k]]) if (alpha && images[season]?.naturalWidth) yield [images[season], alpha];
}

/** 계절이 바뀌는 동안에는 두 계절의 그림을 겹쳐 그린다. sides는 그림 양옆에 더 채울 너비다. */
function drawPicture(pen, { width, height }, images, sides = 0) {
  for (const [image, alpha] of fading(images)) {
    pen.globalAlpha = alpha;
    // 끝에서 뒤집어 잇는다. 가운데 그림 밑으로 조금 들여 놓아야 이음매에 줄이 생기지 않는다.
    for (const edge of sides > 0 ? [2, width - 2] : []) {
      pen.save();
      pen.translate(edge * 2, 0);
      pen.scale(-1, 1);
      pen.drawImage(image, 0, 0, width, height);
      pen.restore();
    }
    const more = beyond(image, { width, height });
    pen.drawImage(image, -more, 0, width + more * 2, height);
  }
  pen.globalAlpha = 1;
}

function spawn({ left, width, height }, { kind, fall, size, colors }) {
  return {
    kind, x: left + random(0, width), y: random(0, height), fall: random(...fall), size: random(...size),
    color: colors[Math.floor(random(0, colors.length))], sway: random(0, 7), angle: random(0, 7), alpha: 0,
  };
}

export function advanceSeason(seconds, scene) {
  turned = Math.min(TURN, turned + seconds);
  const next = seasonAt(Date.now());
  if (next !== now) [before, now, turned] = [now, next, 0];
  weather = weatherAt(Date.now());
  light = lightAt(Date.now());
  // 여름의 햇빛 알갱이는 밤이 되면 반딧불 몇 마리로 바뀐다.
  const usual = now === 'summer' && light.night > 0.5 ? { ...FIREFLY, count: 9 } : DRIFT[now];
  const drift = { ...(EVENTS[weather.kind]?.drift?.(now) ?? usual) };
  drift.count = Math.round((drift.count * scene.width) / 1920);
  const wind = windSpeed();
  // 지난 계절의 것과 남는 것은 옅어져 사라지고, 빈자리에 지금 날씨의 것이 나타난다.
  for (let i = flakes.length - 1; i >= 0; i -= 1) {
    const flake = flakes[i];
    flake.alpha += flake.kind === drift.kind && i < drift.count ? seconds / 1.5 : -seconds / 1.5;
    if (flake.alpha <= 0) {
      flakes.splice(i, 1);
      continue;
    }
    flake.alpha = Math.min(1, flake.alpha);
    flake.sway += seconds * 1.4;
    flake.angle += seconds * 0.9;
    flake.x = scene.left + ((flake.x - scene.left + (Math.sin(flake.sway) * 26 + 10 + wind * (0.7 + flake.size / 30)) * seconds + scene.width) % scene.width);
    flake.y += flake.fall * seconds;
    if (flake.y > scene.height + 20) flake.y = -20;
    if (flake.y < -20) flake.y = scene.height + 20;
  }
  while (flakes.length < drift.count) flakes.push(spawn(scene, drift));
  advanceSky(seconds, scene, weather);
}

/** 뒤 캔버스: 풍경과 하늘. size는 그림의 크기, view는 화면에 보이는 범위다. plain이면 풍경만 그린다. */
export function drawBehind(pen, size, view, plain) {
  drawPicture(pen, size, pictures.behind, -view.left);
  if (!plain) drawSky(pen, view, light, weather, EVENTS[weather.kind]?.shade ? 1 - weather.strength : 1);
}

/** 앞 캔버스: 맨 먼저 그리는 디오라마 그림. 자리가 그림보다 넓으면 양 끝을 흐려 뒷배경으로 이어지게 한다. 양 끝까지 다 그린 넓은 그림은 흐리지 않는다. */
export function drawFront(pen, size, view) {
  drawPicture(pen, size, pictures.front);
  const reach = Math.min(EDGE, -view.left);
  if (reach <= 0 || beyond(pictures.front[now], size)) return;
  pen.save();
  pen.globalCompositeOperation = 'destination-out';
  for (const [edge, inward] of [[0, reach], [size.width, -reach]]) {
    const fade = pen.createLinearGradient(edge, 0, edge + inward, 0);
    fade.addColorStop(0, 'rgba(0,0,0,1)');
    fade.addColorStop(0.5, 'rgba(0,0,0,0.5)');
    fade.addColorStop(1, 'rgba(0,0,0,0)');
    pen.fillStyle = fade;
    pen.fillRect(edge, 0, inward, size.height);
  }
  pen.restore();
}

/** 외곽선을 따라 오려 낸 앞 그림. 한 번 오리면 테마를 바꿀 때까지 다시 쓴다. */
function cutOut(image, { width, height }, { outline, soft, shadow }) {
  if (cuts.has(image)) return cuts.get(image);
  // 그림자가 그림의 아래쪽 밖으로 나가므로 그만큼 크게 잡는다.
  const [mask, picture] = [0, 1].map(() => Object.assign(document.createElement('canvas'), { width, height: height + 100 }).getContext('2d'));
  // Safari에는 흐리는 필터가 없어, 화면 밖에 그린 모양의 그림자를 쓴다.
  const shape = (pen, blur, color, drop = 0) => {
    pen.save();
    Object.assign(pen, { shadowColor: color, shadowBlur: blur, shadowOffsetX: width * 2, shadowOffsetY: drop });
    pen.beginPath();
    for (const [x, y] of outline) pen.lineTo(x - width * 2, y);
    pen.fill();
    pen.restore();
  };
  shape(mask, soft * 2, '#000');
  mask.globalCompositeOperation = 'source-in';
  const more = beyond(image, { width, height });
  mask.drawImage(image, -more, 0, width + more * 2, height);
  if (shadow) shape(picture, 60, 'rgba(40,30,20,0.4)', 16);
  picture.drawImage(mask.canvas, 0, 0);
  cuts.set(image, picture.canvas);
  return picture.canvas;
}

/** 무대가 여럿일 때의 앞 그림 */
export function drawCut(pen, size, cut) {
  for (const [image, alpha] of fading(pictures.front)) {
    pen.globalAlpha = alpha;
    pen.drawImage(cutOut(image, size, cut), 0, 0);
  }
  pen.globalAlpha = 1;
}

/** 앞 캔버스: 캐릭터까지 그린 뒤 시간대의 빛과 날씨를 얹는다. spots는 무대마다의 자리다. */
export function drawWeather(pen, size, scene, spots) {
  drawLight(pen, size, light, scene, spots);
  const { shade, dark } = EVENTS[weather.kind] ?? {};
  // 밤에는 이미 어두우므로 날씨 때문에 더 어두워지는 정도를 줄인다.
  if (shade) cover(pen, size, shade, dark * weather.strength * (1 - 0.6 * (light.night ?? 0)));
  for (const { kind, x, y, size: big, color, angle, sway, alpha } of flakes) {
    pen.save();
    pen.translate(x, y);
    if (kind === 'light' || kind === 'firefly') {
      pen.globalAlpha = Math.max(0, alpha) * (kind === 'firefly' ? Math.max(0.06, Math.sin(sway * 1.9)) : 0.45 + 0.35 * Math.sin(sway * 1.6));
      const glow = pen.createRadialGradient(0, 0, 0, 0, 0, big);
      glow.addColorStop(0, `rgba(${color},1)`);
      glow.addColorStop(1, `rgba(${color},0)`);
      pen.fillStyle = glow;
    } else {
      pen.globalAlpha = Math.max(0, alpha) * 0.9;
      pen.fillStyle = `rgb(${color})`;
    }
    pen.beginPath();
    if (kind === 'petal' || kind === 'leaf' || kind === 'green') {
      // 얇은 잎이 뒤집히며 떨어지는 것처럼 너비를 바꾼다.
      const thin = big * (0.18 + 0.32 * Math.abs(Math.cos(sway)));
      pen.rotate(angle);
      pen.moveTo(-big, 0);
      pen.quadraticCurveTo(0, -thin * 2, big, 0);
      pen.quadraticCurveTo(0, thin * 2, -big, 0);
    } else pen.arc(0, 0, big, 0, 7);
    pen.fill();
    pen.restore();
  }
  drawAir(pen, size, weather);
}
