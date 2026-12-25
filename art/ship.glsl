// 바다 위에 뜬 해적선. uPart가 0이면 배와 가까운 바다, 1이면 뒤에 깔리는 먼 바다와 하늘이다.
// x는 오른쪽(배 뒤쪽), y는 위, z는 보는 사람 쪽이다.
const float WATER = 3.0, HULL = 4.0, DECK = 5.0, TRIM = 6.0, DARKWOOD = 7.0, IRON = 8.0, GOLD = 9.0, SAIL = 10.0, FLAG = 11.0,
  BARREL = 12.0, CRATE = 13.0, ROPE = 14.0, GLASS = 15.0, RED = 16.0, SAND = 17.0, ROCK = 18.0, TRUNK = 19.0, LEAF = 20.0, PAPER = 21.0, GRATE = 22.0,
  CHEST = 23.0, CABIN = 24.0, FIN = 25.0, BOAT = 26.0, BLACK = 27.0, PARROT = 28.0, STAIR = 29.0, WHALE = 30.0;
const float TURN = 0.20;      // 배를 살짝 비스듬히 놓는다
const float FLOOR = 1.6;      // 갑판 높이
const float UPPER = 3.35;     // 뒤쪽 높은 갑판

vec3 toShip(vec3 p) { p.xz = rot(TURN) * p.xz; return p; }
float girth(float y) { return 3.95 - 0.95 * pow(clamp((FLOOR + 0.6 - y) / 3.0, 0.0, 1.0), 1.6); }
float plan(vec2 q, float R) { return max(length(vec2(min(q.x + 2.2, 0.0) / 1.62, q.y)) - R, q.x - 7.5); }
const vec3 ROCKS = vec3(8.3, 0.0, 7.0), TAIL = vec3(-9.2, 0.0, 4.6);
float waves(vec2 p) { return 0.045 * sin(p.x * 1.5 + p.y * 0.7) + 0.035 * sin(p.y * 2.1 - p.x * 0.6 + 1.0) + 0.02 * sin(p.x * 3.7 + p.y * 3.1); }

float barrel(vec3 p, float h, float r) { float bulge = r * (1.0 - 0.28 * (p.y / h) * (p.y / h)); return max(length(p.xz) - bulge, abs(p.y) - h) * 0.85 - 0.02; }
void barrelAt(inout vec2 r, vec3 p, float h, float w) {
  add(r, barrel(p, h, w), BARREL);
  add(r, max(abs(length(p.xz) - w * 0.9) - 0.03, abs(abs(p.y) - h * 0.52) - 0.05), IRON);
}
float crate(vec3 p, float s) {
  float d = box(p, vec3(s * 0.93), 0.02);
  vec3 q = abs(p) - s * 0.9;
  float edge = max(box(p, vec3(s), 0.03), -min(max(q.x, q.y), min(max(q.y, q.z), max(q.x, q.z))) - s * 0.2);
  return min(d, edge);
}
void cannon(inout vec2 r, vec3 p) {
  add(r, max(cone(p, vec3(0, 0.62, 0.75), vec3(0, 0.7, -0.95), 0.27, 0.19), -stick(p, vec3(0, 0.7, -0.6), vec3(0, 0.73, -1.4), 0.1)), IRON);
  add(r, ball(p - vec3(0, 0.62, 1.05), 0.11), IRON);
  add(r, box(p - vec3(0, 0.3, 0.2), vec3(0.27, 0.13, 0.62), 0.03), RED);
  vec3 q = vec3(abs(p.x) - 0.34, p.y - 0.19, abs(p.z - 0.2) - 0.4);
  add(r, drum(q.yxz, 0.06, 0.19, 0.02), DARKWOOD);
}
void chest(inout vec2 r, vec3 p) {
  add(r, max(box(p - vec3(0, 0.3, 0), vec3(0.62, 0.3, 0.42), 0.04), -box(p - vec3(0, 0.45, 0), vec3(0.54, 0.3, 0.34), 0.02)), CHEST);
  add(r, box(vec3(abs(p.x) - 0.42, p.y - 0.3, p.z), vec3(0.05, 0.315, 0.435), 0.01), GOLD);
  add(r, box(p - vec3(0, 0.42, 0.43), vec3(0.1, 0.12, 0.03), 0.02), GOLD);
  float coins = egg(p - vec3(0, 0.52, 0), vec3(0.54, 0.27, 0.34)) - 0.05 * noise(p.xz * 13.0) - 0.03 * noise(p.xy * 17.0);
  add(r, coins * 0.7, GOLD);
  vec3 q = p - vec3(0, 0.62, -0.42); q.yz = rot(-1.15) * q.yz; q.z -= 0.42;
  float lid = max(length(q.yz) - 0.42, abs(q.x) - 0.62);
  add(r, max(max(lid, -(length(q.yz) - 0.35)), -q.y) * 0.9, CHEST);
  add(r, max(max(max(length(q.yz) - 0.435, abs(abs(q.x) - 0.42) - 0.05), -(length(q.yz) - 0.38)), -q.y) * 0.9, GOLD);
}

vec2 sailFrame(vec3 s, out vec3 q) {
  q = s - vec3(-1.0, 6.2, -1.25);
  q.xz = rot(-TURN - 0.12) * q.xz;
  float w = 2.75 - 0.22 * (q.y / 1.7);
  float belly = 0.85 * (1.0 - pow(abs(q.x) / w, 2.0)) * (1.0 - pow(abs(q.y - 0.2) / 2.1, 2.0));
  float bottom = -1.5 + 0.28 * (1.0 - pow(q.x / w, 2.0));
  float d = max(max(abs(q.z - belly - 0.12) - 0.035, abs(q.x) - w), max(q.y - 1.5, bottom - q.y));
  return vec2(d * 0.62, SAIL);
}

