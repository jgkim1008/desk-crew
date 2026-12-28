// 가운데 지붕을 걷어 안이 보이는 거북선. 바다와 하늘, 화면에 옮기는 방법은 sea.glsl에 있다.
// x는 오른쪽(배 뒤쪽), y는 위, z는 보는 사람 쪽이다.
const float HULL = 4.0, DECK = 5.0, TRIM = 6.0, DARKWOOD = 7.0, IRON = 8.0, GOLD = 9.0, WALL = 10.0, SHELL = 11.0, SPIKE = 12.0, BRONZE = 13.0,
  RED = 14.0, LANTERN = 15.0, BLACK = 16.0, SCALE = 17.0, IVORY = 18.0, MANE = 19.0, PAPER = 20.0, STONE = 21.0, FIRE = 22.0, RICE = 23.0, STRAW = 24.0,
  JAR = 25.0, SKINHEAD = 26.0, DRUM = 27.0, MAT = 28.0, FLAG = 29.0, SAND = 30.0, ROCK = 31.0, PINE = 32.0, TRUNK = 33.0, SHELLY = 34.0, SEASKIN = 35.0, KEG = 36.0;
const float TURN = 0.17;      // 배를 살짝 비스듬히 놓는다
const float FLOOR = 1.6;      // 안쪽 바닥 높이
const float EAVE = 4.0;       // 벽이 끝나고 지붕이 시작되는 높이
const float FORE = -6.6, AFT = 6.9, END = 9.0; // 지붕을 걷어낸 곳의 앞뒤, 배의 앞뒤 끝
const vec2 PLACE = vec2(0.6, 0.9);
const vec3 ISLET = vec3(-6.2, 0.0, 8.1), REEF = vec3(8.4, 0.0, 8.0), SWIMMER = vec3(1.4, 0.0, 8.2);

bool palms() { return false; }
vec3 toBoat(vec3 p) { p.xz -= PLACE; p.xz = rot(TURN) * p.xz; return p; }
/** 배 너비의 절반. 뱃머리와 뒤쪽으로 갈수록 좁아진다 */
float broad(float x) { return 4.7 - 1.5 * pow(clamp((-x - 5.0) / 4.0, 0.0, 1.0), 1.7) - 0.7 * pow(clamp((x - 6.0) / 3.0, 0.0, 1.0), 1.7); }
float outline(vec3 s, float inset) { return box2(vec2(s.x, s.z), vec2(END - inset, broad(s.x) - inset)); }
float lower(vec3 s) { return outline(s, 0.5 + 0.5 * pow(clamp((1.4 - s.y) / 2.4, 0.0, 1.0), 1.4)); }
/** 지붕 높이. 앞뒤 끝으로 갈수록 낮아진다 */
float crown(float x) { float e = max(FORE - x, x - AFT); return 2.0 * sqrt(max(0.05, 1.0 - pow(clamp(e / 2.75, 0.0, 1.0), 2.0))); }
bool within(vec3 s) { return s.x > FORE && s.x < AFT && abs(s.z) < broad(s.x) - 0.1 && s.y > FLOOR - 0.1 && s.y < EAVE - 0.02; }

float bulge(vec3 p, float h, float r) { return max(length(p.xz) - r * (1.0 - 0.28 * (p.y / h) * (p.y / h)), abs(p.y) - h) * 0.85 - 0.02; }
void keg(inout vec2 r, vec3 p, float h, float w) {
  add(r, bulge(p, h, w), KEG);
  add(r, max(abs(length(p.xz) - w * 0.9) - 0.03, abs(abs(p.y) - h * 0.52) - 0.05), IRON);
}
void cannon(inout vec2 r, vec3 p) {
  add(r, max(cone(p, vec3(0, 0.78, 0.85), vec3(0, 0.95, -1.35), 0.25, 0.19), -stick(p, vec3(0, 0.9, -1.0), vec3(0, 0.98, -1.9), 0.1)), BRONZE);
  for (int i = 0; i < 4; i++) { float k = float(i) * 0.27; vec3 c = mix(vec3(0, 0.78, 0.85), vec3(0, 0.95, -1.35), 0.04 + k); add(r, drum((p - c).xzy, 0.045, 0.29 - 0.06 * k, 0.02), BRONZE); }
  add(r, box(vec3(abs(p.x) - 0.24, p.y - 0.42, p.z - 0.1), vec3(0.07, 0.24, 0.72), 0.03), RED);
  add(r, box(p - vec3(0, 0.36, 0.1), vec3(0.2, 0.08, 0.66), 0.02), DARKWOOD);
  vec3 q = vec3(abs(p.x) - 0.36, p.y - 0.22, abs(p.z - 0.1) - 0.46);
  add(r, drum(q.yxz, 0.06, 0.22, 0.02), DARKWOOD);
  add(r, drum(q.yxz, 0.075, 0.07, 0.02), GOLD);
}
void lantern(inout vec2 r, vec3 p) {
  add(r, stick(p, vec3(0, 0.62, 0), vec3(0, 0.3, 0), 0.02), DARKWOOD);
  add(r, bulge(p, 0.27, 0.21), LANTERN);
  add(r, drum(vec3(p.x, abs(p.y) - 0.28, p.z), 0.035, 0.16, 0.015), GOLD);
  add(r, cone(p, vec3(0, -0.32, 0), vec3(0, -0.56, 0), 0.025, 0.045), RED);
}
/** 겉에 짚으로 엮은 띠를 두른 쌀가마니 */
void sack(inout vec2 r, vec3 p) {
  float d = max(length(p.yz) - 0.27, abs(p.x) - 0.46) - 0.05;
  add(r, d * 0.9, RICE);
  add(r, max(abs(length(p.yz) - 0.31) - 0.035, abs(abs(p.x) - 0.25) - 0.035), STRAW);
}
void jar(inout vec2 r, vec3 p, float k) {
  p /= k;
  add(r, max(egg(p - vec3(0, 0.42, 0), vec3(0.42, 0.5, 0.42)), -p.y) * k, JAR);
  add(r, smin(drum(p - vec3(0, 0.88, 0), 0.05, 0.33, 0.03), drum(p - vec3(0, 0.97, 0), 0.03, 0.12, 0.02), 0.05) * k, JAR);
}
/** 붉은 세모 깃발 */
void banner(inout vec2 r, vec3 p, float tall) {
  add(r, stick(p, vec3(0), vec3(0, tall, 0), 0.045), DARKWOOD);
  add(r, cone(p, vec3(0, tall, 0), vec3(0, tall + 0.3, 0), 0.07, 0.01), GOLD);
  vec3 f = p - vec3(0.05, tall - 0.55, 0); f.z += 0.1 * sin(f.x * 3.6) * f.x;
  add(r, max(max(abs(f.z) - 0.025, -f.x), max(abs(f.y) - 0.5 * (1.0 - f.x / 1.35), f.x - 1.35)) * 0.6, FLAG);
}

