/**
 * Procedural live wallpapers, one full-screen WebGL2 fragment shader per scene. Every scene
 * draws a light and a dark look and blends them by `uDark`, so a theme change can crossfade
 * instead of cutting.
 *
 * Glass refraction is only visible where the backdrop has structure, so each scene keeps
 * something crisp under the rim: fold ridges, metaball edges, contour rules, aurora hems
 * or bokeh rims. The soft mesh gradient is the exception and is kept as a calm reference.
 */
import type { ThemeMode } from '@sessile/core'

export const WALLPAPER_SCENES = [
  'chladni',
  'blackhole',
  'prism',
  'folds',
  'lava',
  'contours',
  'aurora',
  'bokeh',
  'mesh',
] as const
export type WallpaperScene = (typeof WALLPAPER_SCENES)[number]

export const WALLPAPER_FOLD_COUNT = 8

/**
 * Fold colors from back to front: Gallery Quartz / Anodized Carbon monochrome ridges cut by
 * photonic emerald and signal vermilion edges so Snell displacement reads sharply.
 */
export const WALLPAPER_PALETTES: Readonly<Record<ThemeMode, readonly string[]>> = {
  light: ['#f5f5f2', '#d5dbe0', '#a8b2bc', '#6c7885', '#363f48', '#14181d', '#0d8a6a', '#e03c1f'],
  dark: ['#0a0b0e', '#1d232c', '#343f4e', '#59697c', '#94a3b3', '#dce2e8', '#14a37f', '#f04e30'],
}

export function hexToRgb(hex: string): [number, number, number] {
  const value = Number.parseInt(hex.slice(1), 16)
  return [((value >> 16) & 0xff) / 255, ((value >> 8) & 0xff) / 255, (value & 0xff) / 255]
}

function glslVec3Array(hexes: readonly string[]): string {
  const items = hexes.map((hex) => {
    const [r, g, b] = hexToRgb(hex)
    return `vec3(${r.toFixed(4)}, ${g.toFixed(4)}, ${b.toFixed(4)})`
  })
  return `vec3[${hexes.length}](${items.join(', ')})`
}

export const WALLPAPER_VERTEX_SHADER = `#version 300 es
void main() {
  // Single oversized triangle covering clip space; no vertex buffer needed.
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`

// Shared prelude. The dither is static (no time term): a per-frame dither would make every
// pixel change each frame and force the backdrop filter to re-sample needlessly.
const PRELUDE = `#version 300 es
precision highp float;
uniform vec2 uRes;
uniform float uTime;
uniform float uDark;
uniform vec4 uCamera;
out vec4 outColor;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash12(i), hash12(i + vec2(1.0, 0.0)), u.x),
             mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), u.x), u.y);
}

float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 5; i++) {
    v += a * vnoise(p);
    p = mat2(1.7, 1.1, -1.1, 1.7) * p + 3.1;
    a *= 0.5;
  }
  return v;
}

void emit(vec3 light, vec3 dark) {
  vec3 c = mix(light, dark, uDark);
  c += (hash12(gl_FragCoord.xy) - 0.5) / 255.0;
  outColor = vec4(clamp(c, 0.0, 1.0), 1.0);
}
`

// Chladni standing-wave eigenmodes rendered via exact analytical gradients so nodal curves and
// secondary harmonic isolines stay razor-sharp under glass refraction without grain noise.
const CHLADNI = `${PRELUDE}
const float PI = 3.14159265359;

vec3 chladniAnalytic(vec2 p, float n, float m, float mixPhase) {
  float a = cos(mixPhase);
  float b = sin(mixPhase) * 0.72;
  float n2 = n + 1.0;
  float m2 = max(1.0, m - 1.0);

  float nx = n * PI * p.x, ny = n * PI * p.y;
  float mx = m * PI * p.x, my = m * PI * p.y;
  float f1 = cos(nx) * cos(my) - cos(mx) * cos(ny);
  float df1x = -n * PI * sin(nx) * cos(my) + m * PI * sin(mx) * cos(ny);
  float df1y = -m * PI * cos(nx) * sin(my) + n * PI * cos(mx) * sin(ny);

  float n2x = n2 * PI * p.x, n2y = n2 * PI * p.y;
  float m2x = m2 * PI * p.x, m2y = m2 * PI * p.y;
  float f2 = cos(n2x) * cos(m2y) + cos(m2x) * cos(n2y);
  float df2x = -n2 * PI * sin(n2x) * cos(m2y) - m2 * PI * sin(m2x) * cos(n2y);
  float df2y = -m2 * PI * cos(n2x) * sin(m2y) - n2 * PI * cos(m2x) * sin(n2y);

  return vec3(a * f1 + b * f2, a * df1x + b * df2x, a * df1y + b * df2y);
}

void main() {
  vec2 p = (gl_FragCoord.xy - 0.5 * uRes) / uRes.y;
  float t = uTime * 0.25;

  float rot = 0.14 * sin(t * 0.42);
  float cr = cos(rot), sr = sin(rot);
  float scale = 1.05;
  vec2 q = mat2(cr, -sr, sr, cr) * p * scale;

  vec3 ch = chladniAnalytic(q, 5.0, 3.0, t * 0.68);
  float field = ch.x;
  float gradLen = max(length(ch.yz), 1e-4);

  float pxScale = scale / uRes.y;
  float distPx = abs(field) / (gradLen * pxScale);

  float halfW = 2.4;
  float nodalLine = 1.0 - smoothstep(halfW - 0.75, halfW + 0.85, distPx);

  float subFreq = 4.0;
  float subVal = field * subFreq;
  float subDistPx = abs(fract(subVal + 0.5) - 0.5) / (gradLen * subFreq * pxScale);
  float subLine = (1.0 - smoothstep(0.35, 1.25, subDistPx)) * (1.0 - nodalLine);

  float ampShade = smoothstep(0.0, 1.35, abs(field));
  float vignette = smoothstep(1.45, 0.15, length(p));

  vec3 vellum = mix(vec3(0.925, 0.905, 0.865), vec3(0.975, 0.962, 0.935), vignette);
  vellum *= mix(1.0, 0.955, ampShade);
  vec3 light = mix(vellum, vec3(0.76, 0.26, 0.14), subLine * 0.52);
  light = mix(light, vec3(0.09, 0.10, 0.12), nodalLine * 0.96);

  vec3 bronze = mix(vec3(0.045, 0.042, 0.038), vec3(0.105, 0.092, 0.072), vignette);
  bronze *= mix(0.88, 1.12, ampShade);
  vec3 dark = mix(bronze, vec3(0.34, 0.52, 0.62), subLine * 0.45);
  dark = mix(dark, vec3(0.95, 0.82, 0.48), nodalLine * 0.96);

  emit(light, dark);
}`