void ship(inout vec2 r, vec3 s) {
  float bound = box(s - vec3(-1.2, 4.6, 0), vec3(9.6, 6.2, 4.8), 0.0);
  if (bound > 0.6) { add(r, bound, 0.0); return; }
  float R = girth(s.y), outer = plan(s.xz, R), inner = plan(s.xz, R - 0.26);
  float sheer = 0.055 * pow(max(-s.x - 2.0, 0.0), 1.5);
  bool back = s.x > 3.7;
  float side = s.z > 0.0 ? 0.42 : 0.72;
  float top = back ? UPPER + side * 0.8 : FLOOR + side + sheer;
  float ground = back ? UPPER : FLOOR;
  // 선체: 속을 파낸 뒤 갑판을 놓는다
  float hull = max(outer, s.y - top);
  hull = max(hull, -max(inner, FLOOR - s.y));
  add(r, max(hull, -s.y - 1.0) * 0.8, HULL);
  add(r, max(max(inner, abs(s.y - FLOOR + 0.1) - 0.1), s.x - 3.8) * 0.85, DECK);
  float house = max(max(inner + 0.02, s.y - UPPER), 3.62 - s.x);
  add(r, house * 0.85, CABIN);
  add(r, max(max(inner - 0.02, abs(s.y - UPPER) - 0.09), 3.42 - s.x) * 0.85, DECK);
  // 난간 윗면과 옆구리의 띠
  float cap = max(abs(outer + 0.13) - 0.2, abs(s.y - top) - 0.07);
  add(r, cap * 0.8, TRIM);
  add(r, max(abs(outer) - 0.07, abs(s.y - 1.42 - sheer * 0.8) - 0.07) * 0.8, GOLD);
  add(r, max(max(abs(outer) - 0.06, abs(s.y - 3.2) - 0.06), 3.5 - s.x) * 0.8, GOLD);
  if (s.x > 3.3 && s.x < 3.9) add(r, box(s - vec3(3.62, UPPER + 0.6, 0), vec3(0.07, 0.06, 3.6), 0.03), TRIM);
  if (s.x > 3.3 && s.x < 3.9) { float z = s.z - 0.62 * clamp(floor(s.z / 0.62 + 0.5), -3.0, 5.0); add(r, stick(vec3(s.x - 3.62, s.y, z), vec3(0, UPPER, 0), vec3(0, UPPER + 0.6, 0), 0.055), TRIM); }
  // 옆구리의 포문
  if (s.z > 2.0 && s.y < 1.6) for (int i = 0; i < 3; i++) {
    vec3 q = s - vec3(-1.7 + float(i) * 2.1, 0.72, girth(0.72));
    add(r, max(box(q, vec3(0.36, 0.32, 0.09), 0.03), -box(q, vec3(0.27, 0.23, 0.3), 0.0)), GOLD);
    add(r, box(q + vec3(0, 0, 0.02), vec3(0.28, 0.24, 0.04), 0.0), BLACK);
    add(r, max(stick(q, vec3(0, -0.02, -0.2), vec3(0, 0.02, 0.42), 0.15), -stick(q, vec3(0, 0.02, 0.3), vec3(0, 0.02, 0.8), 0.085)), IRON);
    vec3 l = q - vec3(0, 0.34, 0.08); l.yz = rot(0.35) * l.yz; add(r, box(l - vec3(0, 0.0, 0.26), vec3(0.32, 0.035, 0.27), 0.02), RED);
  }
  // 선실 창문과 문
  if (s.x > 3.0) {
    for (int i = 0; i < 2; i++) {
      vec3 q = s - vec3(4.75 + float(i) * 1.55, 2.45, girth(2.45));
      add(r, max(box(q, vec3(0.45, 0.42, 0.1), 0.05), -box(q, vec3(0.34, 0.31, 0.4), 0.02)), GOLD);
      add(r, box(q + vec3(0, 0, 0.02), vec3(0.36, 0.33, 0.06), 0.0), GLASS);
      add(r, min(box(q, vec3(0.03, 0.33, 0.07), 0.0), box(q, vec3(0.36, 0.03, 0.07), 0.0)), GOLD);
    }
    vec3 q = s - vec3(3.6, FLOOR + 0.72, 0.55);
    add(r, box(q, vec3(0.08, 0.74, 0.52), 0.04), TRIM);
    add(r, box(q + vec3(0.05, 0.03, 0), vec3(0.08, 0.66, 0.42), 0.02), DARKWOOD);
    add(r, ball(q - vec3(-0.17, 0.0, 0.28), 0.06), GOLD);
    vec3 w = s - vec3(3.6, FLOOR + 1.0, 2.05);
    add(r, max(box(w, vec3(0.09, 0.36, 0.42), 0.04), -box(w, vec3(0.4, 0.27, 0.33), 0.0)), GOLD);
    add(r, box(w, vec3(0.06, 0.28, 0.34), 0.0), GLASS);
    add(r, min(box(w, vec3(0.08, 0.28, 0.025), 0.0), box(w, vec3(0.08, 0.025, 0.34), 0.0)), GOLD);
    // 높은 갑판으로 오르는 계단
    for (int i = 0; i < 6; i++) { float k = float(i); add(r, box(s - vec3(2.35 + k * 0.23, FLOOR + 0.14 + k * 0.145, -2.45), vec3(0.14, 0.15 + k * 0.145, 0.62), 0.02), STAIR); }
    // 타륜
    vec3 h = s - vec3(4.75, UPPER + 0.95, 0.35); h.xz = rot(0.95) * h.xz;
    add(r, box(h - vec3(0, -0.5, -0.12), vec3(0.13, 0.5, 0.1), 0.03), DARKWOOD);
    add(r, ring(h.xzy, 0.5, 0.055), TRIM);
    vec3 a = h; float turn = atan(a.y, a.x), sector = 6.2832 / 8.0; turn -= sector * floor(turn / sector + 0.5); a.xy = length(a.xy) * vec2(cos(turn), sin(turn));
    add(r, stick(a, vec3(0), vec3(0.72, 0, 0), 0.036), TRIM);
    add(r, drum(h.xzy, 0.08, 0.13, 0.02), GOLD);
    // 배 뒤쪽 등
    for (int i = 0; i < 2; i++) {
      vec3 l = s - vec3(7.25, UPPER + 0.5, i == 0 ? 3.1 : -3.1);
      add(r, stick(l, vec3(0), vec3(0, 0.95, 0), 0.055), IRON);
      add(r, box(l - vec3(0, 1.25, 0), vec3(0.17, 0.23, 0.17), 0.04), GLASS);
      add(r, min(drum(l - vec3(0, 1.0, 0), 0.05, 0.25, 0.02), cone(l, vec3(0, 1.5, 0), vec3(0, 1.75, 0), 0.24, 0.03)), GOLD);
    }
    barrelAt(r, s - vec3(6.3, UPPER + 0.47, -2.2), 0.46, 0.36);
  }
  // 돛대, 활대, 망루
  vec3 mast = vec3(-1.0, FLOOR, -1.45);
  add(r, cone(s, mast, mast + vec3(0, 7.35, 0), 0.25, 0.11), TRIM);
  add(r, max(abs(length(s.xz - mast.xz) - 0.25) - 0.05, abs(abs(s.y - FLOOR - 0.55) - 0.25) - 0.06), IRON);
  vec3 q; vec2 cloth = sailFrame(s, q); add(r, cloth.x, cloth.y);
  add(r, cone(vec3(abs(q.x), q.yz), vec3(0, 1.57, 0.05), vec3(3.05, 1.57, 0.05), 0.11, 0.06), DARKWOOD);
  add(r, cone(vec3(abs(q.x), q.yz), vec3(0, -1.57, 0.05), vec3(3.15, -1.57, 0.05), 0.1, 0.06), DARKWOOD);
  vec3 nest = s - mast - vec3(0, 6.35, 0);
  add(r, max(max(length(nest.xz) - 0.52 - nest.y * 0.12, abs(nest.y) - 0.26), -max(length(nest.xz) - 0.43 - nest.y * 0.12, -0.18 - nest.y)) * 0.85, BARREL);
  add(r, ring(nest - vec3(0, 0.26, 0), 0.54, 0.05), TRIM);
  vec3 f = s - mast - vec3(0, 6.98, 0); f.xz = rot(-TURN) * f.xz; f.z += 0.13 * sin(f.x * 3.2) * f.x;
  add(r, box(f - vec3(0.78, -0.02, 0), vec3(0.72, 0.43, 0.025), 0.01) * 0.75, FLAG);
  // 밧줄: 뱃머리와 뒤쪽, 먼 쪽 난간으로
  vec3 tip = mast + vec3(0, 6.2, 0);
  add(r, stick(s, tip, vec3(-9.4, 3.55, 0), 0.03), ROPE);
  add(r, stick(s, tip, vec3(7.2, UPPER + 0.6, -2.4), 0.03), ROPE);
  for (int i = 0; i < 3; i++) add(r, stick(s, tip, vec3(-2.6 + float(i) * 1.5, FLOOR + 0.7, -3.75), 0.028), ROPE);
  for (int i = 0; i < 7; i++) { float k = 0.1 + float(i) * 0.105; add(r, stick(s, mix(vec3(-2.6, FLOOR + 0.7, -3.75), tip, k), mix(vec3(0.4, FLOOR + 0.7, -3.75), tip, k), 0.022), ROPE); }
  // 뱃머리
  add(r, cone(s, vec3(-6.9, 2.35, 0), vec3(-9.9, 3.75, 0), 0.2, 0.09), DARKWOOD);
  add(r, ball(s - vec3(-9.95, 3.78, 0), 0.15), GOLD);
  // 갑판 위의 물건
  if (s.x < 3.6 && s.y < 4.4) {
    cannon(r, s - vec3(-3.3, FLOOR, -2.35));
    cannon(r, s - vec3(1.0, FLOOR, -2.62));
    vec3 c = s - vec3(-0.35, FLOOR, -2.75); chest(r, vec3(rot(0.12) * c.xz, c.y).xzy);
    // 지도 탁자
    vec3 t = s - vec3(2.35, FLOOR, 0.05);
    barrelAt(r, t - vec3(0, 0.36, 0), 0.36, 0.34);
    add(r, drum(t - vec3(0, 0.77, 0), 0.05, 0.62, 0.02), DARKWOOD);
    vec3 paper = t - vec3(0, 0.84, 0); paper.xz = rot(0.35) * paper.xz;
    add(r, box(paper, vec3(0.46, 0.012, 0.32), 0.005), PAPER);
    add(r, stick(paper, vec3(-0.46, 0.03, -0.32), vec3(-0.46, 0.03, 0.32), 0.045), PAPER);
    add(r, drum(t - vec3(0.36, 0.9, -0.3), 0.07, 0.07, 0.02), BLACK);
    // 고치는 중인 나무 상자와 널빤지
    add(r, crate(s - vec3(-4.55, FLOOR + 0.4, 1.05), 0.4), CRATE);
    vec3 b = s - vec3(-4.5, FLOOR + 0.86, 1.05); b.xz = rot(0.3) * b.xz; add(r, box(b, vec3(0.78, 0.05, 0.17), 0.01), CRATE);
    for (int i = 0; i < 3; i++) { vec3 l = s - vec3(-5.35 - float(i) * 0.05, FLOOR + 0.06 + float(i) * 0.1, -0.35); l.xz = rot(1.2 + float(i) * 0.12) * l.xz; add(r, box(l, vec3(0.85, 0.05, 0.14), 0.01), CRATE); }
    // 통, 상자, 밧줄 더미
    barrelAt(r, s - vec3(-2.05, FLOOR + 0.47, -2.95), 0.46, 0.36);
    barrelAt(r, s - vec3(-4.75, FLOOR + 0.42, -2.15), 0.41, 0.33);
    add(r, crate(s - vec3(3.05, FLOOR + 0.38, 2.75), 0.37), CRATE);
    vec3 k = s - vec3(-6.2, FLOOR + 0.02, 0.65); k.y -= 0.13 * clamp(floor(k.y / 0.13 + 0.5), 0.0, 2.0); add(r, ring(k, 0.34, 0.075), ROPE);
    // 화물칸 뚜껑
    add(r, max(box(s - vec3(-0.5, FLOOR + 0.05, 1.75), vec3(0.98, 0.09, 0.72), 0.03), -box(s - vec3(-0.5, FLOOR + 0.1, 1.75), vec3(0.84, 0.12, 0.58), 0.0)), TRIM);
    vec3 g = s - vec3(-0.5, FLOOR + 0.05, 1.75);
    add(r, box(g, vec3(0.85, 0.06, 0.59), 0.0), GRATE);
    // 상자 위의 앵무새
    vec3 b2 = s - vec3(3.05, FLOOR + 0.95, 2.75);
    add(r, smin(egg(b2 - vec3(0, 0.08, 0), vec3(0.14, 0.2, 0.14)), ball(b2 - vec3(-0.06, 0.3, 0.02), 0.115), 0.08), PARROT);
    add(r, stick(b2, vec3(0.06, -0.02, -0.05), vec3(0.17, -0.3, -0.12), 0.05), PARROT);
    add(r, ball(b2 - vec3(-0.17, 0.27, 0.05), 0.05), BLACK);
  }
}

