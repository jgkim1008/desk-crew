import { h } from './dom.js';
import { arrange } from './layout.js';
import { advanceLetters, clearLetters, drawLetters, isWriting, lettersMoving, sendLetters, setWaiting } from './letters.js';
import { OTHERS } from './models.js';
import { bustle, callUser, celebrate, droop, goHome, lerp, nap, random, restPose } from './motion.js';
import { advanceParticles, drawParticle, particles, steam, useParticles } from './particles.js';
import { SCENES } from './scenes/index.js';
import { advanceSeason, drawBehind, drawCut, drawFront, drawWeather, isStormy, loadSeasons, windSpeed } from './seasons.js';

/** 그림의 크기. 뒷배경과 앞 디오라마 모두 이 크기이고, 자리와 움직임도 이 좌표로 적는다. */
const SCENE = { width: 1920, height: 1200 };
/** 화면에 보이는 범위. 자리가 그림보다 넓으면 뒷배경과 날씨가 양옆으로 더 이어지고, 좁으면 양 끝을 조금 자른다. */
let view = { ...SCENE, left: 0 };
/** 자르고 남길 가장 좁은 너비. style.css의 #stage max-height도 이 비율에 맞춘다. */
const NARROWEST = 1620;

const NAMES = { analyze: '분석', plan: '계획', implement: '구현', verify: '검증', review: '리뷰', commit: '커밋', rest: '쉬는 중' };
/** 단계마다 맡은 캐릭터와 자리. 고른 테마에 따라 바뀐다. */
export const ROLES = {};
let scene;

function wear(id) {
  scene = SCENES[id];
  for (const [role, name] of Object.entries(NAMES)) ROLES[role] = { name, ...scene.roles[role] };
}
wear('yard');

const WORKING_TEXT = {
  analyze: '티켓 읽는 중', plan: '계획 쓰는 중', implement: '코드 고치는 중', verify: '검증하는 중', review: '검토하는 중', commit: '커밋 만드는 중',
};

/** 다른 LLM의 일을 곁에서 돕는 동안의 말 */
const HELPING_TEXT = {
  analyze: '함께 읽는 중', plan: '계획 살펴보는 중', implement: '이어서 고치는 중', verify: '검증 살펴보는 중', review: '함께 검토하는 중',
};
const ANSWERING = '답을 쓰는 중';
const LLM_NAMES = { claude: 'Claude', ...Object.fromEntries(Object.entries(OTHERS).map(([id, { name }]) => [id, name])) };

const calm = matchMedia('(prefers-reduced-motion: reduce)');
/** 쓰기로 한 LLM마다 무대가 하나씩 있다. at은 그 무대가 놓인 자리다. */
let stages = [];
/** 지금 움직이거나 그리는 무대. 아래의 cast, extras, direction은 모두 이 무대의 것이다. */
let current;
let cast = {};
/** 작업과 상관없이 늘 제 일을 하는 배경 인물. 이름표와 말풍선이 없고 눌러도 반응하지 않는다. */
let extras = [];
/** 지금 무대의 흐름. 글자는 바로 바뀌고, 움직임은 장면을 차례로 이어서 따라간다. */
let direction;
/** 쓰기로 한 LLM과 단계마다 맡은 LLM. 다시 켜기 전의 앱은 알려주지 않으므로 하나로 본다. */
const ALONE = { llms: ['claude'], stages: {} };
let lineup = ALONE;
/** 사용자가 올린 캐릭터 그림 */
let owns = {};
let sheet;
/** 뒤 캔버스에는 풍경과 하늘, 앞 캔버스에는 디오라마와 캐릭터, 비처럼 앞에 오는 것을 그린다. */
let back;
let canvas;
let pen;
let sign;
let labels;
let pick;
/** 마지막으로 보여준 작업. 테마를 바꾸면 다시 보여준다. */
let shown = [];
let clock = 0;
let previous = 0;