// Schwarzschild null-geodesic gravitational lensing (RK4), Novikov-Thorne thin accretion disk,
// relativistic Doppler beaming (g^4), Krystek Planckian blackbody spectrum, AgX tonemapping,
// and interactive 3D orbital camera drag/zoom via uCamera.
const BLACKHOLE = `${PRELUDE}
const float PI = 3.14159265359;
// 3*sqrt(3)/2 in Schwarzschild radii: inward rays with a smaller impact parameter fall in.
const float B_CRIT = 2.5980762;
// Rigid spin of the disk texture; differential rotation is the sheared remainder around it.
const float DISK_OMEGA0 = 1.0;
// Shear layers live SHEAR_PERIOD of scene time centred on SHEAR_AGE: old enough for the
// differential rotation to draw the noise into arcs, young enough to stay a few radians of
// winding per disk unit.
const float SHEAR_PERIOD = 8.0;
const float SHEAR_AGE = 6.0;
// Mean of pow(0.5 + 0.5 sin(x), 1.55) over a period, the value an unresolved ribbon fades to.
const float RIBBON_MEAN = 0.4186;
// Mean starfield radiance, used for rays still orbiting when the step budget runs out.
const vec3 SKY_MEAN = vec3(0.0066, 0.0071, 0.0112);

uint bhPcg(uint v) {
  uint s = v * 747796405u + 2891336453u;
  uint w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u;
  return (w >> 22u) ^ w;
}

vec2 bhHash22(vec2 p) {
  uvec2 q = uvec2(ivec2(floor(p)));
  uint h1 = bhPcg(q.x * 1597334673u ^ q.y * 3812015801u);
  uint h2 = bhPcg(h1 ^ 2798796415u);
  return vec2(h1, h2) * (1.0 / 4294967296.0);
}

float bhHash12(vec2 p) {
  uvec2 q = uvec2(ivec2(floor(p))) * uvec2(1597334673u, 3812015801u);
  return float(bhPcg(q.x ^ q.y)) * (1.0 / 4294967296.0);
}

vec2 nullOrbitRate(vec2 st) {
  return vec2(st.y, 1.5 * st.x * st.x - st.x);
}

vec2 nullOrbitStep(vec2 st, float h) {
  vec2 k1 = nullOrbitRate(st);
  vec2 k2 = nullOrbitRate(st + 0.5 * h * k1);
  vec2 k3 = nullOrbitRate(st + 0.5 * h * k2);
  vec2 k4 = nullOrbitRate(st + h * k3);
  return st + (h / 6.0) * (k1 + 2.0 * k2 + 2.0 * k3 + k4);
}

vec3 planckBlackbody(float kelvin) {
  float T = clamp(kelvin, 1000.0, 15000.0);
  float u = (0.860117757 + 1.54118254e-4 * T + 1.28641212e-7 * T * T)
    / (1.0 + 8.42420235e-4 * T + 7.08145163e-7 * T * T);
  float v = (0.317398726 + 4.22806245e-5 * T + 4.20481691e-8 * T * T)
    / (1.0 - 2.89741816e-5 * T + 1.61456053e-7 * T * T);
  float x = 3.0 * u / (2.0 * u - 8.0 * v + 4.0);
  float y = 2.0 * v / (2.0 * u - 8.0 * v + 4.0);
  vec3 xyz = vec3(x / y, 1.0, (1.0 - x - y) / y);
  vec3 rgb = xyz * mat3(
    3.2406, -1.5372, -0.4986,
    -0.9689, 1.8758, 0.0415,
    0.0557, -0.2040, 1.0570
  );
  rgb = max(rgb, vec3(0.0));
  return rgb / max(max(rgb.r, rgb.g), max(rgb.b, 1e-6));
}

vec3 agxTonemap(vec3 c) {
  const mat3 inset = mat3(
    0.842479062253094, 0.0423282422610123, 0.0423756549057051,
    0.0784335999999992, 0.878468636469772, 0.0784336,
    0.0792237451477643, 0.0791661274605434, 0.879142973793104
  );
  const mat3 outset = mat3(
    1.19687900512017, -0.0528968517574562, -0.0529716355144438,
    -0.0980208811401368, 1.15190312990417, -0.0980434501171241,
    -0.0990297440797205, -0.0989611768448433, 1.15107367264116
  );
  const float minEv = -12.47393;
  const float maxEv = 4.026069;
  c = inset * max(c, vec3(0.0));
  c = clamp((log2(max(c, vec3(1e-10))) - minEv) / (maxEv - minEv), 0.0, 1.0);
  vec3 x2 = c * c;
  vec3 x4 = x2 * x2;
  c = 15.5 * x4 * x2 - 40.14 * x4 * c + 31.96 * x4 - 6.868 * x2 * c + 0.4298 * x2 + 0.1191 * c - 0.00232;
  c = outset * c;
  return pow(max(c, vec3(0.0)), vec3(2.2));
}

vec3 linearToSrgbExact(vec3 c) {
  c = max(c, vec3(0.0));
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}

// Detail the pixel grid cannot resolve fades to its mean instead of aliasing into moire.
// Value noise has little energy above one cycle per lattice cell, so it is safe below ~0.3
// cells per pixel and pure aliasing past ~0.7.
float lodKeep(float cellsPerPx) {
  return 1.0 - smoothstep(0.3, 0.7, cellsPerPx);
}

// Average of exp(-|x - x0| / len) over a box footprint of width w centred on x (exact).
float boxExpPeak(float x, float x0, float len, float w) {
  float hw = 0.5 * max(w, 1e-4);
  vec2 y = vec2(x - hw, x + hw) - x0;
  vec2 f = sign(y) * (1.0 - exp(-abs(y) / len));
  return len * (f.y - f.x) / (2.0 * hw);
}

// One advection layer of the disk texture: (fbm, ribbon, flare). tau is the layer's local
// shear time and fp the footprint in disk units per pixel.
vec3 diskPattern(float r, float az, float t, float tau, float fp) {
  float omega = 2.15 / pow(max(r / 3.0, 0.55), 1.38);
  // The rigid part follows the global clock; only the differential remainder shears.
  float phi = az - t * DISK_OMEGA0 - tau * (omega - DISK_OMEGA0);
  float lr = log(max(r, 1.0));
  float spiralA = phi + 2.35 * lr;
  float spiralB = phi * 2.0 - t * 0.45 + 3.8 * lr;
  vec2 csA = vec2(cos(spiralA), sin(spiralA));
  vec2 csB = vec2(cos(spiralB), sin(spiralB));

  // Spatial rates (radians per disk unit) of both spirals including this layer's shear,
  // with d(omega)/dr = -1.38 omega / r. They bound how fast each noise argument moves.
  float shear = tau * 1.38 * omega;
  float gA = length(vec2(1.0, 2.35 + shear)) / r;
  float gB = length(vec2(2.0, 3.8 + 2.0 * shear)) / r;
  float s1 = length(vec2(1.45, 3.38 * gA)) + 0.85 * gA;
  float s2 = length(vec2(3.40, 5.22 * gB)) + 1.10 * gB;
  float s3 = length(vec2(6.80, 8.32 * gA)) + 0.60 * gB;
  float k1 = lodKeep(s1 * fp);
  float k2 = lodKeep(s2 * fp);
  float k3 = lodKeep(s3 * fp);

  float n1 = mix(0.5, vnoise(vec2(r * 1.45, dot(csA, vec2(2.8, 1.9))) + csA * 0.85), k1);
  float n2 = mix(0.5, vnoise(vec2(r * 3.40 - t * 0.35, dot(csB, vec2(4.2, -3.1))) + csB * 1.1), k2);
  float n3 = mix(0.5, vnoise(vec2(r * 6.80, dot(csA, vec2(-6.5, 5.2))) + csB * 0.6), k3);
  float fbmVal = 0.52 * n1 + 0.32 * n2 + 0.16 * n3;

  // The fbm warp dominates the ribbon's phase rate; only octaves still present count.
  float ribbonRate = 7.5 + 2.4 * gA + 7.2 * (0.52 * k1 * s1 + 0.32 * k2 * s2 + 0.16 * k3 * s3);
  float ribbonKeep = 1.0 - smoothstep(0.2, 0.45, ribbonRate * fp / (2.0 * PI));
  float ribbon = 0.5 + 0.5 * sin(r * 7.5 + 7.2 * fbmVal + 2.4 * csA.x - t * 1.2);
  ribbon = mix(RIBBON_MEAN, pow(clamp(ribbon, 0.0, 1.0), 1.55), ribbonKeep);
  float flicker = mix(0.0, 0.35 * sin(spiralB), lodKeep(gB * fp / (2.0 * PI) * 2.0));
  float flare = smoothstep(0.62, 0.94, n1 * 0.55 + n2 * 0.45) * (0.65 + flicker);
  return vec3(fbmVal, ribbon, flare);
}

vec4 evaluateDisk(vec3 p, float gShift, float rOuter, float t, float fp) {
  float r = length(p);
  float az = atan(p.z, p.x);

  // Differential rotation winds a pattern tighter without bound, so after a few minutes it is
  // finer than a pixel everywhere. Two copies half a period apart are each reset while their
  // weight is zero and blended with variance preserved, which keeps the shear bounded.
  float cycle = t / SHEAR_PERIOD;
  float phaseA = fract(cycle);
  float phaseB = fract(cycle + 0.5);
  float wA = 1.0 - abs(2.0 * phaseA - 1.0);
  float wB = 1.0 - wA;
  vec3 layerA = diskPattern(r, az, t, SHEAR_AGE + (phaseA - 0.5) * SHEAR_PERIOD, fp);
  vec3 layerB = diskPattern(r, az, t, SHEAR_AGE + (phaseB - 0.5) * SHEAR_PERIOD, fp);
  vec3 mean = vec3(0.5, RIBBON_MEAN, 0.0);
  vec3 pattern = mean + (wA * (layerA - mean) + wB * (layerB - mean)) * inversesqrt(wA * wA + wB * wB);
  float fbmVal = pattern.x;
  float ribbon = clamp(pattern.y, 0.0, 1.0);
  float flare = max(pattern.z, 0.0);

  float density = mix(0.14, 1.65, ribbon * (0.45 + 0.85 * fbmVal)) + flare * 1.15;
  float radialEnv = smoothstep(2.82, 3.35, r) * (1.0 - smoothstep(rOuter * 0.55, rOuter, r));
  float ntFactor = pow(max(1.0 - sqrt(2.72 / max(r, 2.75)), 0.04), 0.25);
  float T_emit = 5900.0 * pow(3.0 / max(r, 2.8), 0.70) * (0.76 + 0.38 * ntFactor);
  float T_obs = T_emit * gShift * (0.82 + 0.36 * ribbon + 0.22 * flare);

  float beam = pow(clamp(gShift, 0.20, 2.45), 4.0);
  vec3 emitCol = planckBlackbody(T_obs) * radialEnv * density * beam * (4.8 / sqrt(max(r, 2.5)));
  float opticalDepth = clamp(radialEnv * density * 0.68, 0.0, 0.90);
  return vec4(emitCol, opticalDepth);
}

// fp is the angular footprint of a pixel in radians. Stars narrower than a pixel are widened
// to it with their energy kept, and layers whose cells shrink below a pixel fade to their mean.
vec3 lensedStarfield(vec3 dir, float fp) {
  vec2 sph = vec2(atan(dir.z, dir.x), asin(clamp(dir.y, -1.0, 1.0)));
  // Azimuth cells narrow toward the poles, so the footprint covers more of them there.
  float stretch = 1.0 / max(cos(sph.y), 0.05);
  vec3 stars = vec3(0.0);
  for (int layer = 0; layer < 2; layer++) {
    float scale = layer == 0 ? 105.0 : 195.0;
    float sharp = layer == 0 ? 115.0 : 165.0;
    float thresh = layer == 0 ? 0.948 : 0.968;
    vec2 q = sph * scale + float(layer) * 37.0;
    vec2 id = floor(q);
    vec2 f = fract(q);
    vec2 h = bhHash22(id + float(layer) * 91.0);
    float h3 = bhHash12(id * 1.7 + float(layer) * 53.0);
    float mask = step(thresh, h3);
    vec2 d = f - mix(vec2(0.18), vec2(0.82), h);
    float cells = fp * scale * stretch;
    float sigma2 = 0.5 / sharp;
    float blur2 = sigma2 + 0.25 * cells * cells;
    float pt = exp(-dot(d, d) * 0.5 / blur2) * (sigma2 / blur2) * mask;
    vec3 starCol = planckBlackbody(mix(3400.0, 11500.0, h.x));
    float mag = mix(0.35, 2.4, pow(h.y, 2.1));
    float keep = 1.0 - smoothstep(0.15, 0.35, cells);
    // Mean brightness per unit area: hit rate * mean magnitude * Gaussian area.
    float average = (1.0 - thresh) * 1.01 * PI / sharp;
    stars += mix(vec3(average), starCol * pt * mag, keep);
  }
  float galLat = dir.y * 0.82 + dir.x * 0.45 - dir.z * 0.34;
  float band = exp(-galLat * galLat * 9.5);
  float dust = mix(0.5, vnoise(dir.xz * 4.2 + vec2(dir.y * 2.8, 1.2)), lodKeep(fp * 5.0)) * 0.65
    + mix(0.5, vnoise(dir.xz * 9.0 - vec2(dir.y * 4.5, 3.1)), lodKeep(fp * 10.0)) * 0.35;
  vec3 nebula = vec3(0.0025, 0.0035, 0.0068) + vec3(0.026, 0.020, 0.030) * band * dust * dust;
  return nebula + stars;
}

void main() {
  vec2 uv = (2.0 * gl_FragCoord.xy - uRes) / uRes.y;
  float rOuter = 10.5;
  float t = uTime * 1.15;

  float camAz = t * 0.16 + uCamera.x;
  float incl = clamp(0.22 + 0.075 * sin(t * 0.24) + uCamera.y, -1.28, 1.28);
  float roll = -0.18 + 0.06 * cos(t * 0.21);
  float cr = cos(roll), sr = sin(roll);
  vec2 framedUv = mat2(cr, -sr, sr, cr) * (uv - vec2(-0.10, -0.05));

  float camR = clamp(16.5 * max(uCamera.z, 0.4), 9.0, 32.0);
  vec3 radial = vec3(cos(incl) * sin(camAz), sin(incl), cos(incl) * cos(camAz));
  vec3 ro = camR * radial;
  vec3 wCam = normalize(-ro);
  vec3 uCam = normalize(cross(wCam, vec3(0.0, 1.0, 0.0)));
  vec3 vCam = cross(uCam, wCam);
  vec3 rd = normalize(framedUv.x * uCam + framedUv.y * vCam + 2.35 * wCam);

  vec3 side = rd - dot(rd, radial) * radial;
  float sine = length(side);
  side /= max(sine, 1e-8);

  float u0 = 1.0 / camR;
  float du0 = -dot(rd, radial) * u0 * sqrt(1.0 - u0) / max(sine, 1e-8);
  vec2 orbit = vec2(u0, du0);
  // (du/dphi)^2 + u^2 - u^3 = 1/b^2 is conserved, so the impact parameter b is known before
  // tracing and varies smoothly across the screen, unlike the traced escape/capture verdict.
  float impact = inversesqrt(max(du0 * du0 + u0 * u0 * (1.0 - u0), 1e-12));
  bool inward = du0 > 0.0;
  float crossing = mod(atan(-radial.y, side.y), PI);
  float phi = 0.0;

  vec4 hit1 = vec4(0.0);
  vec4 hit2 = vec4(0.0);
  int hitCount = 0;
  bool escaped = false;
  vec3 escapeDir = vec3(0.0);

  for (int i = 0; i < 96; i++) {
    float dPhi = orbit.x > 0.24 ? 0.062 : 0.135;
    vec2 next = nullOrbitStep(orbit, dPhi);

    if (phi + dPhi >= crossing) {
      float subStep = clamp(crossing - phi, 0.0, dPhi);
      vec2 atDisk = nullOrbitStep(orbit, subStep);
      if (atDisk.x > 1.0 / rOuter && atDisk.x < 1.0 / 2.82) {
        vec3 er = cos(crossing) * radial + sin(crossing) * side;
        vec3 ep = -sin(crossing) * radial + cos(crossing) * side;
        vec3 view = normalize(atDisk.y * er - atDisk.x * sqrt(max(1.0 - atDisk.x, 1e-5)) * ep);
        vec3 pos = er / atDisk.x;
        float r = length(pos);
        float vOrb = inversesqrt(max(2.0 * (r - 1.0), 0.1));
        vec3 tangent = vec3(-pos.z, 0.0, pos.x) / r;
        float gShift = sqrt(max((1.0 - 1.0 / r) * (1.0 - vOrb * vOrb), 1e-5))
          / max(1.0 - vOrb * dot(tangent, view), 0.08);
        if (hitCount == 0) {
          hit1 = vec4(pos.xz, gShift, 1.0);
          hitCount = 1;
        } else if (hitCount == 1) {
          hit2 = vec4(pos.xz, gShift, 1.0);
          hitCount = 2;
        }
      }
      crossing += PI;
    }

    if (next.x >= 0.995 || sine < 1e-7) {
      break;
    }
    if (next.x <= 0.0 && phi > 0.3) {
      float escPhi = phi + dPhi * orbit.x / max(orbit.x - next.x, 1e-6);
      escapeDir = normalize(cos(escPhi) * radial + sin(escPhi) * side);
      escaped = true;
      break;
    }
    orbit = next;
    phi += dPhi;
  }

  // Pixel footprints. Derivatives must be taken here, in uniform control flow; across an image
  // seam they come out large, which only fades detail to its mean where nothing is resolvable.
  float fp1 = max(length(dFdx(hit1.xy)), length(dFdy(hit1.xy)));
  float fp2 = max(length(dFdx(hit2.xy)), length(dFdy(hit2.xy)));
  float skyFp = max(length(dFdx(escapeDir)), length(dFdy(escapeDir)));
  float impactPx = max(length(vec2(dFdx(impact), dFdy(impact))), 1e-6);
  // Area coverage of the shadow edge: inward rays below the critical impact parameter fall in;
  // outward rays cannot, since the camera is always outside the photon sphere.
  float esc = inward ? clamp(0.5 + (impact - B_CRIT) / impactPx, 0.0, 1.0) : 1.0;
  // Exact periapsis of an escaping ray (largest root of r^3 - b^2 r + b^2 = 0). It drives the
  // photon ring, which is far thinner than a pixel and must be box-filtered, not point-sampled.
  float bEsc = max(impact, B_CRIT);
  float periapsis = inward ? 1.1547005 * bEsc * cos(acos(-B_CRIT / bEsc) / 3.0) : camR;
  float periapsisPx = length(vec2(dFdx(periapsis), dFdy(periapsis)));

  vec3 accum = vec3(0.0);
  float transmittance = 1.0;
  if (hit1.w > 0.5) {
    vec4 s1 = evaluateDisk(vec3(hit1.x, 0.0, hit1.y), hit1.z, rOuter, t, fp1);
    accum += s1.rgb;
    transmittance *= (1.0 - s1.a);
  }
  if (hit2.w > 0.5 && transmittance > 0.02) {
    vec4 s2 = evaluateDisk(vec3(hit2.x, 0.0, hit2.y), hit2.z, rOuter, t, fp2);
    accum += transmittance * s2.rgb;
    transmittance *= (1.0 - s2.a);
  }
  float ring = boxExpPeak(periapsis, 1.505, 1.0 / 38.0, periapsisPx) * esc;
  accum += planckBlackbody(5800.0) * ring * 0.65 * transmittance;

  // Rays just outside the shadow can orbit past the step budget; they get the sky's mean.
  vec3 sky = escaped ? lensedStarfield(escapeDir, skyFp) : SKY_MEAN;
  vec3 dark = linearToSrgbExact(agxTonemap((accum + transmittance * esc * sky) * 1.18));

  float diskLum = dot(accum, vec3(0.2126, 0.7152, 0.0722));
  vec3 plateGround = mix(vec3(0.95, 0.94, 0.91), vec3(0.88, 0.89, 0.91), clamp(length(uv) * 0.45, 0.0, 1.0));
  vec3 light = mix(plateGround, vec3(0.045, 0.05, 0.065), (1.0 - esc) * transmittance);
  vec3 coronaWarm = linearToSrgbExact(agxTonemap(accum * 1.32));
  float coronaMask = clamp(1.0 - exp(-diskLum * 1.55), 0.0, 1.0);
  light = mix(light, mix(vec3(0.26, 0.17, 0.11), coronaWarm, 0.78), coronaMask);

  emit(light, dark);
}`