void island(inout vec2 r, vec3 p) {
  vec3 q = p - vec3(-1.7, 0.0, 6.55);
  float bound = length(q - vec3(0, 1.4, 0)) - 2.7;
  if (bound > 0.5) { add(r, bound, 0.0); return; }
  add(r, egg(q + vec3(0, 0.25, 0), vec3(1.45, 0.66, 0.95)) * 0.8, SAND);
  add(r, smin(ball(q - vec3(0.95, 0.3, 0.2), 0.42), ball(q - vec3(1.3, 0.12, 0.5), 0.3), 0.15) - 0.05 * noise(q.xz * 5.0), ROCK);
  vec3 a = vec3(-0.2, 0.3, 0), b = vec3(-0.35, 1.35, 0.05), c = vec3(-0.05, 2.5, 0.1);
  add(r, min(cone(q, a, b, 0.17, 0.13), cone(q, b, c, 0.13, 0.1)), TRUNK);
  add(r, min(ball(q - c - vec3(0.13, -0.12, 0.1), 0.12), ball(q - c - vec3(-0.12, -0.13, 0.08), 0.11)), TRUNK);
  vec3 l = q - c; float ang = atan(l.z, l.x), sector = 6.2832 / 8.0; float id = floor(ang / sector + 0.5); ang -= sector * id;
  float len = length(l.xz), x = len * cos(ang), z = len * sin(ang), droop = 0.42 * x - 0.36 * x * x - 0.02 * mod(id, 2.0);
  float leaf = max(max(abs(l.y - droop + abs(z) * 0.5) - 0.03, abs(z) - 0.26 * sin(clamp(x / 1.5, 0.0, 1.0) * 3.1416) - 0.02), x - 1.5);
  add(r, leaf * 0.55, LEAF);
}

