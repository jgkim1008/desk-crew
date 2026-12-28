// 거북선에 탄 사람들. uWho는 사람, uPart는 조각이다. 조각마다 따로 그려 움직일 때 이어 붙인다.
// 0 탐망꾼, 1 장군, 2 배 목수, 3 화포장, 4 군관, 5 짐꾼, 6 쉬는 병사 / 배경 인물: 7 격군, 8 나이 든 격군, 9 고수, 10 취사병, 11 순찰병, 12 포수
const int BODY_ = 0, HEAD_ = 1, LID_ = 2, LEGL = 3, LEGR = 4, PROP = 5, ARM_ = 6;
const float SKIN = 1.0, SHIRT = 2.0, VEST = 3.0, PANTS = 4.0, SHOE = 5.0, HAT = 6.0, HAIR = 7.0, INK = 8.0, SHINE = 9.0, MOUTH = 10.0, GOLDEN = 11.0,
  SASH = 12.0, WOODY = 13.0, STEEL = 14.0, BAND = 15.0, TASSEL = 16.0, SLEEVE = 17.0, TEETH = 18.0, CLOTH = 19.0, PAGE = 20.0, COVER = 21.0, KEGGY = 22.0, WOOL = 23.0, EMBER = 24.0;

const float YAW = -0.42;
vec3 facing(vec3 p) { p.xz = rot(YAW) * p.xz; return p; }
vec3 onFace(float x, float y) { return vec3(x, y, 0.64 * sqrt(max(0.0, 1.0 - x * x / 0.5476 - y * y / 0.4225))); }

bool felt() { return uWho == 0 || uWho == 3 || uWho == 6 || uWho == 9 || uWho == 11 || uWho == 12; } // 벙거지를 쓴 병사
bool topknot() { return uWho == 2 || uWho == 5 || uWho == 7 || uWho == 8; }             // 상투에 이마 띠
bool armored() { return uWho == 1 || uWho == 3 || uWho == 11; }