// Prismatic silk caustics: flowing domain-warped optical ribbons crossed by crisp fluted
// contour ribs and glowing caustic crests, engineered to give curved glass bevels rich
// high-contrast filaments to bend and disperse in both light and dark modes.
const PRISM = `${PRELUDE}
void main() {
  vec2 uv = gl_FragCoord.xy / uRes;
  vec2 p = (gl_FragCoord.xy - 0.5 * uRes) / uRes.y;
  float t = uTime * 0.16;

  // Domain-warped optical coordinate field.
  vec2 q = p * 1.45;
  q += 0.34 * vec2(
    sin(q.y * 2.1 + t * 1.15) + 0.5 * cos(q.x * 1.7 - t * 0.8),
    cos(q.x * 2.3 - t * 0.95) + 0.5 * sin(q.y * 1.9 + t * 0.7)
  );
  vec2 r = q + 0.24 * vec2(
    sin(q.y * 3.4 - t * 1.3 + 1.2),
    cos(q.x * 3.1 + t * 1.1 + 2.4)
  );

  // Coupled interference waves forming broad silk ribbons and sharp caustic ridges.
  float w1 = sin(r.x * 2.2 + r.y * 1.6 + t * 0.7);
  float w2 = sin(r.x * 1.3 - r.y * 2.7 - t * 0.55 + 1.4);
  float w3 = cos(length(r) * 3.1 - t * 0.9 + w1 * 0.8);

  float band = 0.5 + 0.5 * sin(w1 * 1.6 + w2 * 1.2 + 0.4 * w3);
  float causticA = exp(-abs(w1 + 0.45 * w2) * 5.2);
  float causticB = exp(-abs(w2 - 0.55 * w3) * 6.5);

  // Fine anti-aliased fluted optical ribs running across the silk ribbons.
  float phase = (w1 * 1.8 - w2 * 1.4 + r.y * 1.1) * 9.0;
  float ribDist = abs(fract(phase) - 0.5);
  float ribLine = smoothstep(0.5 - 1.6 * fwidth(phase), 0.5, ribDist);

  // Dark mode: deep obsidian-indigo ground swept by ultramarine, cyan, coral-vermilion, and gold.
  vec3 bgD = mix(vec3(0.024, 0.031, 0.059), vec3(0.045, 0.062, 0.118), uv.y);
  vec3 cBlueD = vec3(0.14, 0.30, 0.96);
  vec3 cCyanD = vec3(0.04, 0.78, 0.84);
  vec3 cCoralD = vec3(0.96, 0.27, 0.16);
  vec3 cGoldD = vec3(0.97, 0.71, 0.22);

  vec3 silkD = mix(cBlueD, cCyanD, smoothstep(0.15, 0.55, band));
  silkD = mix(silkD, cCoralD, smoothstep(0.48, 0.82, band));
  silkD = mix(silkD, cGoldD, smoothstep(0.76, 0.98, band));

  float bodyD = smoothstep(-0.35, 0.85, w1 * 0.6 + w3 * 0.4);
  vec3 dark = mix(bgD, silkD * 0.78, 0.28 + 0.68 * bodyD);
  dark += cCyanD * causticA * 0.46;
  dark += vec3(1.0, 0.84, 0.62) * causticB * 0.42;
  dark += vec3(0.82, 0.92, 1.0) * pow(causticA * causticB, 0.6) * 0.45;
  dark = mix(dark, dark * 0.72 + vec3(0.06, 0.09, 0.15), ribLine * 0.45);

  // Light mode: warm pearl ground under clear aqua, cerulean, violet, coral and gold silk. Hues
  // are ordered around the wheel so neighbouring bands never blend through grey, and ribs
  // darken the local silk instead of overlaying ink so they stay crisp without dulling it.
  vec3 bgL = mix(vec3(0.995, 0.985, 0.97), vec3(0.955, 0.965, 0.99), uv.y);
  vec3 cAquaL = vec3(0.16, 0.76, 0.78);
  vec3 cBlueL = vec3(0.22, 0.48, 0.98);
  vec3 cVioletL = vec3(0.55, 0.40, 0.96);
  vec3 cCoralL = vec3(0.99, 0.42, 0.36);
  vec3 cGoldL = vec3(1.0, 0.74, 0.30);

  vec3 silkL = mix(cAquaL, cBlueL, smoothstep(0.12, 0.40, band));
  silkL = mix(silkL, cVioletL, smoothstep(0.38, 0.62, band));
  silkL = mix(silkL, cCoralL, smoothstep(0.64, 0.86, band));
  silkL = mix(silkL, cGoldL, smoothstep(0.90, 1.0, band));

  float bodyL = smoothstep(-0.25, 0.9, w1 * 0.55 + w3 * 0.45);
  vec3 light = mix(bgL, silkL, 0.16 + 0.62 * bodyL);
  light = mix(light, vec3(1.0), causticA * 0.55);
  light = mix(light, vec3(1.0, 0.86, 0.62), causticB * 0.40);
  light *= mix(vec3(1.0), vec3(0.80, 0.83, 0.90), ribLine);

  emit(light, dark);
}`