void dragon(inout vec2 r, vec3 s) {
  const float BIG = 1.22; // 머리를 조금 과장한다
  vec3 at = vec3(-9.85, 4.75, 0.1);
  float bound = length(s - vec3(-9.6, 4.4, 0.1)) - 2.9;
  if (bound > 0.6) { add(r, bound, 0.0); return; }
  float neck = smin(cone(s, vec3(-8.2, 2.6, 0), vec3(-9.35, 3.3, 0), 0.85, 0.62), cone(s, vec3(-9.35, 3.3, 0), at + vec3(0.2, 0, 0), 0.62, 0.55), 0.25);
  add(r, neck, SCALE);
  for (int i = 0; i < 4; i++) { vec3 a = mix(vec3(-9.0, 4.1, 0), vec3(-8.1, 3.5, 0), float(i) / 3.0); add(r, cone(s, a - vec3(0.2, 0.25, 0), a + vec3(0.35, 0.28, 0), 0.2, 0.02), MANE); }
  vec3 q = s - at; q.xz = rot(-0.75) * q.xz; q.xy = rot(-0.1) * q.xy; vec3 h = vec3(q.xy, abs(q.z)) / BIG;
  vec2 body = r; r = vec2(1e5, 0.0);
  float face = smin(egg(h, vec3(0.78, 0.62, 0.66)), egg(h - vec3(-0.78, -0.02, 0), vec3(0.62, 0.34, 0.45)), 0.25);
  face = smin(face, egg(h - vec3(-1.2, 0.12, 0.16), vec3(0.2, 0.18, 0.2)), 0.12);
  vec3 jaw = h - vec3(-0.62, -0.56, 0); jaw.xy = rot(-0.22) * jaw.xy;
  float gape = egg(h - vec3(-1.0, -0.32, 0), vec3(0.72, 0.17, 0.5));
  add(r, max(face, -gape), SCALE);
  add(r, smin(egg(jaw, vec3(0.62, 0.17, 0.36)), egg(h - vec3(-0.05, -0.42, 0), vec3(0.42, 0.3, 0.42)), 0.2), SCALE);
  add(r, egg(h - vec3(-0.6, -0.36, 0), vec3(0.5, 0.16, 0.32)), RED);
  add(r, egg(h - vec3(-0.9, -0.42, 0), vec3(0.34, 0.06, 0.15)), MANE);
  for (int i = 0; i < 3; i++) { float k = float(i); add(r, cone(h, vec3(-1.22 + k * 0.24, -0.2, 0.3 + 0.045 * k), vec3(-1.22 + k * 0.24, i == 0 ? -0.46 : -0.36, 0.3 + 0.045 * k), 0.07, 0.015), IVORY); add(r, cone(h, vec3(-1.08 + k * 0.22, -0.58, 0.22 + 0.05 * k), vec3(-1.08 + k * 0.22, -0.42, 0.22 + 0.05 * k), 0.055, 0.012), IVORY); }
  add(r, ball(h - vec3(-1.36, 0.14, 0.17), 0.065), BLACK);
  // 눈, 눈썹, 뿔, 갈기, 수염
  vec3 e = h - vec3(-0.48, 0.38, 0.44);
  add(r, ball(e, 0.21), IVORY);
  add(r, ball(e - vec3(-0.1, 0.0, 0.1), 0.125), BLACK);
  add(r, ball(e - vec3(-0.17, 0.08, 0.15), 0.035), IVORY);
  add(r, smin(cone(h, vec3(-0.68, 0.58, 0.4), vec3(-0.3, 0.68, 0.5), 0.09, 0.11), cone(h, vec3(-0.3, 0.68, 0.5), vec3(0.05, 0.9, 0.62), 0.11, 0.02), 0.08), GOLD);
  add(r, smin(cone(h, vec3(0.05, 0.5, 0.26), vec3(0.45, 1.0, 0.36), 0.12, 0.09), cone(h, vec3(0.45, 1.0, 0.36), vec3(0.98, 1.28, 0.5), 0.09, 0.02), 0.06), GOLD);
  add(r, cone(h, vec3(0.42, 0.96, 0.35), vec3(0.4, 1.38, 0.42), 0.065, 0.015), GOLD);
  for (int i = 0; i < 5; i++) { float k = float(i); vec3 a = mix(vec3(0.42, 0.52, 0.12), vec3(0.42, -0.42, 0.42), k / 4.0); add(r, cone(h, a, a + vec3(0.62, 0.22 - 0.1 * k, 0.16 + 0.07 * k), 0.17, 0.015), MANE); }
  add(r, smin(cone(h, vec3(-1.2, 0.0, 0.38), vec3(-1.35, -0.1, 0.85), 0.045, 0.035), cone(h, vec3(-1.35, -0.1, 0.85), vec3(-1.0, 0.22, 1.2), 0.035, 0.01), 0.05), GOLD);
  r.x *= BIG;
  add(r, body.x, body.y);
}