void hat(inout vec2 r, vec3 h) {
  if (uWho == 1) {
    // 장군의 투구: 금빛 띠와 이마 가리개, 꼭대기의 붉은 술, 목을 가리는 드림
    add(r, max(egg(h - vec3(0, 0.1, -0.02), vec3(0.79, 0.86, 0.73)), 0.24 - h.y), HAT);
    add(r, max(egg(h - vec3(0, 0.1, -0.02), vec3(0.83, 0.88, 0.77)), abs(h.y - 0.29) - 0.075), GOLDEN);
    add(r, max(max(egg(h - vec3(0, 0.1, -0.02), vec3(0.815, 0.885, 0.755)), min(abs(h.x), abs(h.z)) - 0.05), 0.3 - h.y), GOLDEN);
    vec3 b = h - vec3(0, 0.24, 0.66); add(r, box(b, vec3(0.36, 0.045, 0.16), 0.03), HAT);
    add(r, egg(h - vec3(0, 0.55, 0.62), vec3(0.13, 0.13, 0.06)), GOLDEN);
    add(r, cone(h, vec3(0, 0.84, -0.02), vec3(0, 0.98, -0.02), 0.09, 0.06), GOLDEN);
    add(r, smin(egg(h - vec3(0, 1.0, -0.02), vec3(0.18, 0.1, 0.18)), cone(h, vec3(0, 1.0, -0.02), vec3(-0.4, 0.76, 0.16), 0.1, 0.05), 0.12), TASSEL);
    float flap = max(max(egg(h - vec3(0, -0.05, -0.06), vec3(0.9, 0.95, 0.78)), -egg(h - vec3(0, -0.05, -0.06), vec3(0.84, 1.0, 0.72))), max(max(h.y - 0.26, -0.5 - h.y), h.z - 0.12));
    add(r, flap * 0.8, HAT);
  } else if (felt()) {
    // 벙거지: 둥근 꼭대기와 넓은 챙, 붉은 술
    vec3 q = h - vec3(0, 0.36, -0.03); q.yz = rot(-0.08) * q.yz;
    float R = length(q.xz);
    add(r, max(abs(q.y + 0.05 * smoothstep(0.5, 1.0, R)) - 0.04, R - 0.98) * 0.85, HAT);
    add(r, max(egg(q, vec3(0.62, 0.55, 0.6)), -q.y), HAT);
    add(r, drum(q - vec3(0, 0.07, 0), 0.055, 0.625, 0.02), BAND);
    add(r, ball(q - vec3(0, 0.57, 0), 0.07), GOLDEN);
    add(r, smin(egg(q - vec3(-0.08, 0.6, 0.05), vec3(0.19, 0.09, 0.17)), cone(q, vec3(-0.1, 0.6, 0.05), vec3(-0.52, 0.36, 0.2), 0.1, 0.06), 0.1), TASSEL);
  } else if (uWho == 4) {
    // 갓: 얇고 넓은 챙과 높은 모자, 구슬 갓끈
    vec3 q = h - vec3(0, 0.42, -0.03);
    add(r, max(abs(q.y + 0.06 * dot(q.xz, q.xz)) - 0.025, length(q.xz) - 1.08) * 0.8, HAT);
    add(r, cone(q, vec3(0, 0.02, 0), vec3(0, 0.26, 0), 0.5, 0.4), HAT);
    add(r, drum(q - vec3(0, 0.1, 0), 0.04, 0.545, 0.02), BAND);
    for (int i = -1; i <= 1; i += 2) for (int k = 0; k < 6; k++) { float a = float(k) / 5.0; add(r, ball(h - vec3(float(i) * (0.74 - 0.46 * a * a), 0.24 - 0.86 * a, 0.2 + 0.42 * a), 0.04), GOLDEN); }
    for (int i = -1; i <= 1; i += 2) for (int k = 0; k < 5; k++) { float a = float(k) / 5.0, c = a + 0.2; add(r, stick(h, vec3(float(i) * (0.74 - 0.46 * a * a), 0.24 - 0.86 * a, 0.2 + 0.42 * a), vec3(float(i) * (0.74 - 0.46 * c * c), 0.24 - 0.86 * c, 0.2 + 0.42 * c), 0.014), HAT); }
  } else if (uWho == 10) {
    // 취사병의 흰 두건
    float edge = h.y - 0.2 + 0.2 * smoothstep(0.35, -0.5, h.z);
    add(r, max(egg(h - vec3(0, 0.04, -0.01), vec3(0.79, 0.74, 0.70)), -edge), CLOTH);
    add(r, max(egg(h - vec3(0, 0.02, -0.01), vec3(0.82, 0.76, 0.725)), abs(edge - 0.06) - 0.06), CLOTH);
    add(r, smin(ball(h - vec3(-0.1, 0.76, 0.0), 0.16), ball(h - vec3(0.12, 0.74, 0.02), 0.14), 0.05), CLOTH);
  } else {
    // 상투와 이마 띠
    add(r, max(egg(h, vec3(0.775, 0.7, 0.69)), -(h.y - 0.14 - 0.24 * smoothstep(-0.2, 0.5, h.z))), HAIR);
    add(r, max(egg(h, vec3(0.80, 0.71, 0.705)), abs(h.y - 0.33 + 0.04 * h.z) - 0.09), BAND);
    add(r, smin(egg(h - vec3(0.02, 0.8, -0.1), vec3(0.14, 0.19, 0.14)), drum(h - vec3(0.02, 0.66, -0.1), 0.05, 0.13, 0.03), 0.04), HAIR);
    add(r, drum(h - vec3(0.02, 0.71, -0.1), 0.03, 0.125, 0.015), BAND);
    vec3 k = h - vec3(-0.78, 0.3, -0.05); add(r, ball(k, 0.085), BAND);
    vec3 a = k - vec3(-0.12, 0.05, 0.0); a.xy = rot(0.5) * a.xy; add(r, egg(a, vec3(0.17, 0.055, 0.07)), BAND);
    a = k - vec3(-0.08, -0.14, 0.0); a.xy = rot(-1.05) * a.xy; add(r, egg(a, vec3(0.18, 0.05, 0.07)), BAND);
  }
}

