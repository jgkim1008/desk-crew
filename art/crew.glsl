// 해적 일곱 명. uWho는 사람, uPart는 조각이다. 조각마다 따로 그려 움직일 때 이어 붙인다.
// 0 망보기, 1 항해사, 2 목수, 3 갑판원, 4 선장, 5 짐꾼, 6 쉬는 선원
const int BODY_ = 0, HEAD_ = 1, LID_ = 2, LEGL = 3, LEGR = 4, PROP = 5, ARM_ = 6;
const float SKIN = 1.0, SHIRT = 2.0, VEST = 3.0, PANTS = 4.0, BOOT = 5.0, HAT = 6.0, HAIR = 7.0, INK = 8.0, SHINE = 9.0, MOUTH = 10.0, GOLDEN = 11.0,
  BELT = 12.0, WOODY = 13.0, STEEL = 14.0, STRING = 15.0, LENS = 16.0, FEATHER = 17.0, SLEEVE = 18.0, BADGE = 19.0, TEETH = 20.0, BOX = 21.0;

const float YAW = -0.42;
vec3 facing(vec3 p) { p.xz = rot(YAW) * p.xz; return p; }

/** 얼굴 겉면 위의 한 점 */
vec3 onFace(float x, float y) { return vec3(x, y, 0.64 * sqrt(max(0.0, 1.0 - x * x / 0.5476 - y * y / 0.4225))); }

void hat(inout vec2 r, vec3 h) {
  if (uWho == 4) {
    // 챙 셋을 접어 올린 선장 모자
    vec3 q = h - vec3(0, 0.42, -0.02);
    float a = atan(q.x, q.z), brim = 0.86 + 0.13 * cos(3.0 * a);
    float rise = 0.34 * smoothstep(0.42, 0.9, length(q.xz)) * (0.72 - 0.28 * cos(3.0 * a));
    add(r, max(abs(q.y - rise) - 0.045, length(q.xz) - brim) * 0.55, HAT);
    add(r, (max(abs(q.y - rise) - 0.06, abs(length(q.xz) - brim) - 0.035)) * 0.55, GOLDEN);
    add(r, max(egg(q - vec3(0, 0.02, 0), vec3(0.6, 0.46, 0.58)), -q.y) , HAT);
    add(r, drum(q - vec3(0, 0.07, 0), 0.05, 0.6, 0.02), GOLDEN);
    vec3 b = q - vec3(0, 0.27, 0.56); b.yz = rot(0.32) * b.yz;
    add(r, box(b, vec3(0.2, 0.2, 0.03), 0.02), BADGE);
  } else if (uWho == 1) {
    // 깃털을 꽂은 넓은 모자
    vec3 q = h - vec3(0, 0.42, -0.02); q.xy = rot(0.08) * q.xy;
    add(r, max(abs(q.y - 0.09 * sin(atan(q.x, q.z) * 2.0 + 1.0) * length(q.xz)) - 0.04, length(q.xz) - 0.93) * 0.8, HAT);
    add(r, smin(drum(q - vec3(0, 0.2, 0), 0.22, 0.5, 0.16), egg(q - vec3(0, 0.3, 0), vec3(0.46, 0.2, 0.46)), 0.1), HAT);
    add(r, drum(q - vec3(0, 0.1, 0), 0.06, 0.515, 0.02), GOLDEN);
    vec3 f = q - vec3(-0.48, 0.2, 0.18); f.xy = rot(-0.55) * f.xy; f.x += 0.35 * f.y * f.y;
    add(r, egg(f - vec3(0, 0.27, 0), vec3(0.12, 0.31, 0.05)) * 0.7, FEATHER);
  } else if (uWho == 5) {
    // 이마 띠와 짧은 머리
    add(r, max(egg(h, vec3(0.775, 0.7, 0.69)), -(h.y - 0.12 - 0.26 * smoothstep(-0.2, 0.5, h.z))), HAIR);
    add(r, max(egg(h, vec3(0.80, 0.71, 0.705)), abs(h.y - 0.32 + 0.04 * h.z) - 0.085), HAT);
    add(r, egg(h - vec3(0.02, 0.76, -0.12), vec3(0.17, 0.2, 0.17)), HAIR);
  } else {
    // 두건: 이마 위를 덮고 옆에서 묶는다
    float edge = h.y - 0.24 + 0.22 * smoothstep(0.35, -0.5, h.z);
    float cloth = egg(h - vec3(0, 0.02, -0.01), vec3(0.79, 0.735, 0.70)) - 0.008 * sin(h.x * 13.0 + h.y * 7.0) * smoothstep(0.1, 0.5, h.y);
    add(r, max(cloth, -edge), HAT);
    add(r, max(egg(h - vec3(0, 0.02, -0.01), vec3(0.815, 0.76, 0.725)), abs(edge - 0.05) - 0.055), HAT);
    vec3 k = h - vec3(-0.76, 0.24, -0.05);
    add(r, ball(k, 0.1), HAT);
    vec3 a = k - vec3(-0.13, 0.08, 0.0); a.xy = rot(0.6) * a.xy; add(r, egg(a, vec3(0.19, 0.075, 0.09)), HAT);
    a = k - vec3(-0.1, -0.15, 0.0); a.xy = rot(-1.05) * a.xy; add(r, egg(a, vec3(0.2, 0.07, 0.09)), HAT);
  }
}