/** 등딱지 지붕. 가운데는 걷어냈다 */
void roof(inout vec2 r, vec3 s) {
  float cut = min(s.x - FORE, AFT - s.x), W = broad(s.x) + 0.12, H = crown(s.x);
  if (cut > 0.6 || s.y < EAVE - 0.9) return;
  vec2 k = vec2(s.z / W, (s.y - EAVE) / H); float a = length(k), b = length(k / vec2(W, H));
  float dome = max(max(a * (a - 1.0) / max(b, 1e-3), EAVE - s.y), max(cut, abs(s.x) - END - 0.1));
  add(r, dome * 0.7, SHELL);
  // 걷어낸 자리의 테두리
  add(r, max(max(abs(a * (a - 1.0) / max(b, 1e-3)) - 0.1, EAVE - s.y), abs(cut) - 0.09) * 0.7, GOLD);
  // 송곳
  float side = s.x < 0.0 ? FORE - 0.55 : AFT + 0.45, dir = s.x < 0.0 ? -1.0 : 1.0;
  float ix = clamp(floor((s.x - side) * dir / 0.72 + 0.5), 0.0, 2.0), x = side + dir * ix * 0.72;
  float w2 = broad(x) + 0.12, h2 = crown(x), step_ = 3.14159 / 9.0, shift = mod(ix, 2.0) * 0.5;
  float ang = atan((s.y - EAVE) / h2, s.z / w2), ia = (clamp(floor(ang / step_ - shift), 0.0, 8.0 - shift * 2.0) + 0.5 + shift) * step_;
  vec3 base = vec3(x, EAVE + h2 * sin(ia), w2 * cos(ia)), n = normalize(vec3(0.0, sin(ia) / h2, cos(ia) / w2));
  add(r, cone(s, base - n * 0.05, base + n * 0.46, 0.105, 0.012) * 0.8, SPIKE);
}