const MOODS = { waiting: callUser, failed: droop, done: (actor) => celebrate(actor, scene.center), idle: goHome, resting: goHome };

// ── 캐릭터 그리기 ────────────────────────────────────

class Actor {
  constructor(id, role) {
    this.id = id;
    this.role = role;
    this.rig = scene.rigs[role.rig];
    this.front = this.rig.front ?? 1;
    this.face = this.front;
    [this.x, this.y] = role.home;
    this.pose = restPose();
    this.mood = '';
    this.seed = Math.random() * 10;
    this.blinkAt = 2 + this.seed;
    if (this.rig.hand) this.pose.hand = [...this.rig.hand];
  }

  setMood(mood) {
    if (this.mood === mood) return;
    this.mood = mood;
    this.leaving = false;
    const script = this.id === 'rest' ? nap : mood === 'working' ? this.role.work ?? bustle : MOODS[mood];
    this.script = script(this);
    this.script.next();
    if (calm.matches) {
      [this.x, this.y] = this.role.home;
      Object.assign(this.pose, restPose(), { hand: this.pose.hand && [...this.rig.hand] });
    }
  }

  advance(dt) {
    if (calm.matches) return;
    if (this.script?.next(dt).done) this.script = undefined;
  }

  get scale() { return scene.scale(this.y) * (this.role.size ?? 1); }

  /** 원본 그림의 한 점이 무대 어디에 놓이는지 */
  point(x, y) {
    return [this.x + (x - this.rig.foot[0]) * this.scale * this.face, this.y + (y - this.rig.foot[1]) * this.scale];
  }

  part(name, { pivot, angle = 0, dx = 0, dy = 0, stretch = 1 } = {}, target = pen) {
    const found = scene.parts[name] ?? scene.parts[`${this.role.rig}.${name}`];
    if (!found || !sheet) return;
    const [ax, ay, w, height, sx, sy] = found;
    target.save();
    target.translate(dx, dy);
    if (pivot) {
      target.translate(...pivot);
      target.rotate(angle);
      target.scale(stretch, 1);
      target.translate(-pivot[0], -pivot[1]);
    }
    target.drawImage(sheet, ax, ay, w, height, sx, sy, w, height);
    target.restore();
  }

  /** 어깨에서 손까지 팔을 잇는다. */
  reach(shoulder, hand, target) {
    const { pivot, length } = this.rig.arm;
    const angle = Math.atan2(hand[1] - shoulder[1], hand[0] - shoulder[0]);
    const stretch = Math.max(0.55, Math.hypot(hand[0] - shoulder[0], hand[1] - shoulder[1]) / length);
    this.part('arm', { pivot, angle, dx: shoulder[0] - pivot[0], dy: shoulder[1] - pivot[1], stretch }, target);
  }

  draw(target = pen) {
    const { pose, rig } = this;
    const [fx, fy] = rig.foot;
    const breath = calm.matches ? 0 : Math.sin(clock * 2.1 + this.seed);
    target.save();
    target.translate(this.x, this.y);
    if (target === pen) {
      const size = this.scale * (rig.seated ? 74 : 64) * (1 - pose.hop / 90);
      target.save();
      target.translate(size * 0.22, -2);
      target.scale(1, 0.34);
      const shade = target.createRadialGradient(0, 0, size * 0.2, 0, 0, size * 1.25);
      shade.addColorStop(0, 'rgba(62,38,16,0.5)');
      shade.addColorStop(1, 'rgba(62,38,16,0)');
      target.fillStyle = shade;
      target.beginPath();
      target.arc(0, 0, size * 1.25, 0, 7);
      target.fill();
      target.restore();
    }
    target.scale(this.scale * this.face, this.scale);
    target.translate(0, -pose.hop);
    const squash = pose.squash + breath * 0.004;
    target.scale(2 - squash, squash);
    target.translate(-fx, -fy);
    if (this.mood === 'resting') target.filter = 'grayscale(0.7)';

    const lean = (draw) => {
      // 다리는 땅에 두고 허리 위만 기울인다.
      target.save();
      target.translate(fx, fy - 55);
      target.rotate(pose.lean);
      target.translate(-fx, -(fy - 55));
      draw();
      target.restore();
    };
    if (this.custom) {
      lean(() => this.drawCustom(target));
      target.restore();
      return;
    }
    if (rig.behind) lean(() => rig.behind(this, target));
    const hip = rig.hip ?? 318;
    this.part('legR', { pivot: [rig.hips?.[1], hip], angle: pose.legR * 0.012, dy: -pose.legR }, target);
    this.part('legL', { pivot: [rig.hips?.[0], hip], angle: -pose.legL * 0.012, dy: -pose.legL }, target);
    lean(() => {
      this.part('body', {}, target);
      rig.under?.(this, target);
      const head = { pivot: rig.neck, angle: pose.head, dy: pose.headDy + breath * 0.9 };
      this.part('head', head, target);
      if (clock > this.blinkAt) {
        this.part('lid', head, target);
        if (clock > this.blinkAt + 0.13) this.blinkAt = clock + random(2, 5.5);
      }
      rig.held?.(this, target);
      if (rig.nose) this.drawSnore(target);
    });
    target.restore();
  }