void head(inout vec2 r, vec3 p, bool shut) {
  vec3 h = facing(p - vec3(0, 1.82, 0));
  float skull = egg(h, vec3(0.74, 0.65, 0.64));
  skull = smin(skull, egg(vec3(abs(h.x), h.yz) - vec3(0.32, -0.24, 0.2), vec3(0.34, 0.3, 0.34)), 0.18);
  add(r, skull, SKIN);
  add(r, egg(vec3(abs(h.x), h.yz) - vec3(0.74, -0.08, 0.0), vec3(0.11, 0.16, 0.12)), SKIN);
  add(r, egg(h - onFace(0.0, -0.1) - vec3(0, 0, 0.03), vec3(0.085, 0.07, 0.08)), SKIN);
  bool patched = uWho == 4;
  for (int i = 0; i < 2; i++) {
    float side = i == 0 ? -1.0 : 1.0;
    vec3 e = h - onFace(side * 0.25, 0.03) - vec3(0, 0, 0.005);
    if (patched && i == 0) {
      add(r, egg(e - vec3(0, 0, 0.02), vec3(0.16, 0.15, 0.06)), INK);
    } else if (shut || uWho == 6) {
      // 감은 눈: 아래로 휜 가는 선
      vec3 c = e; c.y += 0.02 + 2.2 * c.x * c.x * (uWho == 6 ? -1.0 : 1.0);
      add(r, max(length(vec2(c.y, c.z)) - 0.022, abs(c.x) - 0.1) * 0.8, INK);
    } else {
      add(r, egg(e, vec3(0.078, 0.108, 0.05)), INK);
      add(r, ball(e - vec3(-0.025, 0.045, 0.042), 0.026), SHINE);
      add(r, ball(e - vec3(0.025, -0.04, 0.04), 0.013), SHINE);
    }
    vec3 b = h - onFace(side * 0.26, 0.2) - vec3(0, 0, 0.012); b.xy = rot(side * (uWho == 4 ? -0.28 : 0.14)) * b.xy; b.y += 1.4 * b.x * b.x;
    if (!(patched && i == 0)) add(r, egg(b, vec3(0.12, 0.034, 0.03)) * 0.8, HAIR);
  }
  if (patched) { // 안대 끈
    float band = max(egg(h, vec3(0.752, 0.662, 0.652)), abs(dot(h.xy - vec2(-0.25, 0.05), normalize(vec2(-0.42, 1.0)))) - 0.022);
    add(r, band, INK);
  }
  // 입과 수염
  bool beard = uWho == 1 || uWho == 2 || uWho == 6;
  if (beard) {
    float hair = max(smin(egg(h - vec3(0, -0.34, 0.13), vec3(0.62, 0.42, 0.56)), egg(h - vec3(0, -0.62, 0.36), vec3(0.3, uWho == 6 ? 0.34 : 0.2, 0.22)), 0.2), h.y + 0.16 - 0.35 * pow(abs(h.x), 2.0));
    hair += 0.012 * sin(h.x * 27.0 + 3.0 * sin(h.y * 9.0));
    add(r, hair * 0.8, HAIR);
  }
  if (beard || uWho == 4) {
    vec3 t = vec3(abs(h.x), h.yz) - onFace(0.13, -0.2) - vec3(0, 0, 0.05); t.xy = rot(uWho == 4 ? -0.3 : 0.3) * t.xy;
    add(r, egg(t, vec3(uWho == 4 ? 0.21 : 0.17, 0.062, 0.07)), HAIR);
  }
  vec3 m = h - onFace(0.0, -0.31) - vec3(0, 0, beard ? 0.09 : 0.0);
  if (uWho == 6) add(r, egg(m, vec3(0.055, 0.05, 0.05)), MOUTH);
  else {
    add(r, max(egg(m, vec3(0.15, 0.105, 0.045)), m.y - 0.035), MOUTH);
    add(r, max(box(m - vec3(0, 0.0, 0.028), vec3(0.075, 0.034, 0.02), 0.01), m.y - 0.034), TEETH);
  }
  if (uWho == 1) { // 동그란 안경
    vec3 g = vec3(abs(h.x), h.yz) - onFace(0.25, 0.03) - vec3(0, 0, 0.055);
    add(r, ring(g.xzy, 0.145, 0.018), GOLDEN);
    add(r, stick(h, vec3(-0.11, 0.05, 0.70), vec3(0.11, 0.05, 0.70), 0.016), GOLDEN);
  }
  if (uWho == 0 || uWho == 3 || uWho == 4) add(r, ring((h - vec3(-0.78, -0.27, 0.03)).xzy, 0.075, 0.02), GOLDEN); // 귀걸이
  hat(r, h);
}