void head(inout vec2 r, vec3 p, bool shut) {
  vec3 h = facing(p - vec3(0, 1.82, 0));
  float skull = egg(h, vec3(0.74, 0.65, 0.64));
  skull = smin(skull, egg(vec3(abs(h.x), h.yz) - vec3(0.32, -0.24, 0.2), vec3(0.34, 0.3, 0.34)), 0.18);
  add(r, skull, SKIN);
  add(r, egg(vec3(abs(h.x), h.yz) - vec3(0.74, -0.08, 0.0), vec3(0.11, 0.16, 0.12)), SKIN);
  add(r, egg(h - onFace(0.0, -0.1) - vec3(0, 0, 0.03), vec3(0.08, 0.065, 0.075)), SKIN);
  if (!topknot()) add(r, max(egg(h, vec3(0.765, 0.69, 0.675)), max(-(h.y - 0.1), h.z - 0.22)), HAIR);
  for (int i = 0; i < 2; i++) {
    float side = i == 0 ? -1.0 : 1.0;
    vec3 e = h - onFace(side * 0.25, 0.03) - vec3(0, 0, 0.005);
    if (shut || uWho == 6) {
      vec3 c = e; c.y += 0.02 + 2.2 * c.x * c.x * (uWho == 6 ? -1.0 : 1.0);
      add(r, max(length(vec2(c.y, c.z)) - 0.022, abs(c.x) - 0.1) * 0.8, INK);
    } else {
      add(r, egg(e, vec3(0.078, 0.108, 0.05)), INK);
      add(r, ball(e - vec3(-0.025, 0.045, 0.042), 0.026), SHINE);
      add(r, ball(e - vec3(0.025, -0.04, 0.04), 0.013), SHINE);
    }
    vec3 b = h - onFace(side * 0.26, 0.19) - vec3(0, 0, 0.012); b.xy = rot(side * (uWho == 1 ? -0.3 : 0.12)) * b.xy; b.y += 1.4 * b.x * b.x;
    add(r, egg(b, vec3(0.12, uWho == 1 ? 0.042 : 0.032, 0.03)) * 0.8, HAIR);
  }
  // 수염: 장군과 나이 든 격군은 길게, 군관과 화포장은 짧게
  bool beard = uWho == 1 || uWho == 8 || uWho == 6;
  if (beard) {
    float drop = uWho == 1 ? 0.36 : uWho == 8 ? 0.3 : 0.16;
    float hair = smin(egg(h - vec3(0, -0.5, 0.4), vec3(0.3, 0.16, 0.22)), cone(h, vec3(0, -0.52, 0.48), vec3(0, -0.58 - drop, 0.5), 0.17, 0.05), 0.16);
    hair += 0.01 * sin(h.x * 34.0 + 2.0 * sin(h.y * 9.0));
    add(r, hair * 0.8, HAIR);
  }
  if (beard || uWho == 4 || uWho == 3) {
    vec3 t = vec3(abs(h.x), h.yz) - onFace(0.12, -0.21) - vec3(0, 0, 0.03); t.xy = rot(uWho == 4 ? 0.12 : 0.36) * t.xy;
    add(r, egg(t, vec3(uWho == 1 ? 0.18 : 0.15, 0.045, 0.05)), HAIR);
  }
  if (uWho == 4) add(r, cone(h, vec3(0, -0.5, 0.56), vec3(0, -0.72, 0.56), 0.075, 0.03), HAIR);
  vec3 m = h - onFace(0.0, -0.33) - vec3(0, 0, 0.0);
  if (uWho == 6) add(r, egg(m, vec3(0.055, 0.05, 0.05)), MOUTH);
  else if (uWho == 1 || uWho == 4) { vec3 c = m; c.y -= 1.2 * c.x * c.x; add(r, max(length(c.yz) - 0.022, abs(c.x) - 0.09) * 0.8, MOUTH); }
  else {
    add(r, max(egg(m, vec3(0.14, 0.1, 0.045)), m.y - 0.03), MOUTH);
    add(r, max(box(m - vec3(0, 0.0, 0.028), vec3(0.07, 0.03, 0.02), 0.01), m.y - 0.029), TEETH);
  }
  hat(r, h);
}