// Tilted folds, each filling below a slow sum-of-sines ridge with a sheen, a hairline crest, a
// cast shadow and faint pleats parallel to the ridge.
const FOLDS = `${PRELUDE}
const vec3 FL[${WALLPAPER_FOLD_COUNT}] = ${glslVec3Array(WALLPAPER_PALETTES.light)};
const vec3 FD[${WALLPAPER_FOLD_COUNT}] = ${glslVec3Array(WALLPAPER_PALETTES.dark)};

float ridge(float fk, float x, float t) {
  return 1.0 - fk * 0.125
    + 0.062 * sin(x * 1.55 + t * 0.23 + fk * 1.9)
    + 0.030 * sin(x * 3.30 - t * 0.31 + fk * 0.7)
    + 0.012 * sin(x * 7.10 + t * 0.47 + fk * 2.6);
}

void main() {
  vec2 uv = gl_FragCoord.xy / uRes;
  vec2 p = vec2((uv.x - 0.5) * uRes.x / uRes.y, uv.y - 0.5);
  float c = cos(-0.32), s = sin(-0.32);
  p = vec2(c * p.x - s * p.y, s * p.x + c * p.y) + vec2(0.0, 0.5);

  vec3 light = FL[0] * (0.94 + 0.08 * uv.y);
  vec3 dark = FD[0] * (0.94 + 0.08 * uv.y);
  for (int k = 1; k < ${WALLPAPER_FOLD_COUNT}; k++) {
    float d = p.y - ridge(float(k), p.x, uTime);
    float aa = fwidth(d) * 0.75;
    float shadow = 1.0 - 0.3 * exp(-max(d, 0.0) / 0.05) * step(0.0, d);
    light *= shadow;
    dark *= shadow;
    float inside = 1.0 - smoothstep(-aa, aa, d);
    float depth = clamp(-d / 0.32, 0.0, 1.0);
    float phase = -d * 190.0;
    float pleat = smoothstep(1.0 - fwidth(phase) * 0.35 - 0.06, 1.0, cos(phase));
    float shade = 1.0 - 0.14 * pleat * (1.0 - 0.6 * depth);
    float crest = 0.16 * exp(-abs(d) / 0.0045);
    vec3 fl = mix(FL[k] * 1.12 + 0.03, FL[k] * 0.8, depth) * shade + crest;
    vec3 fd = mix(FD[k] * 1.12 + 0.03, FD[k] * 0.8, depth) * shade + crest;
    light = mix(light, fl, inside);
    dark = mix(dark, fd, inside);
  }
  emit(light, dark);
}`