  drawSnore(target) {
    const size = 11 * this.pose.bubble;
    const [x, y] = [this.rig.nose[0] + size * 0.7, this.rig.nose[1] - size * 0.4];
    const shine = target.createRadialGradient(x - size * 0.35, y - size * 0.4, 0, x, y, size);
    shine.addColorStop(0, 'rgba(255,255,255,0.98)');
    shine.addColorStop(0.7, 'rgba(208,230,238,0.82)');
    shine.addColorStop(1, 'rgba(168,202,216,0.85)');
    target.fillStyle = shine;
    target.beginPath();
    target.arc(x, y, size, 0, 7);
    target.fill();
  }

  /** 사용자가 올린 그림. 조각이 없으므로 통째로 움직인다. */
  drawCustom(target) {
    const { image, mode } = this.custom;
    if (!image.complete || !image.naturalWidth) return;
    const [fx, fy] = this.rig.foot;
    const size = 300;
    const box = [fx - size / 2, fy - size * 0.945, size, size];
    if (mode === 'sheet') {
      const cell = image.naturalWidth / 2;
      const frame = this.mood === 'working' ? Math.floor(clock * 4) % 4 : 0;
      target.drawImage(image, (frame % 2) * cell, Math.floor(frame / 2) * cell, cell, cell, ...box);
    } else {
      target.drawImage(image, ...box);
    }
  }
}

/** 캐릭터 고르기 창에 보여줄 작은 그림 */
export function portrait(id) {
  const preview = h('canvas', { width: 220, height: 220, class: 'preview' });
  const context = preview.getContext('2d');
  const actor = new Actor(id, ROLES[id]);
  const width = actor.rig.wide ?? 230;
  const ratio = 210 / Math.max(width, actor.rig.foot[1] - actor.rig.top + 14);
  Object.defineProperty(actor, 'scale', { value: ratio });
  Object.assign(actor, { x: 110 + (actor.rig.shift ?? 0), y: 212, face: 1, custom: owns[id] });
  const paint = () => { context.clearRect(0, 0, 220, 220); actor.draw(context); };
  if (actor.custom && !actor.custom.image.complete) actor.custom.image.addEventListener('load', paint, { once: true });
  else paint();
  return preview;
}

// ── 무대 ─────────────────────────────────────────────