void inside(inout vec2 r, vec3 s) {
  // 화포 넷과 화약통, 포환
  for (int i = 0; i < 4; i++) cannon(r, s - vec3(-4.9 + float(i) * 2.45, FLOOR, -3.35));
  for (int i = 0; i < 3; i++) {
    vec3 c = s - vec3(-3.62 + float(i) * 2.45, FLOOR, -3.75);
    if (i == 1) { keg(r, c - vec3(-0.12, 0.42, 0), 0.41, 0.31); continue; }
    float balls = min(min(ball(vec3(abs(c.x) - 0.17, c.y - 0.16, c.z + 0.12), 0.165), ball(c - vec3(0, 0.16, 0.17), 0.165)), ball(c - vec3(0, 0.42, -0.02), 0.165));
    add(r, balls, IRON);
  }
  // 벽의 등
  for (int i = 0; i < 2; i++) lantern(r, s - vec3(i == 0 ? -3.68 : 3.72, 3.25, -4.05));
  // 작전 지도를 펼친 탁자
  vec3 t = s - vec3(2.7, FLOOR, 0.15);
  add(r, box(t - vec3(0, 0.62, 0), vec3(1.02, 0.06, 0.66), 0.03), DARKWOOD);
  add(r, box(vec3(abs(t.x) - 0.88, t.y - 0.3, abs(t.z) - 0.52), vec3(0.08, 0.3, 0.08), 0.02), RED);
  add(r, box(t - vec3(0, 0.695, 0), vec3(0.84, 0.012, 0.5), 0.005), PAPER);
  add(r, stick(vec3(abs(t.x), t.yz), vec3(0.84, 0.72, -0.5), vec3(0.84, 0.72, 0.5), 0.045), PAPER);
  add(r, drum(t - vec3(0.86, 0.8, -0.52), 0.1, 0.06, 0.02), GOLD);
  // 장수의 의자
  vec3 c = s - vec3(5.0, FLOOR, -3.1);
  add(r, box(c - vec3(0, 0.45, 0), vec3(0.46, 0.09, 0.4), 0.04), RED);
  add(r, box(vec3(abs(c.x) - 0.4, c.y - 0.24, abs(c.z) - 0.34), vec3(0.055, 0.24, 0.055), 0.02), DARKWOOD);
  add(r, box(c - vec3(0, 1.0, -0.38), vec3(0.46, 0.5, 0.06), 0.05), RED);
  add(r, box(vec3(abs(c.x) - 0.46, c.y - 0.98, c.z + 0.38), vec3(0.05, 0.62, 0.075), 0.03), GOLD);
  add(r, ball(c - vec3(0, 1.1, -0.32), 0.13), GOLD);
  // 북
  vec3 d = s - vec3(5.55, FLOOR + 0.98, -0.75); d.xz = rot(-0.5) * d.xz;
  add(r, max(length(d.xy) - 0.78 * (1.0 - 0.16 * pow(d.z / 0.42, 2.0)), abs(d.z) - 0.42) * 0.85, DRUM);
  add(r, max(length(d.xy) - 0.67, abs(d.z) - 0.445), SKINHEAD);
  float turn = atan(d.y, d.x), sector = 6.2832 / 14.0; turn -= sector * floor(turn / sector + 0.5);
  add(r, ball(vec3(length(d.xy) * vec2(cos(turn), sin(turn)), abs(d.z)) - vec3(0.7, 0, 0.36), 0.045), GOLD);
  add(r, box(vec3(abs(d.x) - 0.74, d.y + 0.52, d.z), vec3(0.08, 0.46, 0.12), 0.03), DARKWOOD);
  add(r, box(vec3(abs(d.x) - 0.74, d.y + 0.93, d.z), vec3(0.1, 0.05, 0.46), 0.03), DARKWOOD);
  // 솥을 건 부뚜막과 독, 쌀가마니
  vec3 k = s - vec3(-5.35, FLOOR, -0.55);
  add(r, max(max(box(k - vec3(0, 0.32, 0), vec3(0.68, 0.34, 0.56), 0.12), -box(k - vec3(0, 0.2, 0.55), vec3(0.24, 0.2, 0.42), 0.08)), -drum(k - vec3(0, 0.75, 0), 0.3, 0.4, 0.02)), STONE);
  add(r, egg(k - vec3(0, 0.1, 0.32), vec3(0.2, 0.12, 0.14)), FIRE);
  add(r, stick(k, vec3(-0.14, 0.06, 0.4), vec3(0.1, 0.07, 0.72), 0.045), DARKWOOD);
  add(r, stick(k, vec3(0.12, 0.06, 0.35), vec3(-0.02, 0.08, 0.76), 0.045), DARKWOOD);
  add(r, max(egg(k - vec3(0, 0.74, 0), vec3(0.47, 0.36, 0.47)), k.y - 0.86), BLACK);
  add(r, ring(k - vec3(0, 0.84, 0), 0.46, 0.05), BLACK);
  add(r, egg(k - vec3(0, 0.83, 0), vec3(0.39, 0.09, 0.39)), IVORY);
  jar(r, s - vec3(-6.05, FLOOR, -1.75), 0.8);
  jar(r, s - vec3(-5.45, FLOOR, -1.95), 0.62);
  sack(r, s - vec3(-5.75, FLOOR + 0.3, 1.15));
  sack(r, s - vec3(-5.6, FLOOR + 0.3, 1.8));
  sack(r, s - vec3(-5.65, FLOOR + 0.82, 1.48));
  // 고치는 중인 철갑판
  vec3 g = s - vec3(-2.3, FLOOR, 0.0);
  add(r, box(vec3(abs(g.x) - 0.5, g.y - 0.24, g.z), vec3(0.07, 0.25, 0.42), 0.02), KEG);
  vec3 plate = g - vec3(0, 0.55, 0); plate.xz = rot(0.12) * plate.xz;
  vec2 hx = abs(plate.xz); add(r, max(max(hx.x * 0.866 + hx.y * 0.5, hx.y) - 0.62, abs(plate.y) - 0.05), SHELL);
  add(r, cone(plate, vec3(0), vec3(0, 0.45, 0), 0.1, 0.012), SPIKE);
  add(r, cone(vec3(abs(plate.x), plate.yz), vec3(0.42, 0, 0.1), vec3(0.42, 0.34, 0.1), 0.08, 0.012), SPIKE);
  for (int i = 0; i < 3; i++) { vec3 l = s - vec3(-3.9, FLOOR + 0.06 + float(i) * 0.1, -0.85); l.xz = rot(1.35 + float(i) * 0.1) * l.xz; add(r, box(l, vec3(0.8, 0.05, 0.14), 0.01), RICE); }
  // 쉬는 자리의 멍석과 포환 궤짝, 화약통
  keg(r, s - vec3(3.45, FLOOR + 0.42, 2.0), 0.41, 0.31);
  add(r, box(s - vec3(6.0, FLOOR + 0.02, 2.65), vec3(0.88, 0.035, 0.7), 0.03), MAT);
  add(r, max(box(s - vec3(3.3, FLOOR + 0.25, 2.75), vec3(0.5, 0.25, 0.36), 0.03), -box(s - vec3(3.3, FLOOR + 0.42, 2.75), vec3(0.42, 0.25, 0.28), 0.0)), KEG);
  vec3 o = s - vec3(3.3, FLOOR + 0.4, 2.75); vec3 cell = vec3(o.x - 0.27 * clamp(floor(o.x / 0.27 + 0.5), -1.0, 1.0), o.y, abs(o.z) - 0.135);
  add(r, ball(cell, 0.13), IRON);
}