/** 넓은 바다를 채우는 바위와 고래 꼬리 */
void faraway(inout vec2 r, vec3 p) {
  vec3 q = p - ROCKS;
  float bound = length(q) - 2.2;
  if (bound > 0.5) add(r, bound, 0.0);
  else {
    float d = smin(egg(q, vec3(0.95, 0.85, 0.7)), egg(q - vec3(0.95, -0.1, 0.35), vec3(0.6, 0.5, 0.5)), 0.2);
    d = min(d, egg(q - vec3(-1.05, -0.1, 0.5), vec3(0.42, 0.34, 0.36)));
    add(r, (d - 0.07 * noise(p.xz * 4.0 + p.y * 3.0)) * 0.7, ROCK);
  }
  q = p - TAIL; q.xz = rot(-0.35) * q.xz;
  bound = length(q - vec3(0, 0.6, 0)) - 1.6;
  if (bound > 0.5) { add(r, bound, 0.0); return; }
  float body = cone(q, vec3(0, -0.4, 0.25), vec3(0, 0.75, 0), 0.36, 0.11);
  vec3 f = vec3(abs(q.x), q.yz) - vec3(0.42, 0.98, -0.04); f.xy = rot(0.42) * f.xy; f.y += 0.45 * f.x * f.x;
  add(r, smin(body, egg(f, vec3(0.56, 0.21, 0.09)), 0.14) * 0.75, WHALE);
}