/** theme은 처음 보여줄 테마다. onPick은 일하는 캐릭터나 이름표를 눌렀을 때 그 단계의 id로 불린다. */
export function mountDiorama(stage, theme, onPick) {
  back = h('canvas');
  canvas = h('canvas');
  pen = canvas.getContext('2d');
  sign = h('p', { class: 'stage-sign' }, '아래에 물어보거나 할 일을 적어보세요');
  labels = h('div', { class: 'labels' });
  pick = onPick;
  stage.append(back, canvas, labels, sign);
  const at = (event) => {
    if (event.target.closest('.nameplate')) return undefined;
    const box = stage.getBoundingClientRect();
    return findActor(view.left + ((event.clientX - box.left) / box.width) * view.width, ((event.clientY - box.top) / box.height) * SCENE.height);
  };
  stage.addEventListener('click', (event) => {
    const actor = at(event);
    if (actor) onPick(actor.id);
  });
  let near;
  const point = (actor) => {
    if (near === actor) return;
    // 무대가 여럿이면 이름표가 겹치지 않게, 일하는 캐릭터와 가리킨 캐릭터의 것만 보인다.
    if (near) delete near.plate.dataset.near;
    if (actor) actor.plate.dataset.near = '';
    near = actor;
    stage.classList.toggle('over-actor', Boolean(actor));
  };
  stage.addEventListener('pointermove', (event) => { if (!event.target.closest('.nameplate')) point(at(event)); });
  stage.addEventListener('pointerleave', () => point(undefined));
  const fit = () => {
    if (!stage.clientHeight) return;
    const width = Math.max(NARROWEST, (SCENE.height * stage.clientWidth) / stage.clientHeight);
    view = { left: (SCENE.width - width) / 2, width, height: SCENE.height };
    const ratio = Math.min(2, devicePixelRatio || 1);
    for (const each of [back, canvas]) {
      each.width = Math.round(stage.clientWidth * ratio);
      each.height = Math.round(stage.clientHeight * ratio);
    }
    spread();
    if (sheet) paint();
  };
  new ResizeObserver(fit).observe(stage);
  showTheme(theme);
  requestAnimationFrame(tick);
}

/** 앞 디오라마와 캐릭터를 바꾼다. 하던 일은 그대로 이어서 보여준다. */
export function showTheme(id) {
  current = undefined;
  wear(id);
  loadSeasons(scene);
  labels.replaceChildren();
  clearLetters();
  stages = (stages.length ? stages : [{ llm: 'claude' }]).map(({ llm }) => build(llm));
  spread();
  showRun(...shown);
  sheet = undefined;
  const image = new Image();
  // 그림이 늦게 와도 나머지 화면은 먼저 쓸 수 있게 기다리지 않는다.
  image.addEventListener('load', () => {
    if (scene !== SCENES[id]) return;
    sheet = image;
    paint();
  });
  image.src = scene.sheet;
}

/** 이 무대의 것을 움직이거나 그리기 전에 부른다. */
function enter(stage) {
  if (current === stage) return;
  if (current) current.ground = scene.ground.read();
  current = stage;
  ({ cast, extras, direction } = stage);
  useParticles(stage.particles);
  scene.ground.use(stage.ground);
}

function build(llm) {
  const stage = {
    llm, cast: {}, extras: [], particles: [], ground: scene.ground.fresh(), at: { x: 0, y: 0, scale: 1 },
    direction: { run: '', cue: '', lead: '', queue: [], scene: undefined },
    name: h('span', { class: 'llm-name' }, LLM_NAMES[llm]),
  };
  enter(stage);
  labels.append(stage.name);
  for (const [each, role] of Object.entries(ROLES)) {
    const actor = new Actor(each, role);
    actor.bubble = h('div', { class: 'bubble', hidden: true });
    actor.plate = each === 'rest'
      ? h('span', { class: 'nameplate' }, role.name)
      : h('button', { type: 'button', class: 'nameplate', title: `${role.name} 에이전트 설정 보기`, onclick: () => pick(each) }, role.name);
    labels.append(actor.plate, actor.bubble);
    actor.custom = owns[each];
    cast[each] = actor;
    actor.setMood('idle');
  }
  for (const role of scene.extras ?? []) {
    const actor = new Actor('', role);
    actor.face = role.face ?? actor.front;
    actor.setMood('working');
    extras.push(actor);
  }
  return stage;
}