void boat(inout vec2 r, vec3 s) {
  float bound = box(s - vec3(-0.4, 3.6, 0), vec3(11.6, 5.0, 5.7), 0.0);
  if (bound > 0.8) { add(r, bound, 0.0); return; }
  float edge = outline(s, 0.0), wallIn = outline(s, 0.24), cut = min(s.x - FORE, AFT - s.x);
  // 아래 배와 그 위에 얹은 넓은 틀
  add(r, max(max(lower(s), s.y - 1.4), -1.2 - s.y) * 0.8, HULL);
  add(r, max(edge, abs(s.y - 1.46) - 0.14) * 0.85, DECK);
  add(r, max(abs(edge) - 0.09, abs(s.y - 1.46) - 0.16) * 0.85, TRIM);
  float bx = s.x - 0.95 * clamp(floor(s.x / 0.95 + 0.5), -8.0, 8.0);
  if (s.y < 1.9) add(r, box(vec3(bx, s.y - 1.16, abs(s.z) - broad(s.x) + 0.12), vec3(0.11, 0.12, 0.34), 0.03) * 0.8, RED);
  // 벽: 먼 쪽은 다 있고, 가까운 쪽은 안이 보이게 낮게 잘랐다
  float skin = max(edge, -wallIn), wall = max(max(skin, s.y - EAVE), s.z);
  wall = min(wall, max(skin, s.y - FLOOR - 0.42));
  wall = min(wall, max(max(edge, s.y - EAVE), cut));
  float gx = clamp(floor((s.x + 4.9) / 2.45 + 0.5), 0.0, 3.0) * 2.45 - 4.9;
  vec3 port = s - vec3(gx, 2.55, -4.6);
  wall = max(wall, -box(port, vec3(0.42, 0.38, 0.6), 0.03));
  vec3 near = s - vec3(s.x < 0.0 ? -7.55 : 7.85, 2.75, broad(s.x));
  wall = max(wall, -box(near, vec3(0.38, 0.34, 0.3), 0.03));
  add(r, max(wall, FLOOR - 0.05 - s.y) * 0.8, WALL);
  add(r, max(box(port - vec3(0, 0, 0.15), vec3(0.52, 0.48, 0.14), 0.03), -box(port, vec3(0.42, 0.38, 0.9), 0.02)), RED);
  add(r, max(box(near, vec3(0.48, 0.44, 0.08), 0.03), -box(near, vec3(0.38, 0.34, 0.4), 0.02)), RED);
  add(r, box(near + vec3(0, 0, 0.26), vec3(0.4, 0.36, 0.05), 0.0), BLACK);
  add(r, max(stick(near, vec3(0, 0, -0.3), vec3(0, 0.02, 0.42), 0.17), -stick(near, vec3(0, 0.02, 0.3), vec3(0, 0.02, 0.8), 0.1)), BRONZE);
  // 벽 윗면의 띠
  float cap = abs(edge + 0.12) - 0.2;
  add(r, max(max(cap, abs(s.y - EAVE) - 0.09), min(cut, s.z)) * 0.8, TRIM);
  add(r, max(max(cap, abs(s.y - FLOOR - 0.45) - 0.07), max(-cut, -s.z)) * 0.8, TRIM);
  add(r, max(max(abs(edge) - 0.07, abs(s.y - 3.6) - 0.07), cut) * 0.8, GOLD);
  // 안쪽 기둥과 앞칸으로 가는 문
  for (int i = 0; i < 2; i++) add(r, box(s - vec3(i == 0 ? FORE + 0.1 : AFT - 0.1, 2.8, -4.35), vec3(0.14, 1.25, 0.14), 0.03), RED);
  vec3 door = s - vec3(FORE, FLOOR + 0.8, 0.4);
  add(r, box(door, vec3(0.08, 0.82, 0.66), 0.03), RED);
  add(r, box(door - vec3(0.03, -0.03, 0), vec3(0.08, 0.74, 0.55), 0.02), DARKWOOD);
  add(r, ring((door - vec3(0.13, 0, 0.3)).yxz, 0.09, 0.025), GOLD);
  // 노를 거는 못
  float ox = clamp(floor((s.x + 5.0) / 2.0 + 0.5), 0.0, 4.0) * 2.0 - 5.0;
  add(r, stick(vec3(abs(s.x - ox) - 0.16, s.y, s.z), vec3(0, FLOOR + 0.4, broad(ox) - 0.12), vec3(0, FLOOR + 0.72, broad(ox) - 0.12), 0.05), GOLD);
  roof(r, s);
  if (s.x > 6.8) { banner(r, s - vec3(7.7, EAVE + 1.75, 0.3), 1.9); banner(r, s - vec3(8.5, EAVE + 1.35, -1.6), 1.7); }
  if (s.x > 7.5) add(r, smin(cone(s, vec3(8.8, 3.2, 0), vec3(9.7, 3.9, 0), 0.4, 0.22), cone(s, vec3(9.7, 3.9, 0), vec3(10.1, 4.9, 0), 0.22, 0.03), 0.2), SCALE);
  if (within(s) || max(-cut, max(wallIn, max(FLOOR - s.y, s.y - EAVE - 0.6))) < 0.6) inside(r, s);
  else if (cut > 0.0) add(r, max(max(-cut, wallIn), max(FLOOR - s.y, s.y - EAVE)) + 0.3, 0.0);
  dragon(r, s);
}