void torso(inout vec2 r, vec3 p) {
  vec3 b = facing(p);
  float shape = smin(egg(b - vec3(0, 0.72, 0), vec3(0.47, 0.42, 0.40)), cone(b, vec3(0, 0.75, 0), vec3(0, 1.22, 0), 0.38, 0.24), 0.15);
  bool coat = uWho == 4 || uWho == 1;
  add(r, max(shape, 0.36 - b.y), SHIRT);
  if (uWho != 0 && uWho != 3 && uWho != 6) { // 조끼나 외투. 앞이 열려 있다
    float open = 0.09 + 0.22 * smoothstep(1.2, 0.5, b.y) * (coat ? 0.7 : 1.0);
    float cloth = max(max(shape - 0.035, (coat ? 0.24 : 0.48) - b.y), -max(abs(b.x) - open, -b.z));
    if (coat) cloth = min(cloth, max(max(abs(cone(b, vec3(0, 0.75, 0), vec3(0, 0.24, 0), 0.42, 0.56)) - 0.03, abs(b.y - 0.48) - 0.24), -max(abs(b.x) - open - 0.05, -b.z)));
    add(r, cloth, VEST);
    add(r, max(max(shape - 0.05, (coat ? 0.4 : 0.48) - b.y), max(abs(abs(b.x) - open - 0.015) - 0.02, -b.z)), uWho == 4 ? GOLDEN : BELT);
  } else {
    // 목에 두른 손수건
    vec3 k = b - vec3(0, 1.2, 0.04); add(r, ring(k, 0.27, 0.06), HAT);
    add(r, egg(b - vec3(0.02, 1.07, 0.33), vec3(0.09, 0.13, 0.05)), HAT);
  }
  add(r, max(shape - 0.045, abs(b.y - 0.55) - 0.06), BELT);
  add(r, max(box(b - vec3(0, 0.55, 0.45), vec3(0.1, 0.085, 0.05), 0.02), -box(b - vec3(0, 0.55, 0.5), vec3(0.055, 0.045, 0.1), 0.0)), GOLDEN);
  if (uWho == 4) for (int i = -1; i <= 1; i += 2) add(r, egg(b - vec3(float(i) * 0.36, 1.13, 0), vec3(0.15, 0.06, 0.14)), GOLDEN);
  if (uWho == 6) { // 앉아서 배 위에 손을 모은다
    for (int i = -1; i <= 1; i += 2) { float s = float(i); add(r, smin(stick(b, vec3(s * 0.33, 1.05, 0.05), vec3(s * 0.46, 0.75, 0.22), 0.115), stick(b, vec3(s * 0.46, 0.75, 0.22), vec3(s * 0.16, 0.7, 0.44), 0.105), 0.05), SLEEVE); add(r, ball(b - vec3(s * 0.09, 0.7, 0.5), 0.105), SKIN); }
    for (int i = -1; i <= 1; i += 2) { float s = float(i); add(r, stick(b, vec3(s * 0.2, 0.32, 0.1), vec3(s * 0.3, 0.2, 0.62), 0.165), PANTS); add(r, smin(ball(b - vec3(s * 0.32, 0.17, 0.72), 0.165), ball(b - vec3(s * 0.33, 0.32, 0.8), 0.13), 0.12), BOOT); }
  } else if (uWho != 3 && uWho != 5) { // 허리에 얹은 팔
    add(r, smin(stick(b, vec3(-0.33, 1.06, 0.02), vec3(-0.58, 0.84, 0.06), 0.11), stick(b, vec3(-0.58, 0.84, 0.06), vec3(-0.45, 0.66, 0.2), 0.1), 0.05), SLEEVE);
    add(r, ball(b - vec3(-0.42, 0.63, 0.25), 0.105), SKIN);
  }
}