void torso(inout vec2 r, vec3 p) {
  vec3 b = facing(p);
  float shape = smin(egg(b - vec3(0, 0.72, 0), vec3(0.47, 0.42, 0.40)), cone(b, vec3(0, 0.75, 0), vec3(0, 1.22, 0), 0.38, 0.24), 0.15);
  add(r, max(shape, 0.36 - b.y), SHIRT);
  // 저고리 깃
  vec3 c = b; float collar = max(shape - 0.025, max(abs(c.x * 0.86 + (c.y - 1.0) * 0.5 * sign(c.z)) - 0.05, 0.62 - c.y));
  add(r, max(collar, -c.z), PAGE);
  if (armored() || uWho == 0 || uWho == 4 || uWho == 6 || uWho == 9 || uWho == 12) {
    // 갑옷이나 전복. 아래로 퍼지는 자락이 있고 앞이 트였다
    float open = armored() ? 0.02 : 0.07 + 0.12 * smoothstep(1.2, 0.5, b.y), low = uWho == 4 ? 0.2 : 0.27;
    float cloth = max(max(shape - 0.04, 0.46 - b.y), -max(abs(b.x) - open, -b.z));
    cloth = min(cloth, max(max(abs(cone(b, vec3(0, 0.75, 0), vec3(0, low, 0), 0.42, 0.58)) - 0.03, abs(b.y - 0.36 - low * 0.5) - 0.27 + low * 0.5), -max(abs(b.x) - open - 0.03, -b.z)));
    add(r, cloth, VEST);
  } else if (uWho == 10) add(r, max(max(shape - 0.045, abs(b.x) - 0.33), max(-b.z, b.y - 0.98)), CLOTH);
  else if (uWho == 5 || uWho == 2) {
    float open = 0.1 + 0.2 * smoothstep(1.2, 0.5, b.y);
    add(r, max(max(shape - 0.035, 0.48 - b.y), -max(abs(b.x) - open, -b.z)), VEST);
  }
  add(r, max(shape - 0.055, abs(b.y - 0.6) - 0.065), SASH);
  if (uWho == 1) {
    add(r, max(box(b - vec3(0, 0.6, 0.46), vec3(0.12, 0.09, 0.05), 0.03), -0.0), GOLDEN);
    for (int i = -1; i <= 1; i += 2) { add(r, egg(b - vec3(float(i) * 0.38, 1.1, 0), vec3(0.19, 0.1, 0.18)), GOLDEN); add(r, egg(b - vec3(float(i) * 0.38, 1.05, 0), vec3(0.2, 0.09, 0.19)), VEST); }
  } else { // 옆으로 늘어뜨린 띠 매듭
    add(r, ball(b - vec3(0.2, 0.6, 0.41), 0.065), SASH);
    add(r, cone(b, vec3(0.2, 0.58, 0.43), vec3(0.23, 0.36, 0.5), 0.045, 0.06), SASH);
  }
  if (uWho == 6) { // 앉아서 배 위에 손을 모은다
    for (int i = -1; i <= 1; i += 2) { float s = float(i); add(r, smin(stick(b, vec3(s * 0.33, 1.05, 0.05), vec3(s * 0.46, 0.75, 0.22), 0.115), stick(b, vec3(s * 0.46, 0.75, 0.22), vec3(s * 0.16, 0.7, 0.44), 0.105), 0.05), SLEEVE); add(r, ball(b - vec3(s * 0.09, 0.7, 0.5), 0.105), SKIN); }
    for (int i = -1; i <= 1; i += 2) { float s = float(i); add(r, stick(b, vec3(s * 0.2, 0.32, 0.1), vec3(s * 0.3, 0.2, 0.62), 0.165), PANTS); add(r, egg(b - vec3(s * 0.33, 0.22, 0.78), vec3(0.14, 0.19, 0.13)), SHOE); }
  } else if (uWho != 3 && uWho != 5 && uWho != 7 && uWho != 8 && uWho != 4 && uWho != 9) { // 허리에 얹은 팔
    add(r, smin(stick(b, vec3(-0.33, 1.06, 0.02), vec3(-0.58, 0.84, 0.06), 0.11), stick(b, vec3(-0.58, 0.84, 0.06), vec3(-0.45, 0.66, 0.2), 0.1), 0.05), SLEEVE);
    add(r, ball(b - vec3(-0.42, 0.63, 0.25), 0.105), SKIN);
  }
}