// Metaballs drifting on Lissajous paths. The iso-edge is anti-aliased but hard, with a bright
// sessile line just inside it: the closest thing in the set to liquid under glass.
const LAVA = `${PRELUDE}
void main() {
  vec2 uv = gl_FragCoord.xy / uRes;
  float ar = uRes.x / uRes.y;
  vec2 p = (gl_FragCoord.xy - 0.5 * uRes) / uRes.y;
  float t = uTime * 0.18;
  float field = 0.0;
  for (int i = 0; i < 8; i++) {
    float fi = float(i);
    vec2 c = vec2(sin(t * (0.37 + 0.06 * fi) + fi * 2.4) * (0.5 * ar - 0.1),
                  sin(t * (0.29 + 0.05 * fi) + fi * 1.1 + 1.6) * 0.36);
    float r = 0.085 + 0.045 * fract(sin(fi * 12.9898) * 43758.5453);
    vec2 d = p - c;
    field += r * r / max(dot(d, d), 1e-5);
  }
  float aa = fwidth(field) * 1.1;
  float inside = smoothstep(1.0 - aa, 1.0 + aa, field);
  float core = clamp((field - 1.0) * 0.5, 0.0, 1.0);
  float rim = (1.0 - smoothstep(1.0, 1.08, field)) * inside;
  float halo = (1.0 - inside) * smoothstep(0.35, 1.0, field);

  vec3 bgL = mix(vec3(0.96, 0.96, 0.95), vec3(0.89, 0.91, 0.93), uv.y);
  vec3 blobL = mix(vec3(0.14, 0.18, 0.24), vec3(0.06, 0.08, 0.11), core) + rim * 0.26;
  vec3 light = mix(bgL - halo * 0.05, blobL, inside);

  vec3 bgD = mix(vec3(0.039, 0.043, 0.055), vec3(0.065, 0.075, 0.10), uv.y);
  vec3 blobD = mix(vec3(0.96, 0.34, 0.20), vec3(0.95, 0.68, 0.22), core) + rim * 0.26;
  vec3 dark = mix(bgD + halo * blobD * 0.28, blobD, inside);
  emit(light, dark);
}`