void leg(inout vec2 r, vec3 p, float side) {
  vec3 b = facing(p) - vec3(side * 0.2, 0, 0);
  add(r, cone(b, vec3(0, 0.46, 0), vec3(0, 0.25, 0), 0.2, 0.165), PANTS);
  add(r, max(cone(b, vec3(0, 0.27, 0), vec3(0, 0.1, 0), 0.165, 0.145), b.y - 0.29), BOOT);
  add(r, ring(b - vec3(0, 0.27, 0), 0.155, 0.035), BOOT);
  add(r, max(egg(b - vec3(0, 0.09, 0.09), vec3(0.165, 0.13, 0.25)), -b.y), BOOT);
}

void tool(inout vec2 r, vec3 p) {
  vec3 q = p - vec3(0, 1.5, 0); // 손잡이가 가운데에 온다
  if (uWho == 0) { // 망원경
    add(r, stick(q, vec3(-0.42, 0, 0), vec3(-0.05, 0, 0), 0.07), GOLDEN);
    add(r, drum(q.yxz, 0.2, 0.095, 0.02), WOODY);
    add(r, drum((q - vec3(0.36, 0, 0)).yxz, 0.2, 0.125, 0.02), WOODY);
    for (int i = 0; i < 4; i++) add(r, drum((q - vec3(-0.2 + float(i) * 0.255, 0, 0)).yxz, 0.032, i < 2 ? 0.115 : 0.145, 0.015), GOLDEN);
    add(r, drum((q - vec3(-0.45, 0, 0)).yxz, 0.035, 0.09, 0.015), GOLDEN);
  } else if (uWho == 1) { // 깃펜
    add(r, cone(q, vec3(-0.12, -0.2, 0), vec3(0.42, 0.72, 0), 0.02, 0.012), STEEL);
    vec3 f = q - vec3(0.27, 0.46, 0); f.xy = rot(0.53) * f.xy; f.x += 0.25 * f.y * f.y - 0.02;
    add(r, egg(f, vec3(0.115, 0.42, 0.03)) * 0.7, FEATHER);
  } else if (uWho == 2) { // 망치
    add(r, cone(q, vec3(0, -0.24, 0), vec3(0, 0.66, 0), 0.052, 0.042), WOODY);
    vec3 h = q - vec3(0, 0.66, 0);
    add(r, box(h - vec3(0.02, 0, 0), vec3(0.2, 0.105, 0.105), 0.03), STEEL);
    add(r, drum((h - vec3(0.27, 0, 0)).yxz, 0.075, 0.145, 0.03), STEEL);
    add(r, cone(h, vec3(-0.15, 0, 0), vec3(-0.38, 0.05, 0), 0.09, 0.025), STEEL);
  } else if (uWho == 3) { // 대걸레
    add(r, stick(q, vec3(0, 0.62, 0), vec3(0, -1.0, 0), 0.038), WOODY);
    add(r, drum(q - vec3(0, -0.98, 0), 0.06, 0.11, 0.03), BELT);
    float a = atan(q.x, q.z), fall = clamp((-1.0 - q.y) / 0.36, 0.0, 1.0);
    add(r, max(cone(q, vec3(0, -1.02, 0), vec3(0, -1.33, 0), 0.1, 0.27) - 0.03 * sin(a * 11.0 + q.y * 5.0) * fall, -1.42 - q.y) * 0.7, STRING);
  } else if (uWho == 4) { // 돋보기
    add(r, cone(q, vec3(0, -0.22, 0), vec3(0, 0.15, 0), 0.06, 0.045), WOODY);
    add(r, drum(q - vec3(0, 0.18, 0), 0.04, 0.06, 0.015), GOLDEN);
    vec3 g = q - vec3(0, 0.47, 0);
    add(r, ring(g.xzy, 0.25, 0.042), GOLDEN);
    add(r, egg(g, vec3(0.24, 0.24, 0.035)), LENS);
  } else if (uWho == 5) { // 보물 상자
    vec3 b = q; b.xz = rot(-0.3) * b.xz; b.yz = rot(-0.1) * b.yz;
    add(r, box(b - vec3(0, -0.08, 0), vec3(0.52, 0.2, 0.32), 0.03), BOX);
    vec3 l = b - vec3(0, 0.12, 0); add(r, max(max(length(l.yz * vec2(1.25, 1.0)) - 0.32, abs(l.x) - 0.52), -l.y) * 0.85, BOX);
    float bands = min(box(vec3(abs(b.x) - 0.36, b.y + 0.08, b.z), vec3(0.045, 0.215, 0.335), 0.01), max(max(max(length(l.yz * vec2(1.22, 0.96)) - 0.325, abs(abs(l.x) - 0.36) - 0.045), -l.y), 0.0));
    add(r, bands * 0.85, GOLDEN);
    add(r, box(b - vec3(0, 0.12, 0), vec3(0.535, 0.028, 0.335), 0.01), GOLDEN);
    add(r, box(b - vec3(0, 0.07, 0.34), vec3(0.085, 0.1, 0.03), 0.02), GOLDEN);
  }
}