void leg(inout vec2 r, vec3 p, float side) {
  vec3 b = facing(p) - vec3(side * 0.2, 0, 0);
  add(r, cone(b, vec3(0, 0.46, 0), vec3(0, 0.27, 0), 0.205, 0.18), PANTS);
  add(r, cone(b, vec3(0, 0.24, 0), vec3(0, 0.1, 0), 0.135, 0.12), PAGE); // 행전
  add(r, ring(b - vec3(0, 0.24, 0), 0.125, 0.03), SASH);
  add(r, max(egg(b - vec3(0, 0.07, 0.08), vec3(0.155, 0.11, 0.24)), -b.y), SHOE);
}

void tool(inout vec2 r, vec3 p) {
  vec3 q = p - vec3(0, 1.5, 0); // 손잡이가 가운데에 온다
  if (uWho == 0) { // 신호 깃발
    add(r, stick(q, vec3(0, -0.4, 0), vec3(0, 1.05, 0), 0.036), WOODY);
    add(r, cone(q, vec3(0, 1.05, 0), vec3(0, 1.22, 0), 0.055, 0.01), GOLDEN);
    vec3 f = q - vec3(0.02, 0.72, 0); f.z += 0.05 * sin(f.x * 6.0);
    add(r, max(max(abs(f.z) - 0.02, -f.x), max(abs(f.y) - 0.3 * (1.0 - f.x / 0.85), f.x - 0.85)) * 0.7, TASSEL);
    add(r, max(max(max(abs(f.z) - 0.026, -f.x), max(abs(f.y) - 0.3 * (1.0 - f.x / 0.85), f.x - 0.85)), 0.22 * (1.0 - f.x / 0.85) - abs(f.y)) * 0.7, GOLDEN);
  } else if (uWho == 1) { // 지휘봉
    add(r, stick(q, vec3(0, -0.24, 0), vec3(0, 0.72, 0), 0.045), WOODY);
    for (int i = 0; i < 3; i++) add(r, drum(q - vec3(0, i == 0 ? -0.2 : 0.3 + float(i) * 0.2, 0), 0.05, 0.065, 0.02), GOLDEN);
    add(r, smin(ball(q - vec3(0, -0.28, 0), 0.05), cone(q, vec3(0, -0.3, 0), vec3(-0.1, -0.58, 0), 0.04, 0.075), 0.05), TASSEL);
  } else if (uWho == 2) { // 망치
    add(r, cone(q, vec3(0, -0.24, 0), vec3(0, 0.66, 0), 0.052, 0.042), WOODY);
    vec3 h = q - vec3(0, 0.66, 0);
    add(r, drum(h.yxz, 0.27, 0.145, 0.03), KEGGY);
    add(r, drum(vec3(h.y, abs(h.x) - 0.2, h.z), 0.035, 0.155, 0.015), STEEL);
  } else if (uWho == 3) { // 포를 닦는 꽂을대
    add(r, stick(q, vec3(0, 0.62, 0), vec3(0, -1.0, 0), 0.036), WOODY);
    add(r, drum(q - vec3(0, -0.98, 0), 0.05, 0.07, 0.02), GOLDEN);
    add(r, (egg(q - vec3(0, -1.17, 0), vec3(0.16, 0.22, 0.16)) + 0.015 * sin(q.y * 40.0) * sin(atan(q.x, q.z) * 8.0)) * 0.7, WOOL);
  } else if (uWho == 4) { // 펼친 장부
    vec3 b = q; b.yz = rot(-0.75) * b.yz; float fold = 0.1 * abs(b.x);
    add(r, box(b - vec3(0, 0, fold), vec3(0.4, 0.27, 0.02), 0.01) * 0.9, COVER);
    add(r, box(b - vec3(0, 0, fold + 0.035), vec3(0.37, 0.24, 0.02), 0.01) * 0.9, PAGE);
  } else if (uWho == 5) { // 화약통
    vec3 b = q - vec3(0, 0.02, 0); b.xy = rot(0.06) * b.xy;
    float d = max(length(b.xz) - 0.36 * (1.0 - 0.3 * b.y * b.y / 0.09 * 0.3), abs(b.y) - 0.34) * 0.85 - 0.02;
    add(r, d, KEGGY);
    add(r, max(abs(length(b.xz) - 0.35) - 0.03, abs(abs(b.y) - 0.19) - 0.045), STEEL);
    vec3 l = b - vec3(0, 0.0, 0.37); add(r, box(l, vec3(0.14, 0.14, 0.025), 0.02), TASSEL);
  } else if (uWho == 9) { // 북채
    add(r, stick(q, vec3(0, -0.2, 0), vec3(0, 0.42, 0), 0.038), WOODY);
    add(r, egg(q - vec3(0, 0.5, 0), vec3(0.12, 0.13, 0.12)), WOOL);
  } else if (uWho == 10) { // 나무 주걱
    add(r, stick(q, vec3(0, 0.42, 0), vec3(0, -0.5, 0), 0.036), WOODY);
    add(r, egg(q - vec3(0, -0.62, 0), vec3(0.13, 0.19, 0.045)), WOODY);
  } else if (uWho == 11) { // 창
    add(r, stick(q, vec3(0, -1.3, 0), vec3(0, 0.98, 0), 0.034), WOODY);
    add(r, max(egg(q - vec3(0, 1.17, 0), vec3(0.085, 0.24, 0.03)), -0.2 - q.y + 1.17), STEEL);
    add(r, smin(ball(q - vec3(0, 0.95, 0), 0.075), cone(q, vec3(0, 0.94, 0), vec3(-0.06, 0.72, 0), 0.07, 0.1), 0.05), TASSEL);
  } else if (uWho == 12) { // 심지에 불을 붙인 막대
    add(r, stick(q, vec3(0, -0.24, 0), vec3(0, 0.62, 0), 0.036), WOODY);
    add(r, drum(q - vec3(0, 0.58, 0), 0.07, 0.06, 0.02), STEEL);
    add(r, egg(q - vec3(0, 0.72, 0), vec3(0.07, 0.12, 0.07)), EMBER);
  } else if (uWho == 7) { // 노. 손잡이가 왼쪽 끝, 물에 닿는 쪽이 오른쪽이다
    add(r, cone(q, vec3(-1.38, 0, 0), vec3(0.75, 0, 0), 0.042, 0.055), WOODY);
    add(r, max(egg(q - vec3(0.95, 0, 0), vec3(0.48, 0.14, 0.14)), abs(q.z) - 0.04), WOODY);
    add(r, drum((q - vec3(-0.52, 0, 0)).yxz, 0.07, 0.068, 0.02), TASSEL);
  }
}