// Rings spreading from drifting drops, terraced like a contour map: each step is a soft colour
// shift with a fine rule on its edge, so the glass has crisp lines to bend without the rings
// turning into op-art.
const CONTOURS = `${PRELUDE}
void main() {
  vec2 p = (gl_FragCoord.xy - 0.5 * uRes) / uRes.y;
  float t = uTime * 0.25;
  vec2 drops[3] = vec2[3](
    vec2(-0.45 + 0.10 * sin(t * 0.7), 0.18 + 0.08 * cos(t * 0.5)),
    vec2(0.40 + 0.08 * cos(t * 0.6), -0.20 + 0.10 * sin(t * 0.8)),
    vec2(0.05 * sin(t * 0.4), 0.42 + 0.05 * cos(t * 0.9)));
  float h = 0.55 * p.y + 0.25 * fbm(p * 1.6 + t * 0.2);
  for (int i = 0; i < 3; i++) {
    float d = length(p - drops[i]);
    h += 0.16 * cos(d * 22.0 - t * 2.4 - float(i) * 2.0) * exp(-d * 2.2);
  }
  float q = h * 7.0;
  float level = clamp((floor(q) + 4.0) / 9.0, 0.0, 1.0);
  float edge = abs(fract(q) - 0.5);
  // fract(q) wraps at each terrace edge, where the distance from the band centre reaches 0.5.
  float rule = smoothstep(0.5 - 1.5 * fwidth(q), 0.5, edge);

  vec3 light = mix(vec3(0.96, 0.96, 0.95), vec3(0.22, 0.27, 0.34), level);
  light = mix(light, vec3(0.84, 0.20, 0.09), rule * 0.65);
  vec3 dark = mix(vec3(0.039, 0.043, 0.055), vec3(0.20, 0.26, 0.36), level);
  dark = mix(dark, vec3(0.98, 0.36, 0.22), rule * 0.88);
  emit(light, dark);
}`