/** 쓰기로 한 LLM에, 이번 일에만 부른 LLM을 더해 무대를 맞춘다. 더한 무대는 답이 다 도착하면 없앤다. */
function gather(run) {
  const wanted = Object.keys(LLM_NAMES).filter((llm) => lineup.llms.includes(llm) || run?.asked?.some((each) => each.llm === llm) || isWriting(llm));
  if (wanted.join() === stages.map(({ llm }) => llm).join()) return;
  for (const stage of stages) {
    if (wanted.includes(stage.llm)) continue;
    stage.name.remove();
    for (const { plate, bubble } of Object.values(stage.cast)) for (const each of [plate, bubble]) each.remove();
  }
  stages = wanted.map((llm) => stages.find((stage) => stage.llm === llm) ?? build(llm));
  spread();
}

/** 무대를 지금 보이는 범위에 맞춰 늘어놓는다. */
function spread() {
  arrange(stages.length, scene.cut, view).forEach((at, index) => { stages[index].at = at; });
  labels.classList.toggle('many', stages.length > 1);
}

export function showLineup(next = ALONE) {
  lineup = next;
  showRun(...shown);
}

/** 뒤에 놓인 무대부터 */
const fromBack = () => [...stages].sort((a, b) => a.at.y - b.at.y);

/** 그 자리에 보이는 캐릭터. 겹치면 앞에 있는 캐릭터를 고른다. */
function findActor(x, y) {
  for (const { at, cast: actors } of fromBack().reverse()) {
    const [left, top] = [(x - at.x) / at.scale, (y - at.y) / at.scale];
    const [found] = Object.values(actors)
      .filter((actor) => {
        const height = (actor.rig.foot[1] - actor.rig.top) * actor.scale;
        return actor.id !== 'rest' && Math.abs(left - actor.x) < 48 && top < actor.y + 6 && top > actor.y - height;
      })
      .sort((a, b) => b.y - a.y);
    if (found) return found;
  }
  return undefined;
}

function paint() {
  const behind = back.getContext('2d');
  for (const each of [behind, pen]) {
    each.setTransform(canvas.width / view.width, 0, 0, canvas.height / SCENE.height, (-view.left * canvas.width) / view.width, 0);
    each.clearRect(view.left, 0, view.width, SCENE.height);
  }
  drawBehind(behind, SCENE, view, calm.matches);
  if (stages.length === 1) drawFront(pen, SCENE, view);
  for (const stage of fromBack()) {
    enter(stage);
    pen.save();
    pen.translate(stage.at.x, stage.at.y);
    pen.scale(stage.at.scale, stage.at.scale);
    if (stages.length > 1) drawCut(pen, SCENE, scene.cut);
    paintStage();
    pen.restore();
    place(stage.name, ...scene.cut.sign);
  }
  if (!calm.matches) drawWeather(pen, view, scene, stages.map(({ at }) => at));
  drawLetters(pen, calm.matches ? 0 : clock, whereIs);
}

/** LLM의 무대에서 그 단계를 맡은 캐릭터의 가슴쯤 */
function whereIs(llm, id) {
  const stage = stages.find((each) => each.llm === llm);
  const actor = stage?.cast[id];
  return actor && [stage.at.x + actor.x * stage.at.scale, stage.at.y + (actor.y - 60) * stage.at.scale];
}

function paintStage() {
  if (!calm.matches) drawFire();
  scene.drawGround?.(pen, sheet, calm.matches ? 0 : clock);
  for (const actor of [...Object.values(cast), ...extras].sort((a, b) => a.y - b.y)) {
    actor.draw();
    if (!actor.plate) continue;
    const top = actor.custom ? 290 : actor.rig.foot[1] - actor.rig.top;
    place(actor.plate, actor.x, actor.y + 6);
    place(actor.bubble, actor.x, actor.y - (top + actor.pose.hop) * actor.scale - 8);
  }
  for (const particle of particles) drawParticle(pen, sheet, particle);
}

