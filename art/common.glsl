#version 300 es
precision highp float;
precision highp int;
// 두 그림이 함께 쓰는 도형, 잡음, 빛 계산
uniform vec2 uRes;
uniform int uFrame;
uniform int uSeason; // 0 봄, 1 여름, 2 가을, 3 겨울
uniform int uWho;
uniform int uPart;
out vec4 color;

uint state;
float rnd() { state = state * 747796405u + 2891336453u; uint w = ((state >> ((state >> 28u) + 4u)) ^ state) * 277803737u; return float((w >> 22u) ^ w) / 4294967296.0; }
float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
vec2 hash2(vec2 p) { return vec2(hash(p), hash(p + 71.7)); }
float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
float fbm(vec2 p) { return noise(p) * 0.5 + noise(p * 2.1 + 7.0) * 0.3 + noise(p * 4.3 + 3.0) * 0.2; }

mat2 rot(float a) { float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }
float smin(float a, float b, float k) { float h = max(k - abs(a - b), 0.0) / k; return min(a, b) - h * h * k * 0.25; }
float box(vec3 p, vec3 b, float r) { vec3 q = abs(p) - b + r; return length(max(q, 0.0)) + min(max(q.x, max(q.y, q.z)), 0.0) - r; }
float box2(vec2 p, vec2 b) { vec2 q = abs(p) - b; return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0); }
float ball(vec3 p, float r) { return length(p) - r; }
float egg(vec3 p, vec3 r) { float a = length(p / r), b = length(p / (r * r)); return a * (a - 1.0) / max(b, 1e-4); }
float stick(vec3 p, vec3 a, vec3 b, float r) { vec3 q = p - a, d = b - a; return length(q - d * clamp(dot(q, d) / dot(d, d), 0.0, 1.0)) - r; }
/** 양 끝의 굵기가 다른 막대 */
float cone(vec3 p, vec3 a, vec3 b, float r1, float r2) { vec3 q = p - a, d = b - a; float h = clamp(dot(q, d) / dot(d, d), 0.0, 1.0); return (length(q - d * h) - mix(r1, r2, h)) * 0.9; }
float drum(vec3 p, float h, float r, float e) { vec2 q = abs(vec2(length(p.xz), p.y)) - vec2(r, h) + e; return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - e; }
float ring(vec3 p, float R, float r) { return length(vec2(length(p.xz) - R, p.y)) - r; }

struct Look { vec3 color; float rough; float metal; float glow; };

vec2 map(vec3 p);
Look look(vec3 p, float m, vec3 n);

void add(inout vec2 r, float d, float m) { if (d < r.x) r = vec2(d, m); }

/** 나뭇결. u는 결을 따라가는 쪽, v는 가로지르는 쪽 */
vec3 wood(vec3 base, float u, float v) {
  float grain = noise(vec2(u * 0.8, v * 16.0)) * 0.6 + noise(vec2(u * 2.6, v * 46.0)) * 0.4;
  return base * mix(0.74, 1.14, grain);
}
/** 널빤지. 폭 w마다 틈이 어둡고 판마다 빛깔이 조금 다르다 */
vec3 planks(vec3 base, float u, float v, float w, float len) {
  float row = floor(v / w), f = fract(v / w), shift = hash(vec2(row, 3.0)) * len, col = floor((u + shift) / len), g = fract((u + shift) / len);
  vec3 c = wood(base, u + row * 7.3, v) * mix(0.84, 1.12, hash(vec2(row, col)));
  float gap = min(smoothstep(0.0, 0.05, f) * smoothstep(1.0, 0.95, f), smoothstep(0.0, 0.05 * w / len, g) * smoothstep(1.0, 1.0 - 0.05 * w / len, g));
  return c * mix(0.35, 1.0, gap);
}

vec3 normalAt(vec3 p, float e) {
  vec3 n = vec3(0.0);
  for (int i = 0; i < 4; i++) { vec3 k = 0.5773 * (2.0 * vec3((((i + 3) >> 1) & 1), ((i >> 1) & 1), (i & 1)) - 1.0); n += k * map(p + k * e).x; }
  return normalize(n);
}
float march(vec3 o, vec3 d, float t, float far, int steps, out float m) {
  m = 0.0;
  for (int i = 0; i < steps; i++) {
    vec2 h = map(o + d * t);
    if (h.x < 0.0015) { m = h.y; return t; }
    t += h.x * 0.92;
    if (t > far) break;
  }
  return -1.0;
}
vec3 sky(vec3 d) { return mix(vec3(0.86, 0.80, 0.72), vec3(1.0, 1.0, 1.02), clamp(d.y * 0.8 + 0.3, 0.0, 1.0)) * 0.78; }
vec3 scatter(vec3 n) { float a = 6.2832 * rnd(), z = 2.0 * rnd() - 1.0; return normalize(n + vec3(sqrt(1.0 - z * z) * vec2(cos(a), sin(a)), z) * 0.999); }
const vec3 SUN = vec3(-0.56, 0.72, 0.41);

vec3 trace(vec3 o, vec3 d, float t, float m, float far) {
  vec3 sum = vec3(0.0), keep = vec3(1.0);
  for (int bounce = 0; bounce < 4; bounce++) {
    if (bounce > 0) {
      t = march(o, d, 0.01, far, 90, m);
      if (t < 0.0) { sum += keep * sky(d); break; }
    }
    vec3 p = o + d * t, n = normalAt(p, 0.003);
    Look s = look(p, m, n);
    if (s.glow > 0.0) sum += keep * s.color * s.glow;
    vec3 q = p + n * 0.008;
    float fresnel = mix(0.035, 1.0, pow(1.0 - clamp(dot(n, -d), 0.0, 1.0), 5.0) * (1.0 - s.rough));
    if (rnd() < max(s.metal, fresnel)) {
      keep *= mix(vec3(1.0), s.color, s.metal);
      d = normalize(reflect(d, n) + (scatter(n) - n) * s.rough * 0.7);
      if (dot(d, n) < 0.0) d = reflect(d, n);
      vec3 sun = normalize(SUN);
      if (dot(d, sun) > 0.985 - s.rough * 0.1) sum += keep * 0.9;
    } else {
      keep *= s.color;
      vec3 sun = normalize(normalize(SUN) + (vec3(rnd(), rnd(), rnd()) - 0.5) * 0.16);
      float facing = dot(n, sun), unused;
      if (facing > 0.0 && march(q, sun, 0.01, far, 70, unused) < 0.0) sum += keep * facing * vec3(1.0, 0.93, 0.82) * 1.05;
      d = scatter(n);
    }
    o = q;
  }
  return min(sum, vec3(6.0));
}