vec2 map(vec3 p) {
  vec2 r = vec2(1e5, 0.0);
  if (uPart == 1) return vec2((p.y - waves(p.xz)) * 0.8, WATER);
  if (p.y < 1.4) {
    add(r, (p.y - waves(p.xz)) * 0.8, WATER);
    // 상어 지느러미와 작은 배
    vec3 f = p - vec3(-4.9, 0.02, 4.35); f.xz = rot(0.5) * f.xz;
    float fin = max(max(abs(f.z) - 0.05 * (1.0 - f.y), -f.x - 0.35 + f.y * 0.75), max(f.x - 0.3 + 0.25 * sin(f.y * 2.6), f.y - 0.62));
    add(r, fin * 0.8, FIN);
    vec3 b = p - vec3(3.5, 0.22, 5.35); b.xz = rot(-0.45) * b.xz;
    float w = 0.62 - 0.12 * clamp(0.4 - b.y, 0.0, 1.0);
    float shape = length(vec2(max(abs(b.x) - 0.35, 0.0) / 1.7, b.z)) - w;
    add(r, max(max(shape, abs(b.y) - 0.34), -max(shape + 0.12, -0.18 - b.y)) * 0.8, BOAT);
    add(r, max(abs(shape + 0.05) - 0.08, abs(b.y - 0.34) - 0.04) * 0.8, TRIM);
    add(r, min(box(b - vec3(0.35, 0.16, 0), vec3(0.12, 0.03, 0.54), 0.01), box(b - vec3(-0.45, 0.16, 0), vec3(0.12, 0.03, 0.5), 0.01)), TRIM);
    vec3 o = b - vec3(0, 0.36, 0); add(r, stick(o, vec3(0.1, 0.02, 0.2), vec3(-0.35, 0.02, 1.25), 0.035), DARKWOOD);
    barrelAt(r, vec3(p.x - 0.75, (rot(1.3) * (p.yz - vec2(0.05, 7.75))).x, (rot(1.3) * (p.yz - vec2(0.05, 7.75))).y), 0.36, 0.29);
  }
  else add(r, p.y - 0.7, 0.0);
  island(r, p);
  faraway(r, p);
  ship(r, toShip(p));
  return r;
}

/** 해골과 엇갈린 뼈. 안쪽이면 1 */
float skull(vec2 p) {
  float bones = 1e5;
  for (int i = 0; i < 2; i++) { vec2 q = p - vec2(0, -0.28); q = rot(i == 0 ? 0.5 : -0.5) * q; float d = max(abs(q.y) - 0.055, abs(q.x) - 0.62); d = min(d, length(vec2(abs(q.x) - 0.64, abs(q.y) - 0.07)) - 0.085); bones = min(bones, d); }
  float head = min(length((p - vec2(0, 0.16)) * vec2(1.0, 1.06)) - 0.38, box2(p - vec2(0, -0.2), vec2(0.2, 0.15)) - 0.03);
  vec2 e = vec2(abs(p.x) - 0.155, p.y - 0.12);
  float holes = min(length(e * vec2(1.0, 0.9)) - 0.105, max(abs(p.x) - 0.05 * (0.9 - (p.y + 0.06) * 8.0), abs(p.y + 0.06) - 0.05));
  holes = min(holes, max(abs(abs(p.x) - 0.07) - 0.012, abs(p.y + 0.3) - 0.07));
  float gap = max(bones, -(head - 0.05));
  return smoothstep(0.008, -0.008, min(gap, max(head, -holes)));
}

/** 바닥에 흩어진 꽃잎이나 잎 */
vec4 litter(vec2 p) {
  if (uSeason == 1 || uSeason == 3) return vec4(0.0);
  float size = uSeason == 0 ? 0.62 : 0.95;
  vec2 cell = floor(p / size), at = fract(p / size) - 0.5; vec2 h = hash2(cell);
  if (hash(cell + 9.1) > (uSeason == 0 ? 0.62 : 0.5)) return vec4(0.0);
  at -= (h - 0.5) * 0.55; at = rot(h.x * 6.28) * at * size;
  float len = uSeason == 0 ? 0.085 : 0.15, d = abs(at.x) / len + pow(at.y / (len * 0.6), 2.0);
  vec3 c = uSeason == 0 ? mix(vec3(0.95, 0.62, 0.72), vec3(1.0, 0.82, 0.87), h.y) : mix(vec3(0.72, 0.16, 0.05), vec3(0.88, 0.5, 0.1), h.y);
  return vec4(c, smoothstep(1.0, 0.86, d));
}