/** 그림에 있는 불 위에 일렁이는 빛을 얹는다. */
function drawFire() {
  pen.save();
  pen.globalCompositeOperation = 'lighter';
  for (const [at, [x, y]] of (scene.fires ?? []).entries()) {
    const seed = at * 2;
    const beat = 0.5 + 0.22 * Math.sin(clock * 9 + seed) + 0.16 * Math.sin(clock * 15.7 + seed * 3);
    const glow = pen.createRadialGradient(x, y, 2, x, y, 46 + beat * 14);
    glow.addColorStop(0, `rgba(255,140,40,${0.3 * beat})`);
    glow.addColorStop(1, 'rgba(255,90,10,0)');
    pen.fillStyle = glow;
    pen.fillRect(x - 70, y - 70, 140, 140);
  }
  pen.restore();
}

/** 지금 무대의 한 점에 글자를 놓는다. */
function place(element, x, y) {
  const { at } = current;
  element.style.left = `${((at.x + x * at.scale - view.left) / view.width) * 100}%`;
  element.style.top = `${((at.y + y * at.scale) / SCENE.height) * 100}%`;
}

function tick(now) {
  requestAnimationFrame(tick);
  if (!sheet) return;
  // 일하는 캐릭터가 없으면 숨 쉬는 정도만 보이면 되므로 천천히 그린다. 배경 인물이 움직이면 그 중간으로 그린다.
  const working = (stage) => stage.direction.scene || (stage.particles.length > 3 && !stage.extras.length) || Object.values(stage.cast).some((actor) => actor.id !== 'rest' && actor.script);
  const busy = !calm.matches && (isStormy() || lettersMoving()) || stages.some(working);
  if (now - previous < (busy ? 15 : scene.extras && !calm.matches ? 32 : 62)) return;
  const dt = Math.min(0.1, (now - previous) / 1000);
  previous = now;
  step(dt);
}

/** 시간을 dt초만큼 흘려보내고 다시 그린다. */
export function step(seconds) {
  // 실제 진행보다 밀린 장면이 있으면 조금 빠르게 움직여 따라잡는다.
  const dt = seconds * Math.max(...stages.map(({ direction: { scene: playing, queue } }) => (playing ? Math.min(2.4, 1.15 + queue.length * 0.45) : 1)));
  clock += dt;
  advanceSeason(seconds, view);
  if (advanceLetters(seconds)) showRun(...shown);
  for (const stage of stages) {
    enter(stage);
    advanceStage(dt);
  }
  paint();
}

function advanceStage(dt) {
  for (const actor of [...Object.values(cast), ...extras]) actor.advance(dt);
  if (direction.scene?.next(dt).done) direction.scene = undefined;
  if (!direction.scene && direction.queue.length) {
    direction.scene = play(direction.queue.shift());
    direction.scene.next();
  }
  for (const [x, y] of scene.steam ?? []) if (!calm.matches && Math.random() < dt * 1.6) steam(x, y);
  advanceParticles(dt, windSpeed());
}

export function setCharacters(custom) {
  owns = Object.fromEntries(Object.entries(custom).map(([id, own]) => [id, owns[id]?.src === own.src ? owns[id] : { ...own, image: Object.assign(new Image(), { src: own.src }) }]));
  for (const stage of stages) for (const [id, actor] of Object.entries(stage.cast)) actor.custom = owns[id];
  if (sheet) paint();
}

/** 말풍선에는 파일 이름만 보여준다. 전체 경로는 옆 기록에 있다. */
function shorten(text) {
  const match = text.match(/^(\S+\/)?([^/]+)$/);
  return (match ? match[2] : text).slice(0, 40);
}