/** 넓은 바다를 채우는 소나무 섬, 바위, 헤엄치는 거북 */
void around(inout vec2 r, vec3 p) {
  vec3 q = p - ISLET;
  float bound = length(q - vec3(0, 1.0, 0)) - 2.6;
  if (bound > 0.5) add(r, bound, 0.0);
  else {
    add(r, egg(q + vec3(0, 0.25, 0), vec3(1.75, 0.6, 1.05)) * 0.8, SAND);
    float stone = smin(egg(q - vec3(0.35, 0.25, -0.1), vec3(0.85, 0.72, 0.6)), egg(q - vec3(1.05, 0.12, 0.25), vec3(0.45, 0.4, 0.4)), 0.2);
    add(r, (stone - 0.07 * noise(q.xz * 4.0 + q.y * 3.0)) * 0.7, ROCK);
    vec3 a = vec3(0.1, 0.7, -0.1), b = vec3(-0.35, 1.35, 0.0), c = vec3(-0.05, 2.1, 0.05);
    add(r, min(cone(q, a, b, 0.17, 0.12), cone(q, b, c, 0.12, 0.07)), TRUNK);
    add(r, cone(q, b, vec3(-0.95, 1.6, 0.15), 0.08, 0.05), TRUNK);
    float leaf = min(egg(q - c - vec3(0, 0.12, 0), vec3(0.72, 0.27, 0.52)), min(egg(q - vec3(-1.02, 1.72, 0.15), vec3(0.55, 0.22, 0.42)), egg(q - vec3(0.5, 1.72, 0.1), vec3(0.46, 0.19, 0.36))));
    add(r, (leaf - 0.05 * noise(q.xz * 9.0 + q.y * 5.0)) * 0.7, PINE);
  }
  q = p - REEF;
  bound = length(q) - 2.2;
  if (bound > 0.5) add(r, bound, 0.0);
  else {
    float d = smin(egg(q, vec3(0.95, 0.85, 0.7)), egg(q - vec3(0.95, -0.1, 0.35), vec3(0.6, 0.5, 0.5)), 0.2);
    d = min(d, egg(q - vec3(-1.05, -0.1, 0.5), vec3(0.42, 0.34, 0.36)));
    add(r, (d - 0.07 * noise(p.xz * 4.0 + p.y * 3.0)) * 0.7, ROCK);
  }
  q = p - SWIMMER; q.xz = rot(0.45) * q.xz;
  bound = length(q) - 1.5;
  if (bound > 0.5) { add(r, bound, 0.0); return; }
  add(r, egg(q - vec3(0, 0.02, 0), vec3(0.72, 0.34, 0.56)), SHELLY);
  add(r, egg(q - vec3(-0.9, 0.12, 0), vec3(0.27, 0.2, 0.2)), SEASKIN);
  add(r, ball(vec3(q.x + 1.02, q.y - 0.19, abs(q.z) - 0.14), 0.045), BLACK);
  vec3 f = vec3(q.xy, abs(q.z)) - vec3(-0.42, 0.02, 0.72); f.xz = rot(-0.5) * f.xz; add(r, egg(f, vec3(0.2, 0.06, 0.42)), SEASKIN);
  f = vec3(q.xy, abs(q.z)) - vec3(0.58, 0.0, 0.5); f.xz = rot(0.6) * f.xz; add(r, egg(f, vec3(0.13, 0.05, 0.25)), SEASKIN);
}

vec2 map(vec3 p) {
  vec2 r = vec2(1e5, 0.0);
  if (uPart == 1) return vec2((p.y - waves(p.xz)) * 0.8, WATER);
  if (p.y < 1.4) add(r, (p.y - waves(p.xz)) * 0.8, WATER);
  else add(r, p.y - 0.7, 0.0);
  around(r, p);
  boat(r, toBoat(p));
  return r;
}

/** 삼태극. 안쪽이면 색, 바깥이면 a가 0 */
vec4 taegeuk(vec2 p) {
  float len = length(p), a = atan(p.y, p.x) + 2.6 * (1.0 - len), at = mod(a / 6.2832, 1.0) * 3.0;
  vec3 c = at < 1.0 ? vec3(0.62, 0.05, 0.04) : at < 2.0 ? vec3(0.04, 0.12, 0.45) : vec3(0.88, 0.58, 0.08);
  return vec4(c, smoothstep(1.02, 0.98, len));
}
/** 지붕의 육각 무늬. 테두리까지의 거리 */
float hexagon(vec2 p) {
  p = abs(mod(p, vec2(1.0, 1.732)) - vec2(0.5, 0.866)); vec2 q = abs(p - vec2(0.5, 0.866));
  float a = max(p.x, p.x * 0.5 + p.y * 0.866), b = max(q.x, q.x * 0.5 + q.y * 0.866);
  return 0.5 - min(a, b);
}