// Curtains with a sharp lower hem and fine vertical rays: dawn by day, a starry night by dark.
const AURORA = `${PRELUDE}
void main() {
  vec2 uv = gl_FragCoord.xy / uRes;
  vec2 p = gl_FragCoord.xy / uRes.y;
  float t = uTime * 0.06;
  vec3 light = mix(vec3(0.96, 0.95, 0.93), vec3(0.86, 0.89, 0.94), uv.y);
  vec3 dark = mix(vec3(0.039, 0.043, 0.055), vec3(0.02, 0.025, 0.035), uv.y);
  for (int i = 0; i < 3; i++) {
    float fi = float(i);
    float x = p.x * (0.9 + 0.3 * fi) + fi * 5.0;
    float center = 0.40 + 0.15 * fi + 0.25 * (fbm(vec2(x * 0.7, t + fi * 2.0)) - 0.5);
    float dy = uv.y - center;
    float curtain = dy < 0.0 ? exp(dy * 30.0) : exp(-dy * 4.5);
    float rays = 0.4 + 0.6 * fbm(vec2(x * 16.0, t * 1.5 + fi * 4.0));
    float g = curtain * rays;
    vec3 tint = fi < 0.5 ? vec3(0.08, 0.64, 0.50) : (fi < 1.5 ? vec3(0.24, 0.52, 0.92) : vec3(0.92, 0.34, 0.22));
    light = mix(light, tint * 0.9, min(1.0, g * 0.76));
    dark += tint * g * 0.78;
  }
  float star = step(0.9975, hash12(floor(gl_FragCoord.xy / 2.0)));
  dark += star * uv.y * (0.55 + 0.35 * sin(uTime * 1.7 + hash12(floor(gl_FragCoord.xy)) * 40.0));
  emit(light, dark);
}`