/** 고른 작업의 상태에 맞춰 누가 무엇을 할지 정한다. */
function direct(run, lastActivity) {
  if (!run) return {};
  switch (run.status) {
    case 'running': {
      if (run.asking) return { [run.stage]: ['waiting', '허락을 기다려요'] };
      const fresh = lastActivity?.stage === run.stage && lastActivity.kind !== 'error';
      if (run.comparing) return comparing(run, fresh && lastActivity.text);
      return { [run.stage]: ['working', fresh ? shorten(lastActivity.text) : WORKING_TEXT[run.stage]] };
    }
    case 'awaiting_approval':
      return { plan: ['waiting', '계획을 확인해 주세요'] };
    case 'needs_attention':
      return { verify: ['waiting', '확인이 필요해요'] };
    case 'failed':
      return { [run.stage]: ['failed', '여기서 막혔어요'] };
    case 'paused':
      return { rest: ['resting', '사용량이 풀리길 기다려요'], [run.stage]: ['resting', ''] };
    case 'interrupted':
      return { [run.stage]: ['resting', '멈춰 있어요'] };
    case 'queued':
      return { rest: ['resting', '차례를 기다려요'] };
    case 'done': {
      const commits = run.repos.flatMap((repo) => repo.commits).length;
      const made = [commits && `커밋 ${commits}개`, run.outputs.length && `파일 ${run.outputs.length}개`, run.files?.length && `고친 파일 ${run.files.length}개`].filter(Boolean);
      if (run.answer) return { plan: ['done', '답을 정리했어요'] };
      if (answers(run)) return { plan: ['waiting', '답을 골라 주세요'] };
      return made.length ? { [run.folder ? 'review' : 'commit']: ['done', `${made.join(' · ')} 완성`] } : {};
    }
    default:
      return {};
  }
}

/** 여러 AI가 따로 낸 답의 수 */
const answers = (run) => run?.talk?.at(-1)?.takes?.filter((take) => !take.problem).length ?? 0;

/** 여러 AI가 따로 답하는 동안 질문을 나눠 준 LLM. 저도 답하거나, 다른 답이 오기를 기다린다. */
function comparing(run, heard) {
  const mine = run.asked?.find(({ llm }) => llm === leaderOf(run));
  if (run.comparing.merge !== undefined) return { plan: ['working', '답을 합치는 중'] };
  if (mine?.state !== 'waiting') return { plan: ['working', '답을 기다리는 중'] };
  const said = `${mine.name}: `;
  return { plan: ['working', heard && heard.startsWith(said) ? shorten(heard.slice(said.length)) : ANSWERING] };
}

const MAX_SCENES = 4;

/** 앞 캐릭터가 하던 일을 마무리하고, 넘겨주는 장면을 거쳐, 다음 캐릭터가 시작한다. */
function* play(cue) {
  const from = cast[direction.lead];
  const to = cast[cue.lead];
  if (from && from.mood === 'working' && (from !== to || cue.moods[cue.lead] !== 'working')) {
    from.leaving = true;
    let waited = 0;
    while (from.script && waited < 9) waited += yield;
    from.leaving = false;
  }
  const handoff = from && to && cue.moods[cue.lead] === 'working' && scene.handoff?.[`${direction.lead}>${cue.lead}`];
  if (handoff) yield* handoff(from, to);
  setStage(cue);
}

function setStage(cue) {
  for (const [id, actor] of Object.entries(cast)) actor.setMood(cue.moods[id] ?? 'idle');
  if (cue.lead) direction.lead = cue.lead;
}

/** 이어지는 진행은 장면으로 잇고, 다른 작업을 고르거나 멈춘 경우는 바로 바꾼다. */
function follow(run, parts) {
  const moods = Object.fromEntries(Object.entries(parts).map(([id, [mood]]) => [id, mood]));
  const cue = { moods, lead: Object.keys(parts).find((id) => id !== 'rest') ?? '' };
  const key = `${run?.status}/${run?.stage}${run?.asking ? '/asking' : ''}/${Object.entries(moods)}`;
  const same = run && run.id === direction.run;
  if (same && key === direction.cue) return;
  Object.assign(direction, { run: run?.id ?? '', cue: key });
  if (same && run.status === 'queued' && direction.lead) return;
  if (same && ['running', 'awaiting_approval', 'needs_attention', 'done'].includes(run.status) && !calm.matches) {
    direction.queue.push(cue);
    if (direction.queue.length > MAX_SCENES) direction.queue.shift();
    return;
  }
  Object.assign(direction, { queue: [], scene: undefined, lead: '' });
  setStage(cue);
}