Look look(vec3 p, float m, vec3 n) {
  Look s = Look(vec3(0.5), 0.75, 0.0, 0.0);
  if (m == WATER) {
    if (uPart == 1) return ocean(p, 99.0, 0.0, 0.0, true);
    float d = lower(toBoat(vec3(p.x, 0.0, p.z))), isle_ = length((p.xz - ISLET.xz) / vec2(1.7, 1.05)), reef = length(p.xz - REEF.xz), swim = length(p.xz - SWIMMER.xz);
    float foam = smoothstep(0.45, 0.0, length((p.xz - REEF.xz - vec2(0, 0.25)) / vec2(1.7, 0.95)) - 0.62 - 0.4 * noise(p.xz * 2.6)) * 0.85;
    foam = max(foam, 0.5 * smoothstep(0.42, 0.7, noise(p.xz * 2.6 + 3.0)) * smoothstep(0.3, 0.0, abs(swim - 1.15)));
    return ocean(p, d, smoothstep(1.45, 1.0, isle_), foam, d > 1.3 && isle_ > 1.6 && reef > 2.6 && swim > 2.0);
  }
  vec3 q = toBoat(p);
  bool indoors = within(q);
  if (m == HULL) { s.color = planks(vec3(0.36, 0.185, 0.09), q.x, q.y, 0.32, 3.4); if (q.y < 0.35) s.color = mix(s.color, vec3(0.10, 0.06, 0.045), 0.55); }
  else if (m == DECK) { s.color = planks(vec3(0.58, 0.37, 0.19), q.x, q.z, 0.42, 3.1); s.rough = 0.6; }
  else if (m == WALL) {
    bool front = abs(n.z) > 0.5 || indoors;
    s.color = planks(vec3(0.50, 0.29, 0.14), q.y, abs(n.x) > 0.7 ? q.z : q.x, 0.36, 9.0);
    // 바깥 벽 아래쪽의 붉고 푸른 단청
    if (!indoors && q.z > 0.0 && n.z > 0.5 && q.y < FLOOR + 0.45) {
      float cell = fract(q.x / 0.9), mark = abs(cell - 0.5) * 0.9 + abs(q.y - FLOOR - 0.18) * 1.15;
      s.color = mark < 0.13 ? vec3(0.90, 0.62, 0.16) : mark < 0.24 ? vec3(0.60, 0.07, 0.04) : vec3(0.05, 0.27, 0.22);
    }
  }
  else if (m == SHELL) {
    bool loose = indoors;
    vec2 u = loose ? vec2(9.0) : vec2(atan((q.y - EAVE) / crown(q.x), q.z / broad(q.x)) * 4.4, q.x) / 0.92;
    float line = loose ? 1.0 : hexagon(u);
    s.color = mix(vec3(0.62, 0.40, 0.12), mix(vec3(0.055, 0.115, 0.105), vec3(0.085, 0.17, 0.15), smoothstep(0.05, 0.4, line)), smoothstep(0.035, 0.055, line)) * mix(0.85, 1.1, fbm(q.xz * 3.0));
    if (!loose && abs(n.x) > 0.8 && q.x > FORE - 0.05 && q.x < AFT + 0.05) s.color = planks(vec3(0.44, 0.25, 0.12), q.y, q.z, 0.4, 9.0);
    s.rough = 0.4; s.metal = 0.12;
  }
  else if (m == SPIKE) { s.color = vec3(0.62, 0.64, 0.66); s.rough = 0.3; s.metal = 0.3; }
  else if (m == TRIM) s.color = wood(vec3(0.25, 0.10, 0.045), q.x + q.y * 0.5, q.z);
  else if (m == DARKWOOD) s.color = wood(vec3(0.24, 0.115, 0.055), q.x, q.y + q.z);
  else if (m == KEG) s.color = planks(vec3(0.44, 0.235, 0.105), q.y, q.x + q.z * 0.7, 0.16, 9.0);
  else if (m == IRON) { s.color = vec3(0.055, 0.06, 0.07); s.rough = 0.35; }
  else if (m == BRONZE) { s.color = vec3(0.30, 0.22, 0.10); s.rough = 0.35; s.metal = 0.3; }
  else if (m == GOLD) { s.color = vec3(0.92, 0.58, 0.16); s.rough = 0.42; s.metal = 0.45; }
  else if (m == RED || m == DRUM) s.color = vec3(0.55, 0.06, 0.04) * mix(0.88, 1.08, noise(q.xy * 7.0));
  else if (m == LANTERN) { s.color = q.y > 3.25 ? vec3(0.95, 0.13, 0.08) : vec3(0.10, 0.25, 0.80); s.color = mix(s.color, vec3(1.0, 0.72, 0.36), 0.2); s.glow = 0.55; }
  else if (m == BLACK) { s.color = vec3(0.025); s.rough = 0.3; }
  else if (m == SCALE) {
    vec2 u = vec2(q.x + q.y * 0.5, q.y - q.x * 0.4 + q.z * 0.5) * 5.0; u.x += 0.5 * mod(floor(u.y), 2.0);
    float arc = length(vec2(fract(u.x) - 0.5, fract(u.y) - 0.95));
    s.color = mix(vec3(0.03, 0.26, 0.17), vec3(0.10, 0.46, 0.27), smoothstep(0.85, 0.35, arc)); s.rough = 0.45;
  }
  else if (m == IVORY) s.color = vec3(0.94, 0.92, 0.86);
  else if (m == MANE) s.color = vec3(0.85, 0.20, 0.05);
  else if (m == PAPER) {
    vec2 u = q.xz - vec2(2.7, 0.15);
    s.color = vec3(0.90, 0.80, 0.58) * mix(0.9, 1.04, fbm(u * 9.0));
    float coast = u.y + 0.28 - 0.14 * sin(u.x * 5.0) - 0.08 * sin(u.x * 13.0);
    if (abs(u.x) < 0.8 && coast < 0.0) s.color = mix(vec3(0.42, 0.55, 0.28), vec3(0.25, 0.20, 0.10), smoothstep(-0.03, -0.01, coast));
    // 학이 날개를 편 모양으로 놓은 배들과 맞은편의 배
    float k = floor(u.x / 0.13 + 0.5); if (abs(k) < 4.0 && length(vec2(u.x - k * 0.13, u.y - 0.26 + abs(k) * 0.065)) < 0.034) s.color = vec3(0.05, 0.12, 0.40);
    vec2 foe = vec2(abs(u.x) - 0.07, u.y - 0.03); if (min(abs(foe.x - foe.y), abs(foe.x + foe.y)) < 0.014 && length(foe) < 0.05) s.color = vec3(0.65, 0.05, 0.03);
  }
  else if (m == STONE) s.color = vec3(0.50, 0.40, 0.30) * mix(0.75, 1.15, fbm(q.xy * 6.0 + q.z * 5.0));
  else if (m == FIRE) { s.color = vec3(1.0, 0.42, 0.08); s.glow = 1.6; }
  else if (m == RICE) s.color = wood(vec3(0.72, 0.54, 0.28), q.x * 3.0, q.y + q.z);
  else if (m == STRAW) s.color = vec3(0.45, 0.30, 0.12);
  else if (m == JAR) { s.color = vec3(0.20, 0.085, 0.04) * mix(0.85, 1.1, noise(q.xy * 6.0)); s.rough = 0.22; }
  else if (m == SKINHEAD) { vec3 d = q - vec3(5.55, FLOOR + 0.98, -0.75); d.xz = rot(-0.5) * d.xz; s.color = vec3(0.90, 0.82, 0.66); vec4 t = taegeuk(d.xy / 0.42); s.color = mix(s.color, t.rgb, t.a); }
  else if (m == MAT) { vec2 u = q.xz * 9.0; s.color = vec3(0.74, 0.57, 0.28) * (mod(floor(u.x) + floor(u.y), 2.0) < 1.0 ? 0.82 : 1.0); vec2 e = abs(q.xz - vec2(6.0, 2.65)) - vec2(0.8, 0.62); if (max(e.x, e.y) > 0.0) s.color = vec3(0.45, 0.07, 0.05); }
  else if (m == FLAG) {
    vec3 f = q.x < 8.2 && q.z > -0.9 ? q - vec3(7.75, EAVE + 1.75 + 1.35, 0.3) : q - vec3(8.55, EAVE + 1.35 + 1.15, -1.6);
    float rim = 0.5 * (1.0 - f.x / 1.35) - abs(f.y);
    s.color = rim < 0.1 ? vec3(0.92, 0.62, 0.12) : vec3(0.66, 0.05, 0.035);
    vec4 t = taegeuk((f.xy - vec2(0.38, 0.0)) / 0.2); s.color = mix(s.color, t.rgb * 1.1, t.a);
  }
  else if (m == SAND) s.color = vec3(0.80, 0.68, 0.48) * mix(0.9, 1.08, noise(p.xz * 16.0));
  else if (m == ROCK) s.color = vec3(0.36, 0.36, 0.37) * mix(0.75, 1.2, fbm(p.xz * 5.0 + p.y * 3.0));
  else if (m == PINE) s.color = vec3(0.07, 0.27, 0.12) * mix(0.7, 1.3, noise(p.xz * 12.0));
  else if (m == TRUNK) s.color = vec3(0.36, 0.17, 0.09) * mix(0.7, 1.15, noise(vec2(p.y * 12.0, p.x * 5.0)));
  else if (m == SHELLY) { float l = hexagon((p.xz - SWIMMER.xz) / 0.42); s.color = mix(vec3(0.55, 0.42, 0.14), vec3(0.16, 0.30, 0.12), smoothstep(0.03, 0.08, l)); s.rough = 0.35; }
  else if (m == SEASKIN) { s.color = vec3(0.28, 0.48, 0.22) * mix(0.8, 1.2, noise(p.xz * 14.0)); s.rough = 0.4; }

  if (n.y > 0.75 && !indoors && m == SAND) { vec4 l = litter(p.xz + 40.0); s.color = mix(s.color, l.rgb, l.a); }
  // 눈은 지붕과 바깥에만 쌓인다
  if (uSeason == 3 && !indoors && (m == SHELL || m == TRIM || m == WALL || m == SAND || m == ROCK || m == PINE)) {
    float cover = smoothstep(0.55, 0.85, n.y) * smoothstep(0.30, 0.55, fbm(p.xz * 1.1 + 4.0) + (m == PINE ? 0.05 : m == SHELL ? -0.02 : 0.2));
    s.color = mix(s.color, vec3(0.86, 0.90, 0.95), cover); s.rough = mix(s.rough, 0.9, cover); s.metal *= 1.0 - cover;
  }
  return s;
}