vec2 map(vec3 p) {
  vec2 r = vec2(1e5, 0.0);
  if (uPart == BODY_) torso(r, uWho == 6 ? p : p);
  else if (uPart == HEAD_) head(r, p, false);
  else if (uPart == LID_) head(r, p, true);
  else if (uPart == LEGL) leg(r, p, -1.0);
  else if (uPart == LEGR) leg(r, p, 1.0);
  else if (uPart == PROP) tool(r, p);
  else { // 어깨가 원점이고 손이 오른쪽에 있다
    vec3 q = p - vec3(0, 1.5, 0);
    add(r, cone(q, vec3(0), vec3(0.31, 0, 0), 0.115, 0.1), SLEEVE);
    add(r, drum((q - vec3(0.33, 0, 0)).yxz, 0.03, 0.12, 0.02), uWho == 4 ? GOLDEN : SLEEVE);
    add(r, smin(ball(q - vec3(0.44, 0, 0), 0.105), ball(q - vec3(0.46, 0.08, 0.05), 0.05), 0.05), SKIN);
  }
  return r;
}

vec3 pick(vec3 a, vec3 b, vec3 c, vec3 d, vec3 e, vec3 f, vec3 g) { return uWho == 0 ? a : uWho == 1 ? b : uWho == 2 ? c : uWho == 3 ? d : uWho == 4 ? e : uWho == 5 ? f : g; }