/** 지금 일을 이끄는 LLM */
function leaderOf(run) {
  const stage = { awaiting_approval: 'plan', needs_attention: 'verify', done: run?.answer || answers(run) ? 'plan' : run?.folder ? 'review' : 'commit' }[run?.status] ?? run?.stage;
  return lineup.stages[stage] ?? stages[0].llm;
}

/** 다른 LLM의 일을 돕는 LLM의 무대에서 누가 무엇을 할지 정한다. */
function help(asked, heard, run) {
  const now = asked.find(({ state }) => state === 'waiting') ?? asked.find(({ state }) => state === 'failed');
  if (!now) return {};
  if (now.state === 'failed') return { [now.stage]: ['failed', '답을 받지 못했어요'] };
  const said = `${now.name}: `;
  const fresh = heard?.stage === now.stage && heard.kind !== 'error' && heard.text.startsWith(said);
  return { [now.stage]: ['working', fresh ? shorten(heard.text.slice(said.length)) : run.comparing ? ANSWERING : HELPING_TEXT[now.stage]] };
}

/** 지난번에 보여준 뒤로 묻거나 답한 만큼 무대 사이로 문서를 보낸다. */
let told = { run: '', leader: '', asked: [] };
function exchange(run, leader) {
  const asked = run?.asked ?? [];
  const before = told;
  told = { run: run?.id ?? '', leader, asked };
  setWaiting(asked.filter(({ llm, state }) => llm !== leader && state === 'waiting').map(({ llm, stage }) => [leader, llm, stage]));
  if (calm.matches || !run || before.run !== told.run) return;
  // 단계를 맡은 LLM이 바뀌면 하던 일을 넘긴다.
  if (run.status === 'running' && before.leader !== leader) sendLetters(before.leader, leader, run.stage, 'ask');
  asked.forEach(({ llm, name, stage, state }, at) => {
    if (llm === leader) return;
    const old = before.asked[at];
    if (old?.name !== name || old.stage !== stage) sendLetters(leader, llm, stage, 'ask');
    else if (old.state === 'waiting' && state === 'answered') sendLetters(llm, leader, stage, 'answer');
  });
}

export function showRun(run, lastActivity) {
  shown = [run, lastActivity];
  if (told.run !== (run?.id ?? '')) clearLetters();
  gather(run);
  const leader = leaderOf(run);
  const asked = (run?.asked ?? []).filter(({ llm }) => llm !== leader);
  const speaker = asked.find(({ name }) => lastActivity?.text.startsWith(`${name}: `))?.llm ?? leader;
  for (const stage of stages) {
    enter(stage);
    // 다른 LLM이 한 일은 그 LLM의 말풍선에만 보여주고, 나머지는 하던 말을 그대로 둔다.
    if (stage.llm === speaker || stage.heard?.runId !== run?.id) stage.heard = stage.llm === speaker ? lastActivity : undefined;
    stage.name.dataset.lead = String(Boolean(run) && stage.llm === leader);
    showParts(run, stage.llm === leader ? direct(run, stage.heard) : help(asked.filter(({ llm }) => llm === stage.llm), stage.heard, run));
  }
  exchange(run, leader);
  sign.hidden = Boolean(run);
}

function showParts(run, parts) {
  for (const [id, actor] of Object.entries(cast)) {
    const [mood, text] = parts[id] ?? ['idle', ''];
    actor.bubble.hidden = !text;
    actor.bubble.dataset.mood = mood;
    actor.plate.dataset.mood = mood;
    if (actor.bubble.textContent !== text) actor.bubble.textContent = text;
  }
  follow(run, parts);
}