Look look(vec3 p, float m, vec3 n) {
  Look s = Look(vec3(0.5), 0.75, 0.0, 0.0);
  vec3 q = toShip(p);
  bool flat_ = n.y > 0.75;
  if (m == WATER) {
    // 뒤에 깔리는 바다는 양옆으로 뒤집어 이으므로 배와 바위의 흔적을 남기지 않는다.
    bool open = uPart == 1;
    float d = open ? 99.0 : plan(q.xz, girth(0.0));
    vec2 w = p.xz + 0.12 * sin(p.zx * 2.3);
    vec2 c = w * 0.95, i = floor(c), f = fract(c); float a = 9.0, b = 9.0;
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { vec2 g = vec2(x, y); float e = length(g + 0.5 + 0.4 * sin(hash2(i + g) * 6.28) - f); if (e < a) { b = a; a = e; } else b = min(b, e); }
    float away = smoothstep(-6.0, -26.0, p.z);
    float net = smoothstep(0.11, 0.0, b - a) * 0.34 * (1.0 - away);
    float foam = smoothstep(0.42 + 0.22 * noise(p.xz * 2.2), 0.1, d);
    float shore = open ? 0.0 : smoothstep(1.45, 1.0, length((p.xz - vec2(-1.7, 6.55)) / vec2(1.4, 0.95)));
    vec3 deep = mix(vec3(0.01, 0.20, 0.30), vec3(0.02, 0.38, 0.44), fbm(p.xz * 0.35));
    if (uSeason == 0) deep = mix(deep, vec3(0.06, 0.42, 0.52), 0.35);
    if (uSeason == 2) deep = mix(deep, vec3(0.02, 0.22, 0.34), 0.45);
    if (uSeason == 3) deep = mix(deep, vec3(0.12, 0.34, 0.45), 0.5);
    // 바위와 고래 둘레의 물거품, 드문드문 이는 흰 물결
    if (!open) foam = max(foam, smoothstep(0.45, 0.0, length((p.xz - ROCKS.xz - vec2(0, 0.25)) / vec2(1.7, 0.95)) - 0.62 - 0.4 * noise(p.xz * 2.6)) * 0.85);
    if (!open) foam = max(foam, 0.8 * smoothstep(0.35, 0.0, length((p.xz - TAIL.xz) / vec2(0.75, 0.6)) - 0.65 - 0.2 * noise(p.xz * 4.0)));
    foam = max(foam, 0.4 * smoothstep(0.72, 0.84, fbm(vec2(p.x * 0.42, p.z * 1.5) + 11.0)) * (1.0 - away));
    s.color = mix(mix(deep, vec3(0.10, 0.60, 0.60), max(net, shore * 0.8)), vec3(0.88, 0.95, 0.95), max(foam, 0.0) * 0.85);
    s.rough = 0.12 + foam * 0.5;
    if (uSeason == 3 && (open || d > 1.3 && length(p.xz - ROCKS.xz) > 2.6 && length(p.xz - TAIL.xz) > 1.6 && length((p.xz - vec2(-1.7, 6.55)) / vec2(1.5, 1.0)) > 1.5 && length(p.xz - vec2(3.5, 5.35)) > 2.2)) {
      // 떠다니는 얼음 조각
      vec2 k = p.xz * 0.62 + 5.0, cell = floor(k), g = fract(k) - 0.5; vec2 h = hash2(cell);
      g -= (h - 0.5) * 0.45; float t = atan(g.y, g.x), size = (0.2 + 0.16 * h.x) * (1.0 + 0.13 * sin(t * 3.0 + h.x * 6.0) + 0.09 * sin(t * 5.0 + h.y * 9.0));
      float ice = step(0.62, hash(cell + 3.7)) * smoothstep(0.012, -0.012, length(g) - size), rim = step(0.62, hash(cell + 3.7)) * smoothstep(0.012, -0.012, length(g - vec2(0, 0.045)) - size);
      s.color = mix(s.color, vec3(0.42, 0.68, 0.78), rim); s.color = mix(s.color, vec3(0.88, 0.94, 0.97), ice); s.rough = mix(s.rough, 0.8, max(ice, rim));
    }
  }
  else if (m == HULL) { s.color = planks(vec3(0.40, 0.19, 0.085), q.x, q.y - 0.055 * pow(max(-q.x - 2.0, 0.0), 1.5) * 0.7, 0.3, 3.4); if (q.y < 0.5) s.color = mix(s.color, vec3(0.42, 0.07, 0.045), 0.55); }
  else if (m == DECK) { s.color = planks(vec3(0.60, 0.385, 0.2), q.x, q.z, 0.4, 3.1); s.rough = 0.6; }
  else if (m == CABIN) { s.color = planks(vec3(0.46, 0.22, 0.10), q.y * 0.5, q.x > 3.75 ? q.x : q.z, 0.34, 9.0); }
  else if (m == STAIR) s.color = wood(vec3(0.50, 0.29, 0.14), q.z, q.x + q.y);
  else if (m == TRIM) s.color = wood(vec3(0.27, 0.105, 0.045), q.x + q.y * 0.5, q.z);
  else if (m == DARKWOOD) s.color = wood(vec3(0.24, 0.115, 0.055), q.x, q.y + q.z);
  else if (m == BARREL) s.color = planks(vec3(0.42, 0.215, 0.095), q.y, atan(fract(q.z * 0.5) - 0.5, fract(q.x * 0.5) - 0.5), 0.35, 9.0);
  else if (m == CRATE) s.color = planks(vec3(0.60, 0.39, 0.20), q.x, q.y + q.z * 0.7, 0.2, 9.0);
  else if (m == CHEST) s.color = wood(vec3(0.34, 0.14, 0.05), q.x, q.y + q.z);
  else if (m == IRON) { s.color = vec3(0.055, 0.06, 0.07); s.rough = 0.35; }
  else if (m == GOLD) { s.color = vec3(0.92, 0.58, 0.16); s.rough = 0.42; s.metal = 0.45; }
  else if (m == SAIL) {
    vec3 u; sailFrame(q, u);
    s.color = vec3(0.86, 0.79, 0.65) * mix(0.93, 1.03, fbm(u.xy * 3.0));
    s.color *= 1.0 - 0.16 * smoothstep(0.03, 0.0, abs(fract(u.x / 0.92 + 0.5) - 0.5) * 0.92);
    s.color = mix(s.color, vec3(0.07, 0.06, 0.065), skull((u.xy - vec2(0, 0.1)) / 1.5));
  }
  else if (m == FLAG) { vec3 f = q - vec3(-1.0, FLOOR + 6.98, -1.45); f.xz = rot(-TURN) * f.xz; s.color = mix(vec3(0.03, 0.03, 0.035), vec3(0.88), skull((f.xy - vec2(0.8, 0.0)) / 0.52)); }
  else if (m == ROPE) s.color = vec3(0.62, 0.45, 0.24) * (0.82 + 0.25 * sin(q.x * 46.0 + q.y * 46.0 + q.z * 30.0));
  else if (m == GLASS) { s.color = vec3(1.0, 0.73, 0.32); s.glow = 0.75; s.rough = 0.1; }
  else if (m == RED) s.color = vec3(0.50, 0.065, 0.04);
  else if (m == SAND) s.color = vec3(0.86, 0.70, 0.45) * mix(0.9, 1.08, noise(p.xz * 16.0));
  else if (m == ROCK) s.color = vec3(0.36, 0.36, 0.37) * mix(0.75, 1.2, fbm(p.xz * 5.0 + p.y * 3.0));
  else if (m == TRUNK) s.color = vec3(0.42, 0.27, 0.14) * (0.8 + 0.3 * step(0.5, fract(p.y * 6.0)));
  else if (m == LEAF) s.color = (uSeason == 2 ? vec3(0.42, 0.44, 0.08) : vec3(0.12, 0.42, 0.10)) * mix(0.75, 1.25, noise(p.xz * 7.0));
  else if (m == PAPER) {
    vec3 u = q - vec3(2.35, FLOOR, 0.05); u.xz = rot(0.35) * u.xz;
    s.color = vec3(0.86, 0.72, 0.47) * mix(0.85, 1.05, fbm(u.xz * 9.0));
    float path = abs(u.z - 0.1 * sin(u.x * 9.0)); if (abs(u.x) < 0.27 && path < 0.014 && fract(u.x * 9.0) < 0.6) s.color = vec3(0.3, 0.12, 0.05);
    vec2 x = u.xz - vec2(0.3, 0.05); if (min(abs(x.x - x.y), abs(x.x + x.y)) < 0.018 && length(x) < 0.08) s.color = vec3(0.65, 0.05, 0.03);
  }
  else if (m == GRATE) { vec2 g = abs(fract(q.xz / 0.2) - 0.5); s.color = max(g.x, g.y) > 0.32 ? wood(vec3(0.40, 0.22, 0.10), q.x, q.z) : vec3(0.02); }
  else if (m == FIN) { s.color = vec3(0.12, 0.17, 0.22); s.rough = 0.3; }
  else if (m == BOAT) s.color = planks(vec3(0.50, 0.28, 0.13), p.x, p.y, 0.16, 9.0);
  else if (m == WHALE) { s.color = mix(vec3(0.10, 0.19, 0.28), vec3(0.17, 0.29, 0.39), fbm(p.xy * 4.0)); s.rough = 0.25; }
  else if (m == BLACK) { s.color = vec3(0.025); s.rough = 0.3; }
  else if (m == PARROT) { vec3 u = q - vec3(3.05, FLOOR + 0.95, 2.75); s.color = u.x > 0.05 && u.y < 0.15 ? vec3(0.05, 0.25, 0.65) : vec3(0.75, 0.07, 0.04); if (u.y > 0.2 && u.x < -0.09) s.color = vec3(0.9, 0.88, 0.8); }

  if (flat_ && (m == DECK || m == WATER)) {
    vec4 l = litter(p.xz + 40.0);
    if (hash(floor(p.xz * (m == WATER ? 0.5 : 1.0))) > (m == WATER ? 0.62 : 0.45) && p.z > -8.0) s.color = mix(s.color, l.rgb, l.a);
  }
  if (uSeason == 3 && m != WATER && m != GLASS && m != PAPER && m != WHALE && m != FIN && m != PARROT) {
    float cover = smoothstep(0.55, 0.85, n.y) * smoothstep(0.30, 0.55, fbm(p.xz * 1.1 + 4.0) + (m == DECK ? -0.04 : m == LEAF ? -0.02 : 0.25));
    s.color = mix(s.color, vec3(0.86, 0.90, 0.95), cover); s.rough = mix(s.rough, 0.9, cover); s.metal *= 1.0 - cover;
  }
  return s;
}