Look look(vec3 p, float m, vec3 n) {
  Look s = Look(vec3(0.5), 0.75, 0.0, 0.0);
  vec3 h = facing(p - vec3(0, 1.82, 0)), b = facing(p);
  vec3 skin = pick(vec3(0.90, 0.60, 0.42), vec3(0.93, 0.65, 0.48), vec3(0.78, 0.46, 0.28), vec3(0.42, 0.22, 0.12), vec3(0.88, 0.58, 0.40), vec3(0.56, 0.31, 0.17), vec3(0.92, 0.63, 0.47));
  vec3 hatColor = pick(vec3(0.06, 0.24, 0.55), vec3(0.05, 0.30, 0.30), vec3(0.72, 0.09, 0.05), vec3(0.93, 0.55, 0.06), vec3(0.035, 0.035, 0.05), vec3(0.62, 0.08, 0.06), vec3(0.10, 0.36, 0.16));
  vec3 vest = pick(vec3(0.0), vec3(0.06, 0.34, 0.36), vec3(0.34, 0.17, 0.07), vec3(0.0), vec3(0.55, 0.045, 0.04), vec3(0.30, 0.10, 0.36), vec3(0.0));
  vec3 stripe = pick(vec3(0.07, 0.20, 0.48), vec3(0.0), vec3(0.0), vec3(0.08, 0.32, 0.28), vec3(0.0), vec3(0.0), vec3(0.62, 0.08, 0.06));
  bool striped = uWho == 0 || uWho == 3 || uWho == 6;
  if (m == SKIN) {
    s.color = skin;
    if (uPart == HEAD_ || uPart == LID_) { float blush = smoothstep(0.2, 0.05, length((vec2(abs(h.x), h.y) - vec2(0.43, -0.16)) * vec2(1.0, 1.25))) * step(0.0, h.z); s.color = mix(s.color, vec3(0.92, 0.30, 0.24), blush * 0.5); }
    s.rough = 0.65;
  }
  else if (m == SHIRT) { s.color = vec3(0.90, 0.85, 0.75); if (striped && fract(b.y / 0.17) < 0.45) s.color = stripe; }
  else if (m == SLEEVE) {
    s.color = uWho == 4 || uWho == 1 ? vest : vec3(0.90, 0.85, 0.75);
    float along = uPart == ARM_ ? p.x : b.y; if (striped && fract(along / 0.15) < 0.45) s.color = stripe;
  }
  else if (m == VEST) s.color = vest;
  else if (m == PANTS) s.color = pick(vec3(0.80, 0.74, 0.62), vec3(0.30, 0.20, 0.12), vec3(0.14, 0.22, 0.36), vec3(0.62, 0.50, 0.33), vec3(0.07, 0.08, 0.14), vec3(0.50, 0.40, 0.26), vec3(0.13, 0.20, 0.34));
  else if (m == BOOT) { s.color = uWho == 4 ? vec3(0.045, 0.035, 0.03) : vec3(0.22, 0.105, 0.05); s.rough = 0.4; }
  else if (m == HAT) {
    s.color = hatColor;
    if (uWho == 0 || uWho == 2 || uWho == 3 || uWho == 6) { vec2 u = vec2(atan(h.x, h.z) * 3.2, h.y * 4.6); u.x += 0.5 * mod(floor(u.y), 2.0); if ((uPart == HEAD_ || uPart == LID_) && length(fract(u) - 0.5) < 0.17) s.color = vec3(0.92, 0.88, 0.80); }
  }
  else if (m == HAIR) s.color = pick(vec3(0.20, 0.09, 0.04), vec3(0.62, 0.22, 0.05), vec3(0.17, 0.075, 0.035), vec3(0.05, 0.035, 0.03), vec3(0.045, 0.035, 0.035), vec3(0.05, 0.035, 0.03), vec3(0.80, 0.78, 0.74));
  else if (m == INK) { s.color = vec3(0.018, 0.012, 0.01); s.rough = 0.35; }
  else if (m == SHINE) { s.color = vec3(1.0); s.glow = 0.9; }
  else if (m == MOUTH) s.color = vec3(0.45, 0.05, 0.05);
  else if (m == TEETH) s.color = vec3(0.92, 0.90, 0.85);
  else if (m == GOLDEN) { s.color = vec3(0.95, 0.60, 0.16); s.rough = 0.4; s.metal = 0.4; }
  else if (m == BELT) s.color = vec3(0.13, 0.06, 0.03);
  else if (m == WOODY) s.color = wood(vec3(0.48, 0.24, 0.10), uWho == 0 ? p.x : p.y, uWho == 0 ? p.y : p.x * 1.5);
  else if (m == STEEL) { s.color = uWho == 1 ? vec3(0.85, 0.82, 0.74) : vec3(0.32, 0.34, 0.37); s.rough = 0.35; s.metal = uWho == 1 ? 0.0 : 0.35; }
  else if (m == STRING) s.color = vec3(0.86, 0.82, 0.72) * (0.86 + 0.14 * sin(atan(p.x, p.z) * 22.0));
  else if (m == LENS) { s.color = vec3(0.62, 0.84, 0.92); s.rough = 0.05; s.glow = 0.25; }
  else if (m == FEATHER) s.color = uWho == 1 && uPart == PROP ? vec3(0.93, 0.92, 0.88) : vec3(0.85, 0.16, 0.10);
  else if (m == BADGE) {
    vec3 q = h - vec3(0, 0.69, 0.54); vec2 u = q.xy / 0.3;
    float d = min(length(u - vec2(0, 0.1)) - 0.36, box2(u - vec2(0, -0.26), vec2(0.18, 0.14)));
    float eyes = length(vec2(abs(u.x) - 0.15, u.y - 0.06)) - 0.1;
    s.color = max(d, -eyes) < 0.0 ? vec3(0.92, 0.90, 0.84) : hatColor;
  }
  else if (m == BOX) s.color = wood(vec3(0.42, 0.18, 0.07), p.x, p.y * 1.6 + p.z);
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
