// 바다 위에 뜬 배들이 함께 쓰는 바다, 하늘, 먼 섬. uPart가 0이면 배와 가까운 바다, 1이면 뒤에 깔리는 먼 바다와 하늘이다.
const float WATER = 3.0;
/** 여름 섬에 야자수를 심을지. 배마다 정한다. */
bool palms();
float waves(vec2 p) { return 0.045 * sin(p.x * 1.5 + p.y * 0.7) + 0.035 * sin(p.y * 2.1 - p.x * 0.6 + 1.0) + 0.02 * sin(p.x * 3.7 + p.y * 3.1); }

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

/** 바다의 빛깔. d는 배까지의 거리, shore는 물가의 옅은 빛, foam은 다른 것 둘레의 물거품, ice는 얼음이 떠도 되는 자리인지 */
Look ocean(vec3 p, float d, float shore, float foam, bool ice) {
  Look s = Look(vec3(0.5), 0.75, 0.0, 0.0);
  vec2 w = p.xz + 0.12 * sin(p.zx * 2.3);
  vec2 c = w * 0.95, i = floor(c), f = fract(c); float a = 9.0, b = 9.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { vec2 g = vec2(x, y); float e = length(g + 0.5 + 0.4 * sin(hash2(i + g) * 6.28) - f); if (e < a) { b = a; a = e; } else b = min(b, e); }
  float away = smoothstep(-6.0, -26.0, p.z);
  float net = smoothstep(0.11, 0.0, b - a) * 0.34 * (1.0 - away);
  vec3 deep = mix(vec3(0.01, 0.20, 0.30), vec3(0.02, 0.38, 0.44), fbm(p.xz * 0.35));
  if (uSeason == 0) deep = mix(deep, vec3(0.06, 0.42, 0.52), 0.35);
  if (uSeason == 2) deep = mix(deep, vec3(0.02, 0.22, 0.34), 0.45);
  if (uSeason == 3) deep = mix(deep, vec3(0.12, 0.34, 0.45), 0.5);
  // 배 둘레의 물거품과 드문드문 이는 흰 물결
  foam = max(foam, smoothstep(0.42 + 0.22 * noise(p.xz * 2.2), 0.1, d));
  foam = max(foam, 0.4 * smoothstep(0.72, 0.84, fbm(vec2(p.x * 0.42, p.z * 1.5) + 11.0)) * (1.0 - away));
  s.color = mix(mix(deep, vec3(0.10, 0.60, 0.60), max(net, shore * 0.8)), vec3(0.88, 0.95, 0.95), max(foam, 0.0) * 0.85);
  s.rough = 0.12 + foam * 0.5;
  if (uSeason == 3 && ice) {
    // 떠다니는 얼음 조각
    vec2 k = p.xz * 0.62 + 5.0, cell = floor(k), g = fract(k) - 0.5; vec2 h = hash2(cell);
    g -= (h - 0.5) * 0.45; float t = atan(g.y, g.x), size = (0.2 + 0.16 * h.x) * (1.0 + 0.13 * sin(t * 3.0 + h.x * 6.0) + 0.09 * sin(t * 5.0 + h.y * 9.0));
    float floe = step(0.62, hash(cell + 3.7)) * smoothstep(0.012, -0.012, length(g) - size), rim = step(0.62, hash(cell + 3.7)) * smoothstep(0.012, -0.012, length(g - vec2(0, 0.045)) - size);
    s.color = mix(s.color, vec3(0.42, 0.68, 0.78), rim); s.color = mix(s.color, vec3(0.88, 0.94, 0.97), floe); s.rough = mix(s.rough, 0.8, max(floe, rim));
  }
  // 물 위에 떠 있는 꽃잎이나 잎
  if (hash(floor(p.xz * 0.5)) > 0.62 && p.z > -8.0) { vec4 l = litter(p.xz + 40.0); s.color = mix(s.color, l.rgb, l.a); }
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
    if (uSeason == 1 && palms()) { // 야자수
      float trunk = max(abs(q.x + 0.06 * q.y) - 1.8, abs(q.y + size * 0.5) - size * 0.9);
      c = mix(c, vec4(0.34, 0.22, 0.11, 1.0), smoothstep(1.0, -1.0, trunk));
      vec2 l = q - vec2(0, size * 0.4); float a = atan(l.y, l.x), leaf = length(l * vec2(1.0, 1.25)) - size * (0.72 + 0.5 * abs(sin(a * 2.5 + 0.4)));
      c = mix(c, vec4(vec3(0.13, 0.46, 0.15) * mix(0.8, 1.3, clamp(l.y / size + 0.5, 0.0, 1.0)), 1.0), smoothstep(1.0, -1.0, leaf));
    } else {
      float crown = length(q) - size * (0.95 + 0.12 * sin(atan(q.y, q.x) * 6.0 + seed));
      vec3 bloom = uSeason == 0 ? vec3(0.98, 0.62, 0.74) : uSeason == 1 ? vec3(0.16, 0.42, 0.20) : mix(vec3(0.80, 0.24, 0.08), vec3(0.92, 0.55, 0.12), hash(vec2(float(i), seed)));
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