// ── 하늘과 먼 섬 ─────────────────────────────────────

const float HORIZON = 172.0;  // 해, 달, 별은 이 위에 뜬다 (public/sky.js)
const float BEND = 360.0;     // 이 위쪽 바다는 수평선으로 모이게 눕힌다

vec3 bySeason(vec3 a, vec3 b, vec3 c, vec3 d) { return uSeason == 0 ? a : uSeason == 1 ? b : uSeason == 2 ? c : d; }
vec3 haze() { return bySeason(vec3(0.72, 0.90, 0.98), vec3(0.62, 0.88, 1.0), vec3(1.0, 0.80, 0.60), vec3(0.78, 0.87, 0.95)); }

/** 수평선에 걸린 섬. 색과 진하기를 돌려준다 */
vec4 isle(vec2 at, float cx, float w, float tall, float seed) {
  float u = (at.x - cx) / w, up = HORIZON + 5.0 - at.y;
  if (abs(u) > 1.25 || up < -3.0) return vec4(0.0);
  vec3 ground = bySeason(vec3(0.36, 0.62, 0.30), vec3(0.20, 0.52, 0.20), vec3(0.62, 0.34, 0.14), vec3(0.82, 0.90, 0.96));
  float top = tall * pow(max(0.0, 1.0 - u * u), 0.7) * (0.75 + 0.45 * noise(vec2(u * 2.6 + seed, seed)));
  if (uSeason == 3) top = tall * 1.25 * max(0.0, 1.0 - abs(u) * (0.9 + 0.3 * sin(seed))) * (0.55 + 0.75 * abs(fract(u * 1.7 + seed) - 0.5) * 2.0);
  vec4 c = vec4(ground * mix(0.72, 1.1, clamp(up / tall, 0.0, 1.0)), smoothstep(1.5, -1.5, up - top));
  if (uSeason == 3) c.rgb = mix(c.rgb, vec3(0.46, 0.66, 0.80), 0.55 * smoothstep(0.25, 0.75, noise(vec2(u * 7.0 + seed, up * 0.06))));
  if (uSeason != 3) for (int i = 0; i < 7; i++) {
    float k = (float(i) - 3.0) / 3.6 + 0.09 * sin(seed * 3.0 + float(i) * 2.0), base = tall * pow(max(0.0, 1.0 - k * k), 0.7) * 0.72, size = 10.0 + 7.0 * hash(vec2(seed, float(i)));
    vec2 q = vec2(at.x - cx - k * w, up - base - size * 1.15);
    if (uSeason == 1) { // 야자수
      float trunk = max(abs(q.x + 0.06 * q.y) - 1.8, abs(q.y + size * 0.5) - size * 0.9);
      c = mix(c, vec4(0.34, 0.22, 0.11, 1.0), smoothstep(1.0, -1.0, trunk));
      vec2 l = q - vec2(0, size * 0.4); float a = atan(l.y, l.x), leaf = length(l * vec2(1.0, 1.25)) - size * (0.72 + 0.5 * abs(sin(a * 2.5 + 0.4)));
      c = mix(c, vec4(vec3(0.13, 0.46, 0.15) * mix(0.8, 1.3, clamp(l.y / size + 0.5, 0.0, 1.0)), 1.0), smoothstep(1.0, -1.0, leaf));
    } else {
      float crown = length(q) - size * (0.95 + 0.12 * sin(atan(q.y, q.x) * 6.0 + seed));
      vec3 bloom = uSeason == 0 ? vec3(0.98, 0.62, 0.74) : mix(vec3(0.80, 0.24, 0.08), vec3(0.92, 0.55, 0.12), hash(vec2(float(i), seed)));
      c = mix(c, vec4(bloom * mix(0.75, 1.12, clamp(q.y / size * 0.5 + 0.5, 0.0, 1.0)), 1.0), smoothstep(1.2, -1.2, crown));
    }
  }
  // 물가의 모래와 물거품
  if (up < 5.0 && abs(u) < 1.02) c.rgb = mix(c.rgb, uSeason == 3 ? vec3(0.95) : vec3(0.95, 0.84, 0.62), 0.8);
  c.rgb = mix(c.rgb, haze(), 0.22);
  c.a *= smoothstep(-3.0, 0.0, up);
  return c;
}