vec2 map(vec3 p) {
  vec2 r = vec2(1e5, 0.0);
  if (uPart == BODY_) torso(r, p);
  else if (uPart == HEAD_) head(r, p, false);
  else if (uPart == LID_) head(r, p, true);
  else if (uPart == LEGL) leg(r, p, -1.0);
  else if (uPart == LEGR) leg(r, p, 1.0);
  else if (uPart == PROP) tool(r, p);
  else { // 어깨가 원점이고 손이 오른쪽에 있다
    vec3 q = p - vec3(0, 1.5, 0);
    add(r, cone(q, vec3(0), vec3(0.31, 0, 0), 0.115, 0.115), SLEEVE);
    add(r, drum((q - vec3(0.33, 0, 0)).yxz, 0.035, 0.125, 0.02), armored() ? SASH : SLEEVE);
    add(r, smin(ball(q - vec3(0.44, 0, 0), 0.105), ball(q - vec3(0.46, 0.08, 0.05), 0.05), 0.05), SKIN);
  }
  return r;
}

Look look(vec3 p, float m, vec3 n) {
  Look s = Look(vec3(0.5), 0.75, 0.0, 0.0);
  vec3 h = facing(p - vec3(0, 1.82, 0)), b = facing(p);
  const vec3 NAVY = vec3(0.05, 0.10, 0.27), CRIMSON = vec3(0.56, 0.05, 0.035), WHITE = vec3(0.90, 0.86, 0.77), INKY = vec3(0.035, 0.033, 0.04), TEAL = vec3(0.05, 0.28, 0.27), OCHRE = vec3(0.86, 0.50, 0.10);
  if (m == SKIN) {
    s.color = uWho == 2 || uWho == 7 ? vec3(0.70, 0.40, 0.24) : uWho == 5 || uWho == 8 ? vec3(0.62, 0.35, 0.20) : uWho == 3 || uWho == 11 ? vec3(0.82, 0.52, 0.34) : vec3(0.91, 0.62, 0.45);
    if (uPart == HEAD_ || uPart == LID_) { float blush = smoothstep(0.2, 0.05, length((vec2(abs(h.x), h.y) - vec2(0.43, -0.16)) * vec2(1.0, 1.25))) * step(0.0, h.z); s.color = mix(s.color, vec3(0.92, 0.30, 0.24), blush * 0.5); }
    s.rough = 0.65;
  }
  else if (m == SHIRT) s.color = uWho == 7 ? vec3(0.62, 0.50, 0.32) : uWho == 8 ? vec3(0.42, 0.46, 0.42) : WHITE;
  else if (m == SLEEVE) s.color = uWho == 1 ? CRIMSON : uWho == 3 || uWho == 11 ? NAVY : uWho == 4 ? vec3(0.62, 0.74, 0.76) : uWho == 9 ? OCHRE : uWho == 7 ? vec3(0.62, 0.50, 0.32) : uWho == 8 ? vec3(0.42, 0.46, 0.42) : WHITE;
  else if (m == VEST) {
    s.color = uWho == 1 ? CRIMSON : uWho == 3 ? NAVY : uWho == 11 ? vec3(0.10, 0.13, 0.16) : uWho == 0 ? TEAL : uWho == 4 ? vec3(0.62, 0.74, 0.76) : uWho == 5 ? vec3(0.34, 0.17, 0.07) : uWho == 2 ? vec3(0.24, 0.30, 0.20) : uWho == 9 ? CRIMSON : uWho == 12 ? vec3(0.17, 0.27, 0.10) : NAVY;
    if (armored()) { // 두정갑의 금빛 징
      vec2 u = vec2(atan(b.x, b.z) * 3.4, b.y * 6.4); u.x += 0.5 * mod(floor(u.y), 2.0);
      if (length((fract(u) - 0.5) * vec2(0.8, 1.0)) < 0.17) { s.color = vec3(0.95, 0.66, 0.22); s.metal = 0.3; s.rough = 0.4; }
    }
  }
  else if (m == PANTS) s.color = uWho == 1 ? vec3(0.10, 0.12, 0.22) : uWho == 7 ? vec3(0.48, 0.38, 0.25) : uWho == 5 ? vec3(0.62, 0.55, 0.42) : WHITE * 0.95;
  else if (m == SHOE) { s.color = uWho == 1 || uWho == 4 ? INKY : vec3(0.66, 0.49, 0.25); if (!(uWho == 1 || uWho == 4)) s.color *= 0.85 + 0.25 * sin(p.x * 60.0 + p.y * 40.0); }
  else if (m == HAT) { s.color = uWho == 1 ? vec3(0.09, 0.10, 0.15) : INKY; s.rough = uWho == 1 ? 0.35 : 0.8; }
  else if (m == HAIR) s.color = uWho == 8 ? vec3(0.62, 0.60, 0.57) : vec3(0.045, 0.032, 0.028);
  else if (m == INK) { s.color = vec3(0.018, 0.012, 0.01); s.rough = 0.35; }
  else if (m == SHINE) { s.color = vec3(1.0); s.glow = 0.9; }
  else if (m == MOUTH) s.color = vec3(0.45, 0.06, 0.05);
  else if (m == TEETH) s.color = vec3(0.92, 0.90, 0.85);
  else if (m == GOLDEN) { s.color = vec3(0.95, 0.60, 0.16); s.rough = 0.4; s.metal = 0.4; }
  else if (m == SASH) s.color = uWho == 0 || uWho == 3 || uWho == 11 ? CRIMSON : uWho == 1 ? vec3(0.06, 0.05, 0.05) : uWho == 9 ? vec3(0.08, 0.16, 0.45) : uWho == 6 ? CRIMSON : uWho == 12 ? OCHRE : uWho == 4 ? NAVY : vec3(0.30, 0.17, 0.08);
  else if (m == BAND) s.color = uWho == 2 ? WHITE : uWho == 5 ? OCHRE : uWho == 7 ? CRIMSON : uWho == 8 ? vec3(0.10, 0.22, 0.48) : uWho == 4 ? vec3(0.10, 0.09, 0.10) : uWho == 9 || uWho == 12 ? OCHRE : CRIMSON;
  else if (m == TASSEL) s.color = vec3(0.78, 0.06, 0.035);
  else if (m == CLOTH) s.color = vec3(0.92, 0.89, 0.82);
  else if (m == WOOL) s.color = vec3(0.88, 0.82, 0.70) * mix(0.85, 1.05, noise(p.xy * 20.0));
  else if (m == PAGE) { s.color = vec3(0.95, 0.92, 0.84); if (uPart == PROP) { vec3 q = p - vec3(0, 1.5, 0); if (abs(q.x) > 0.05 && abs(q.x) < 0.33 && fract(q.x / 0.085) < 0.3 && abs(q.y) < 0.13 && noise(q.xy * vec2(12.0, 60.0)) > 0.35) s.color = vec3(0.12, 0.10, 0.09); } }
  else if (m == EMBER) { s.color = vec3(1.0, 0.45, 0.10); s.glow = 1.4; }
  else if (m == COVER) s.color = vec3(0.10, 0.17, 0.36);
  else if (m == WOODY) s.color = wood(vec3(0.50, 0.27, 0.12), uWho == 7 ? p.x : p.y, uWho == 7 ? p.y : p.x * 1.5);
  else if (m == KEGGY) s.color = planks(vec3(0.48, 0.25, 0.11), p.y, p.x, 0.13, 9.0);
  else if (m == STEEL) { s.color = vec3(0.34, 0.36, 0.39); s.rough = 0.35; s.metal = 0.35; }
  return s;
}

// 한 칸은 300×320. 두 발 사이가 (150, 300)이고 100픽셀이 1이다. 도구와 팔의 손잡이는 (150, 150) 부근에 온다.
void main() {
  state = uint(gl_FragCoord.x) * 1973u + uint(gl_FragCoord.y) * 9277u + uint(uFrame) * 26699u + uint(uWho * 7 + uPart) * 7919u + 5u; rnd();
  vec2 at = (vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y) + vec2(rnd(), rnd()) - 0.5) * 300.0 / uRes.x;
  vec2 s = vec2(at.x - 150.0, 300.0 - at.y) / 100.0;
  float tilt = 0.2;
  vec3 d = vec3(0, -sin(tilt), -cos(tilt)), up = vec3(0, cos(tilt), -sin(tilt));
  vec3 o = vec3(s.x, 0, 0) + up * s.y - d * 5.0;
  float m, t = march(o, d, 0.0, 10.0, 160, m);
  color = t < 0.0 ? vec4(0.0) : vec4(trace(o, d, t, m, 6.0), 1.0);
}