// Out-of-focus highlights drifting up in depth layers. Each disk has the brighter rim a real
// lens gives its bokeh, which doubles as a crisp edge for the glass to bend.
const BOKEH = `${PRELUDE}
void main() {
  vec2 uv = gl_FragCoord.xy / uRes;
  vec2 p = gl_FragCoord.xy / uRes.y;
  float t = uTime * 0.05;
  vec3 light = mix(vec3(0.96, 0.96, 0.95), vec3(0.88, 0.90, 0.92), uv.y);
  vec3 dark = mix(vec3(0.039, 0.043, 0.055), vec3(0.02, 0.025, 0.035), uv.y);
  for (int l = 0; l < 4; l++) {
    float fl = float(l);
    float near = 1.0 - fl / 4.0;
    vec2 q = p * (3.0 + fl * 1.6) + vec2(t * 0.3 * (1.0 + fl * 0.4), -t * (0.8 + 0.4 * fl)) + fl * 11.0;
    vec2 cell = floor(q);
    vec2 f = fract(q) - 0.5;
    float h = hash12(cell + fl * 31.0);
    // Offset plus radius stays inside the cell so no disk is clipped at a cell border.
    vec2 off = (vec2(hash12(cell + 5.0), hash12(cell + 9.0)) - 0.5) * 0.3;
    float r = 0.13 + 0.13 * hash12(cell + 2.0);
    float d = length(f - off);
    float aa = fwidth(d) * 1.5;
    float disk = step(h, 0.5) * smoothstep(r + aa, r - aa, d);
    float ring = disk * smoothstep(r - 0.035, r, d);
    vec3 tone = hash12(cell + 7.0) > 0.45 ? vec3(0.08, 0.64, 0.52) : vec3(0.94, 0.34, 0.20);
    light = mix(light, mix(tone, vec3(1.0), 0.34), disk * (0.24 + 0.2 * near) + ring * 0.25);
    dark += tone * (disk * 0.32 + ring * 0.42) * near;
  }
  emit(light, dark);
}`

// Soft color fields drifting into one another, warped by noise. Deliberately smooth: it shows
// how little a lens has to bend when the backdrop has no edges.
const MESH = `${PRELUDE}
const vec3 ML[5] = vec3[5](vec3(0.96, 0.96, 0.95), vec3(0.84, 0.88, 0.92), vec3(0.76, 0.89, 0.85), vec3(0.92, 0.88, 0.86), vec3(0.96, 0.82, 0.76));
const vec3 MD[5] = vec3[5](vec3(0.04, 0.045, 0.06), vec3(0.10, 0.13, 0.18), vec3(0.04, 0.18, 0.16), vec3(0.05, 0.06, 0.09), vec3(0.54, 0.16, 0.10));
void main() {
  float ar = uRes.x / uRes.y;
  vec2 p = gl_FragCoord.xy / uRes.y;
  float t = uTime * 0.1;
  vec2 q = p + 0.3 * vec2(fbm(p * 1.3 + t), fbm(p * 1.3 - t + 4.2)) - 0.15;
  vec3 light = vec3(0.0);
  vec3 dark = vec3(0.0);
  float total = 0.0;
  for (int i = 0; i < 5; i++) {
    float fi = float(i);
    vec2 c = vec2(0.5 * ar, 0.5) + vec2(cos(t * (0.6 + 0.15 * fi) + fi * 1.9) * 0.45 * ar,
                                        sin(t * (0.8 + 0.12 * fi) + fi * 2.7) * 0.4);
    float w = 1.0 / (pow(length(q - c), 2.2) + 0.02);
    light += w * ML[i];
    dark += w * MD[i];
    total += w;
  }
  float sheen = 0.95 + 0.08 * fbm(p * 2.2 - t);
  emit(light / total * sheen, dark / total * sheen);
}`

export const WALLPAPER_FRAGMENT_SHADERS: Readonly<Record<WallpaperScene, string>> = {
  chladni: CHLADNI,
  blackhole: BLACKHOLE,
  prism: PRISM,
  folds: FOLDS,
  lava: LAVA,
  contours: CONTOURS,
  aurora: AURORA,
  bokeh: BOKEH,
  mesh: MESH,
}

/** Hard-stop CSS approximation shown before the first frame and kept without WebGL2. */
export function wallpaperFallbackCss(theme: ThemeMode): string {
  const colors = WALLPAPER_PALETTES[theme]
  const step = 100 / colors.length
  const stops = colors.map((c, i) => `${c} ${i * step}% ${(i + 1) * step}%`).join(', ')
  return `linear-gradient(170deg, ${stops})`
}