vec3 heaven(vec2 at) {
  float k = clamp(at.y / HORIZON, 0.0, 1.0);
  vec3 c = mix(bySeason(vec3(0.42, 0.72, 0.95), vec3(0.20, 0.55, 0.95), vec3(0.52, 0.68, 0.88), vec3(0.55, 0.70, 0.86)), haze(), pow(k, 1.3));
  float puff = fbm(vec2(at.x * 0.0052, at.y * 0.017) + 3.0 * float(uSeason) + 1.0) + 0.12 * fbm(at * 0.03);
  float cloud = smoothstep(uSeason == 3 ? 0.46 : 0.57, 0.76, puff) * smoothstep(1.0, 0.75, k);
  return mix(c, bySeason(vec3(1.05, 0.98, 1.0), vec3(1.08), vec3(1.05, 0.92, 0.80), vec3(0.94, 0.97, 1.0)), cloud * 0.85);
}

/** 화면의 한 점에 보이는 바다 위의 자리 */
vec3 seaAt(vec2 at) {
  const float slope = 1.0 / (75.0 * 0.6564);
  float x = (at.x - 960.0) / 75.0, z = (at.y - 640.0) * slope;
  if (at.y < BEND) {
    float reach = BEND - HORIZON, near = max(at.y - HORIZON, 1.5);
    z = (BEND - 640.0) * slope - slope * reach * reach * (1.0 / near - 1.0 / reach);
    x *= reach / near;
  }
  return vec3(x, waves(vec2(x, z)), z);
}

// 화면 1920×1200 기준으로 가운데(960, 640)에 원점이 오고, 가로 75픽셀이 1이다.
const float TILT = 0.716, FAR = 78.0;
void main() {
  state = uint(gl_FragCoord.x) * 1973u + uint(gl_FragCoord.y) * 9277u + uint(uFrame) * 26699u + 17u; rnd();
  vec2 at = (vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y) + vec2(rnd(), rnd()) - 0.5) * 1920.0 / uRes.x;
  vec2 s = vec2(at.x - 960.0, 640.0 - at.y) / 75.0;
  vec3 forward = vec3(0, -sin(TILT), -cos(TILT)), up = vec3(0, cos(TILT), -sin(TILT));
  float m = 0.0, t = -1.0;
  vec3 eye = -forward * FAR, d = normalize(forward * FAR + vec3(s.x, 0, 0) + up * s.y);
  if (uPart == 0) {
    t = march(eye, d, FAR - 16.0, FAR + 22.0, 220, m);
    // 배는 원근이 거의 없고 바다는 끝없이 멀어지므로, 먼 바다의 자리는 아래에서 따로 구한다.
    if (t > 0.0 && (m != WATER || at.y >= BEND)) { color = vec4(trace(eye, d, t, m, 34.0), 1.0); return; }
  }
  vec3 c = heaven(at);
  if (at.y > HORIZON) {
    vec3 p = seaAt(at);
    float far = clamp((BEND - at.y) / (BEND - HORIZON), 0.0, 1.0);
    c = mix(trace(p - d * 10.0, d, 10.0, WATER, 34.0), haze(), 0.6 * pow(far, 2.5));
  }
  if (uPart == 1) {
    vec4 i;
    i = isle(at, 235.0, 175.0, 40.0, 1.3); c = mix(c, i.rgb, i.a);
    i = isle(at, 560.0, 70.0, 20.0, 4.1); c = mix(c, i.rgb, i.a);
    i = isle(at, 1700.0, 150.0, 46.0, 2.6); c = mix(c, i.rgb, i.a);
    color = vec4(c, 1.0);
  } else {
    float a = smoothstep(HORIZON + 12.0, HORIZON + 80.0, at.y);
    color = vec4(c * a, a);
  }
}
