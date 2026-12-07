import { COCKPIT, DRS_ANGLE, DRS_PIVOT, FRONT_AXLE_X, FRONT_TRACK_HALF, FRONT_TYRE_WIDTH, REAR_AXLE_X, REAR_TRACK_HALF, REAR_TYRE_WIDTH } from './carMesh';
import { LIVERIES, LIVERY_VEC4S } from './liveries';
import { Material, Paint } from './mesh';

/**
 * GLSL for the 3D view. Every lit program shares one uniform block, `Frame`, filled once per
 * pass (std140 layout, 56 floats):
 *
 *   uViewProjection   camera (or, in the shadow pass, sun) view-projection
 *   uShadowMatrix     world → shadow-map texture coordinates and depth
 *   uEye              xyz camera position, w unused
 *   uSunDir           xyz unit vector towards the sun, w 1 when shadows are on
 *   uSunColor         rgb sun irradiance (linear), w exposure
 *   uSkyZenith        rgb sky overhead (linear), w fog density (1/m)
 *   uSkyHorizon       rgb sky at the horizon (linear), w unused
 *   uGround           rgb light bounced off the ground (linear), w shadow-map texel size (m)
 *
 * Colours are authored as they should look on screen (sRGB) and linearised in the shader; all
 * lighting happens in linear light, then a filmic curve (ACES) maps it to the display.
 */
export const FRAME_FLOATS = 56;
export const SHADOW_SIZE = 2048;

const FRAME = `
layout(std140) uniform Frame {
  mat4 uViewProjection;
  mat4 uShadowMatrix;
  vec4 uEye;
  vec4 uSunDir;
  vec4 uSunColor;
  vec4 uSkyZenith;
  vec4 uSkyHorizon;
  vec4 uGround;
};`;

const f = (v: number) => v.toFixed(5);

/** Sky, fog colour and the display transform, shared by the sky and every lit surface. */
const ATMOSPHERE = `
const float PI = 3.14159265;

vec3 sky(vec3 d) {
  float up = clamp(d.y, 0.0, 1.0);
  vec3 c = mix(uSkyHorizon.rgb, uSkyZenith.rgb, pow(up, 0.5));
  // Below the horizon (seen only from high up, or in reflections) the haze turns to ground.
  c = mix(c, uGround.rgb * 1.6 + uSkyHorizon.rgb * 0.25, smoothstep(0.0, -0.35, d.y));
  float mu = max(dot(d, uSunDir.xyz), 0.0);
  c += uSunColor.rgb * (0.02 * pow(mu, 4.0) + 0.05 * pow(mu, 32.0) + 0.3 * pow(mu, 600.0));
  return c;
}

/** Colour of the air between the eye and something in direction d: the sky near the horizon. */
vec3 haze(vec3 d) {
  return sky(normalize(vec3(d.x, max(d.y, 0.0) * 0.4 + 0.015, d.z)));
}

vec3 acesFitted(vec3 c) {
  const mat3 inputMat = mat3(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777);
  const mat3 outputMat = mat3(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602);
  c = inputMat * c;
  c = (c * (c + 0.0245786) - 0.000090537) / (c * (0.983729 * c + 0.4329510) + 0.238081);
  return clamp(outputMat * c, 0.0, 1.0);
}

vec3 toDisplay(vec3 c) {
  c = acesFitted(c * uSunColor.w);
  vec3 srgb = mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
  // A little dither keeps the sky gradient from banding.
  float n = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
  return srgb + (n - 0.5) / 255.0;
}`;

/** Periodic value noise: world positions are wrapped first, so precision holds kilometres out. */
const NOISE = `
float hash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float noise(vec2 p, float period) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  vec2 j = mod(i + 1.0, period);
  i = mod(i, period);
  return mix(mix(hash(i), hash(vec2(j.x, i.y)), u.x), mix(hash(vec2(i.x, j.y)), hash(j), u.x), u.y);
}

/** Noise at a given number of cells per metre, faded out where a pixel covers several cells. */
float detail(vec2 q, float scale) {
  float fade = 1.0 - smoothstep(0.25, 0.9, fwidth(q.x * scale) + fwidth(q.y * scale));
  return (noise(q * scale, 512.0 * scale) - 0.5) * fade;
}`;

const SHADOW = `
uniform highp sampler2DShadow uShadowMap;

/**
 * Sun visibility: four taps, each a hardware-filtered 2 × 2 comparison, so the shadow edge is a
 * smooth ramp about three texels wide for under half the cost of a 3 × 3 kernel. It fades out
 * towards the edge of the map. The lookup is pushed off the surface along its normal, further
 * where the light grazes it, which is where a depth map would otherwise shadow a surface with
 * itself (acne).
 */
float sunShadow(vec3 world, vec3 n) {
  if (uSunDir.w < 0.5) return 1.0;
  float grazing = 1.0 - clamp(dot(n, uSunDir.xyz), 0.0, 1.0);
  vec4 s = uShadowMatrix * vec4(world + n * uGround.w * (1.0 + 2.5 * grazing), 1.0);
  vec3 c = s.xyz;
  if (c.x <= 0.0 || c.x >= 1.0 || c.y <= 0.0 || c.y >= 1.0 || c.z >= 1.0) return 1.0;
  float texel = 1.0 / ${f(SHADOW_SIZE)};
  float z = c.z - 0.00015;
  float o = texel * 0.75;
  float sum = texture(uShadowMap, vec3(c.xy + vec2(-o, -o), z)) + texture(uShadowMap, vec3(c.xy + vec2(o, -o), z)) +
    texture(uShadowMap, vec3(c.xy + vec2(-o, o), z)) + texture(uShadowMap, vec3(c.xy + vec2(o, o), z));
  vec2 edge = abs(c.xy * 2.0 - 1.0);
  return mix(sum * 0.25, 1.0, smoothstep(0.8, 1.0, max(edge.x, edge.y)));
}`;

const LIT_VERTEX = (instanced: boolean) => `#version 300 es
${instanced ? '#define INSTANCED' : ''}
${FRAME}
layout(location = 0) in vec3 aPosition;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec4 aColor;
layout(location = 3) in vec2 aMaterial;
#ifdef INSTANCED
layout(location = 4) in vec4 aModel0;
layout(location = 5) in vec4 aModel1;
layout(location = 6) in vec4 aModel2;
layout(location = 7) in vec4 aModel3;
layout(location = 8) in vec4 aState;
#endif
out vec3 vWorld;
out vec3 vNormal;
out vec3 vLocal;
out vec4 vColor;
// The paint slot is an id, not a quantity: never blend it between vertices.
flat out int vPaint;
flat out vec2 vMaterial;
flat out vec4 vState;
void main() {
  vec3 p = aPosition;
  vec3 n = aNormal;
#ifdef INSTANCED
  // The DRS flap turns about its pivot as the slot opens (state.y, 0 closed to 1 open).
  if (aMaterial.y > ${f(0.5)} && aState.y > 0.0) {
    float a = aState.y * ${f(DRS_ANGLE)};
    float c = cos(a);
    float s = sin(a);
    vec2 pivot = vec2(${f(DRS_PIVOT[0])}, ${f(DRS_PIVOT[1])});
    vec2 d = p.xy - pivot;
    p.xy = pivot + vec2(c * d.x - s * d.y, s * d.x + c * d.y);
    n.xy = vec2(c * n.x - s * n.y, s * n.x + c * n.y);
  }
  mat4 model = mat4(aModel0, aModel1, aModel2, aModel3);
  vec4 world = model * vec4(p, 1.0);
  n = mat3(model) * n;
  vState = aState;
#else
  vec4 world = vec4(p, 1.0);
  vState = vec4(0.0);
#endif
  vWorld = world.xyz;
  vNormal = n;
  vLocal = p;
  vColor = aColor;
  vPaint = int(aColor.a * 255.0 + 0.5);
  vMaterial = aMaterial;
  gl_Position = uViewProjection * world;
}`;

export const SCENE_VERTEX = LIT_VERTEX(false);
export const INSTANCED_VERTEX = LIT_VERTEX(true);

/**
 * Scenery props (trees, rocks, boats) drawn instanced from a compact record: position and yaw
 * (location 4), then width and height scale, brightness and warmth (location 5). Normals are
 * corrected for the uneven scale; the tint gives every tree its own shade of green.
 */
export const PROP_VERTEX = `#version 300 es
${FRAME}
layout(location = 0) in vec3 aPosition;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec4 aColor;
layout(location = 3) in vec2 aMaterial;
layout(location = 4) in vec4 aPlace;
layout(location = 5) in vec4 aShape;
out vec3 vWorld;
out vec3 vNormal;
out vec3 vLocal;
out vec4 vColor;
flat out int vPaint;
flat out vec2 vMaterial;
flat out vec4 vState;
void main() {
  float c = cos(aPlace.w);
  float s = sin(aPlace.w);
  vec3 p = aPosition * vec3(aShape.x, aShape.y, aShape.x);
  vec3 world = vec3(c * p.x - s * p.z, p.y, s * p.x + c * p.z) + aPlace.xyz;
  vec3 n = aNormal / vec3(aShape.x, aShape.y, aShape.x);
  vNormal = vec3(c * n.x - s * n.z, n.y, s * n.x + c * n.z);
  vWorld = world;
  vLocal = aPosition;
  vec3 tint = vec3(1.0 + aShape.w * 0.1, 1.0, 1.0 - aShape.w * 0.12) * aShape.z;
  vColor = vec4(clamp(aColor.rgb * tint, 0.0, 1.0), aColor.a);
  vPaint = int(aColor.a * 255.0 + 0.5);
  vMaterial = aMaterial;
  vState = vec4(0.0);
  gl_Position = uViewProjection * vec4(world, 1.0);
}`;

export const DEPTH_FRAGMENT = `#version 300 es
precision mediump float;
void main() {}`;

export const SKY_VERTEX = `#version 300 es
out vec2 vNdc;
void main() {
  vNdc = vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0);
  gl_Position = vec4(vNdc, 1.0, 1.0);
}`;

export const SKY_FRAGMENT = `#version 300 es
precision highp float;
${FRAME}
uniform vec3 uRight;
uniform vec3 uUp;
uniform vec3 uForward;
in vec2 vNdc;
out vec4 outColor;
${ATMOSPHERE}
void main() {
  vec3 d = normalize(uForward + vNdc.x * uRight + vNdc.y * uUp);
  vec3 c = sky(d);
  float mu = dot(d, uSunDir.xyz);
  c += uSunColor.rgb * 30.0 * smoothstep(0.99985, 0.99993, mu);
  outColor = vec4(toDisplay(c), 1.0);
}`;

export const LINE_VERTEX = `#version 300 es
layout(location = 0) in vec3 aPosition;
uniform mat4 uViewProjection;
void main() { gl_Position = uViewProjection * vec4(aPosition, 1.0); }`;

export const LINE_FRAGMENT = `#version 300 es
precision mediump float;
uniform vec4 uColor;
out vec4 outColor;
void main() { outColor = uColor; }`;

/** The ids from mesh.ts, as GLSL constants, so the two can never drift apart. */
const DEFINES = [
  ...Object.entries(Material).map(([name, id]) => `#define MAT_${name.toUpperCase()} ${id}`),
  ...Object.entries(Paint).map(([name, id]) => `#define PAINT_${name.toUpperCase()} ${id}`),
].join('\n');

/** Bodywork colour: which livery slot paints the point p (car frame) of a body-paint vertex. */
const LIVERY = `
uniform vec4 uLivery[${LIVERIES.length * LIVERY_VEC4S}];

/** -1 is the black cockpit interior, 0 bare carbon, 1 to 3 the livery colours. */
float bodySlot(vec3 p, int base) {
  if (p.x > ${f(COCKPIT.rear)} && p.x < ${f(COCKPIT.front)} && abs(p.z) < ${f(COCKPIT.halfWidth)} && p.y < ${f(COCKPIT.rim)}) return -1.0;
  if (p.y < 0.075) return 0.0;
  vec4 a = uLivery[base + 3];
  vec4 b = uLivery[base + 4];
  // The lines sweep down towards the floor ahead of the sidepods, as real liveries do.
  float sweep = max(p.x - 0.9, 0.0) * 0.5;
  float slot = 1.0;
  if (p.y < a.x + a.y * p.x - sweep) slot = b.z;
  if (abs(p.y - (a.z + a.w * p.x - sweep)) < b.x && p.x > -2.0) slot = b.w;
  if (p.x > 2.62) slot = b.y;
  return slot;
}

float paintSlot(int paint, int base, vec3 p) {
  if (paint <= PAINT_DETAIL) return float(paint);
  if (paint == PAINT_BODY) return bodySlot(p, base);
  vec4 parts = uLivery[base + 5];
  if (paint == PAINT_WING) return parts.x;
  if (paint == PAINT_ENDPLATE) return parts.y;
  return parts.z;
}`;

const LIGHTING = `
vec3 lin(vec3 c) { return pow(c, vec3(2.2)); }

/** Sun highlight: GGX distribution, Smith visibility, Schlick Fresnel. */
vec3 sunSpecular(vec3 n, vec3 V, vec3 L, float rough, vec3 F0) {
  vec3 H = normalize(L + V);
  float NdotL = max(dot(n, L), 0.0);
  float NdotV = max(dot(n, V), 1e-3);
  float NdotH = max(dot(n, H), 0.0);
  float a = max(rough * rough, 0.003);
  float a2 = a * a;
  float d = NdotH * NdotH * (a2 - 1.0) + 1.0;
  float D = a2 / (PI * d * d);
  float k = a * 0.5;
  float vis = 0.25 / ((NdotL * (1.0 - k) + k) * (NdotV * (1.0 - k) + k));
  vec3 F = F0 + (1.0 - F0) * pow(1.0 - max(dot(H, V), 0.0), 5.0);
  return min(D * vis * NdotL * PI, 60.0) * F;
}`;

const LIT_FRAGMENT = (kind: 'SCENE' | 'BODY' | 'WHEEL') => `#version 300 es
precision highp float;
#define ${kind}
${DEFINES}
${FRAME}
in vec3 vWorld;
in vec3 vNormal;
in vec3 vLocal;
in vec4 vColor;
flat in int vPaint;
flat in vec2 vMaterial;
flat in vec4 vState;
out vec4 outColor;
${ATMOSPHERE}
${NOISE}
${SHADOW}
${LIGHTING}
#ifdef BODY
${LIVERY}
#endif

void main() {
  int paint = vPaint;
  int material = int(vMaterial.x + 0.5);
  vec3 albedo = lin(vColor.rgb);
  float rough = 0.85;
  float f0 = 0.04;
  float metal = 0.0;
  float coat = 0.0;
  float ao = 1.0;
  float wrap = 0.0;
  float alpha = 1.0;
  vec3 emit = vec3(0.0);
  vec3 n = normalize(vNormal);
  vec3 V = normalize(uEye.xyz - vWorld);
  if (dot(n, V) < 0.0) n = -n;

#ifdef BODY
  if (paint != PAINT_FIXED) {
    int base = int(vState.x + 0.5) * ${LIVERY_VEC4S};
    float slot = paintSlot(paint, base, vLocal);
    if (slot < -0.5) {
      albedo = vec3(0.004);
      material = MAT_MATTE;
    } else if (slot < 0.5) {
      albedo = lin(vec3(0.085, 0.085, 0.095));
      material = MAT_CARBON;
    } else {
      albedo = lin(uLivery[base + int(slot) - 1].rgb);
    }
  }
  // Skylight reaches the flanks and the floor less than the top of the car.
  ao = mix(0.4, 1.0, smoothstep(0.02, 0.5, vLocal.y));
#endif
#ifdef WHEEL
  if (paint == PAINT_COMPOUND) albedo = lin(vState.x < 0.5 ? vec3(0.86, 0.1, 0.1) : vState.x < 1.5 ? vec3(0.96, 0.8, 0.1) : vec3(0.92));
  ao = mix(0.5, 1.0, smoothstep(-0.2, 0.15, vLocal.z));
#endif

  if (material == MAT_PAINT) {
    rough = 0.3;
    coat = 1.0;
  } else if (material == MAT_CARBON) {
    vec2 w = (vLocal.xz + vLocal.yy) * 160.0;
    float fade = 1.0 - smoothstep(0.3, 0.8, fwidth(w.x) + fwidth(w.y));
    float weave = step(0.5, fract((floor(w.x) + floor(w.y)) * 0.5));
    albedo *= 1.0 + (weave - 0.5) * 0.5 * fade;
    rough = 0.35;
    coat = 0.8;
  } else if (material == MAT_RUBBER) {
    rough = 0.88;
    f0 = 0.035;
  } else if (material == MAT_METAL) {
    metal = 1.0;
    rough = 0.3;
  } else if (material == MAT_GLASS) {
    rough = 0.05;
    f0 = 0.06;
  } else if (material == MAT_LIGHT) {
    emit = albedo * 2.2;
    albedo *= 0.2;
  } else if (material == MAT_RIM) {
    // Ten spokes, a lip and a hub; the gaps show the brake disc. Spokes blur into a disc with
    // speed (state.w) and the disc glows with brake heat (state.y).
    float r = length(vLocal.xy);
    float spokes = smoothstep(0.35, 0.6, 0.5 + 0.5 * cos(atan(vLocal.y, vLocal.x) * 10.0));
    float solid = max(spokes, max(smoothstep(0.19, 0.196, r), 1.0 - smoothstep(0.055, 0.06, r)));
    solid = mix(solid, 0.62, vState.w);
    albedo = mix(vec3(0.006), albedo, solid);
    emit = (1.0 - solid) * vState.y * vState.y * vec3(2.6, 0.55, 0.08);
    metal = 0.5 * solid;
    rough = 0.35;
  } else if (material == MAT_GRASS) {
    vec2 q = mod(vWorld.xz, 512.0);
    albedo *= 1.0 + 0.32 * (noise(q * 0.25, 128.0) - 0.5) + 0.2 * detail(q, 1.5) + 0.22 * detail(q, 9.0);
    rough = 0.95;
    f0 = 0.02;
  } else if (material == MAT_ASPHALT) {
    // Aggregate: a fine salt-and-pepper grain over faint, larger patches of wear.
    vec2 q = mod(vWorld.xz, 512.0);
    float grain = 1.3 * detail(q, 40.0);
    albedo *= 1.0 + 0.1 * (noise(q * 0.25, 128.0) - 0.5) + 0.05 * detail(q, 1.0) + 0.32 * grain;
    rough = 0.8 - 0.2 * max(grain, 0.0);
  } else if (material == MAT_GRAVEL) {
    vec2 q = mod(vWorld.xz, 512.0);
    albedo *= 1.0 + 0.25 * detail(q, 3.0) + 0.5 * detail(q, 30.0);
    rough = 0.9;
  } else if (material == MAT_KERB) {
    rough = 0.55;
  } else if (material == MAT_FOLIAGE) {
    vec2 q = mod(vWorld.xz + vWorld.yy, 512.0);
    albedo *= 1.0 + 0.4 * detail(q, 2.0);
    wrap = 0.45;
    rough = 0.95;
    f0 = 0.02;
  }
#ifdef SCENE
  else if (material == MAT_CROWD) {
    // Spectators: a lattice of seats along the stand (rows by height, columns along the face),
    // most taken by someone in a coloured shirt, now and then a block of fans dressed alike.
    // Far away the pattern fades to its average colour instead of shimmering.
    vec2 h = normalize(n.xz + vec2(1e-4, 0.0));
    vec2 g = vec2(dot(vWorld.xz, vec2(-h.y, h.x)) / 0.52, vWorld.y / 0.44);
    vec2 cell = floor(g);
    vec2 f = fract(g);
    float r1 = hash(cell + 11.0);
    float r2 = hash(cell * 1.31 + 7.0);
    float r3 = hash(cell * 0.73 + 3.0);
    float block = hash(floor(cell / vec2(16.0, 7.0)) + 5.0);
    vec3 shirt = r2 < 0.2 ? vec3(0.9) : r2 < 0.36 ? vec3(0.1) : r2 < 0.48 ? vec3(0.78, 0.1, 0.1)
      : r2 < 0.6 ? vec3(0.13, 0.26, 0.62) : r2 < 0.68 ? vec3(0.95, 0.8, 0.15) : r2 < 0.76 ? vec3(0.95, 0.48, 0.08)
      : r2 < 0.86 ? vec3(0.2, 0.5, 0.26) : vec3(0.56, 0.56, 0.6);
    if (block > 0.82 && r3 < 0.8) shirt = block > 0.94 ? vec3(0.96, 0.46, 0.05) : vec3(0.82, 0.08, 0.08);
    vec3 skin = mix(vec3(0.93, 0.74, 0.6), vec3(0.4, 0.27, 0.19), r3 * r3);
    float there = step(0.1, r1);
    float body = step(0.15, f.x) * step(f.x, 0.85) * step(f.y, 0.62) * there;
    float head = step(length((f - vec2(0.5 + (r3 - 0.5) * 0.16, 0.76)) * vec2(1.0, 1.25)), 0.17) * there;
    vec3 c = mix(mix(vColor.rgb, shirt, body), skin, head);
    vec3 average = mix(vColor.rgb, vec3(0.52, 0.44, 0.4), 0.8);
    albedo = lin(mix(c, average, smoothstep(0.45, 1.3, fwidth(g.x) + fwidth(g.y))));
    rough = 0.92;
    f0 = 0.03;
  } else if (material == MAT_FACADE) {
    // Buildings: a grid of windows (floors by height, bays along the wall); roofs stay plain.
    if (abs(n.y) < 0.5) {
      vec2 h = normalize(n.xz + vec2(1e-4, 0.0));
      vec2 g = vec2(dot(vWorld.xz, vec2(-h.y, h.x)) / 3.3, vWorld.y / 3.1);
      vec2 f = fract(g);
      float win = step(0.24, f.x) * step(f.x, 0.76) * step(0.32, f.y) * step(f.y, 0.84);
      win = mix(win, 0.27, smoothstep(0.25, 0.8, fwidth(g.x) + fwidth(g.y)));
      float tone = hash(floor(g) + 2.0);
      albedo = mix(albedo, lin(vec3(0.28, 0.32, 0.36) + tone * 0.1), win * 0.8);
      rough = mix(0.85, 0.1, win);
      f0 = mix(0.04, 0.06, win);
    }
  } else if (material == MAT_WATER) {
    // Ripples bend the normal, so the sky's reflection breaks up; they calm down with distance.
    vec2 q = mod(vWorld.xz, 512.0);
    vec2 e = vec2(0.6, 0.0);
    float h0 = noise(q * 0.5, 256.0) + 0.5 * noise(q * 1.5, 768.0);
    float hx = noise((q + e) * 0.5, 256.0) + 0.5 * noise((q + e) * 1.5, 768.0);
    float hz = noise((q + e.yx) * 0.5, 256.0) + 0.5 * noise((q + e.yx) * 1.5, 768.0);
    float calm = 1.0 - smoothstep(0.2, 1.2, fwidth(q.x * 1.5) + fwidth(q.y * 1.5));
    n = normalize(vec3(-(hx - h0) * 0.7 * calm, 1.0, -(hz - h0) * 0.7 * calm));
    rough = 0.08;
    f0 = 0.02;
  } else if (material == MAT_FENCE) {
    // Chain-link: diamond mesh about 7 cm across, its coverage written as alpha (the renderer
    // turns it into MSAA coverage); far away it is a faint grey veil.
    vec2 h = normalize(n.xz + vec2(1e-4, 0.0));
    vec2 g = vec2(dot(vWorld.xz, vec2(-h.y, h.x)), vWorld.y) / 0.075;
    vec2 d = vec2(g.x + g.y, g.x - g.y);
    vec2 fw = fwidth(d);
    vec2 gap = 0.5 - abs(fract(d) - 0.5);
    vec2 wire = 1.0 - smoothstep(0.05 - fw, 0.05 + fw, gap);
    alpha = mix(max(wire.x, wire.y), 0.2, smoothstep(0.2, 0.6, max(fw.x, fw.y)));
    metal = 0.6;
    rough = 0.45;
  } else if (material == MAT_CANOPY) {
    // A wood from afar: tree crowns a few metres across, darker in the gaps between them.
    vec2 q = mod(vWorld.xz, 512.0);
    float crowns = noise(q * 0.15625, 80.0);
    float big = noise(q * 0.01953125, 10.0);
    albedo *= 0.55 + 0.8 * smoothstep(0.25, 0.85, crowns) + 0.35 * (big - 0.5) + 0.3 * detail(q, 0.5);
    wrap = 0.3;
    rough = 0.95;
    f0 = 0.02;
  } else if (material == MAT_SAND) {
    // Sand: wind ripples close up, broad patches of lighter and darker grains.
    vec2 q = mod(vWorld.xz, 512.0);
    float ripple = sin(dot(q, vec2(0.8, 0.6)) * 3.0 + noise(q * 0.125, 64.0) * 6.0);
    float near = 1.0 - smoothstep(0.3, 1.2, fwidth(q.x * 0.5) + fwidth(q.y * 0.5));
    albedo *= 1.0 + 0.22 * (noise(q * 0.0625, 32.0) - 0.5) + 0.06 * ripple * near + 0.12 * detail(q, 5.0);
    rough = 0.92;
    f0 = 0.03;
  }
#endif

  // A car out of the race (state.z 1): desaturated, darkened, dulled, its rain light off.
  if (vState.z > 0.5 && vState.z < 1.5) {
    float l = dot(albedo, vec3(0.2126, 0.7152, 0.0722));
    albedo = vec3(0.025) + mix(vec3(l), albedo, 0.15) * 0.18;
    rough = max(rough, 0.85);
    coat *= 0.15;
    ao *= 0.7;
    emit = vec3(0.0);
  }
#if defined(BODY) || defined(WHEEL)
  // The ghost car (state.z 2): its livery washed towards white, nothing glowing, see-through.
  if (vState.z > 1.5) {
    albedo = mix(albedo, vec3(1.0), 0.45);
    emit = vec3(0.0);
    alpha = 0.35;
  }
#endif

  vec3 L = uSunDir.xyz;
  float NdotL = dot(n, L);
  float diffuseLight = clamp((NdotL + wrap) / (1.0 + wrap), 0.0, 1.0);
  float shadow = diffuseLight > 0.0 ? sunShadow(vWorld, n) : 0.0;
  // Specular anti-aliasing: where the normal turns a lot within one pixel (thin wing elements,
  // distant curves), widen the highlight instead of letting it sparkle.
  vec3 dn = fwidth(n);
  float curvature = clamp(dot(dn, dn) * 2.0, 0.0, 0.3);
  rough = sqrt(rough * rough + curvature);
  float coatRough = sqrt(0.08 * 0.08 + curvature);
  vec3 sun = uSunColor.rgb * shadow;
  vec3 skyLight = mix(uGround.rgb, uSkyZenith.rgb * 0.55 + uSkyHorizon.rgb * 0.45, 0.5 + 0.5 * n.y);
  float NdotV = max(dot(n, V), 1e-3);
  vec3 F0 = mix(vec3(f0), albedo, metal);

  vec3 color = albedo * (1.0 - metal) * (sun * diffuseLight + skyLight * ao);
  color += sun * sunSpecular(n, V, L, rough, F0);
  vec3 R = reflect(-V, n);
  vec3 env = mix(sky(R), skyLight, rough * rough);
  vec3 Fr = F0 + (max(vec3(1.0 - rough), F0) - F0) * pow(1.0 - NdotV, 5.0);
  color += env * Fr * ao;
  if (coat > 0.0) {
    // Clear coat: a sharp reflection of the sky on top, stronger at grazing angles.
    float Fc = (0.04 + 0.96 * pow(1.0 - NdotV, 5.0)) * coat;
    color = color * (1.0 - Fc) + sky(R) * Fc * mix(0.35, 1.0, ao) + sun * sunSpecular(n, V, L, coatRough, vec3(0.04)) * coat;
  }
  color += emit;

  float fog = 1.0 - exp(-distance(vWorld, uEye.xyz) * uSkyZenith.w);
  color = mix(color, haze(-V), fog);
  outColor = vec4(toDisplay(color), alpha);
}`;

export const SCENE_FRAGMENT = LIT_FRAGMENT('SCENE');
export const BODY_FRAGMENT = LIT_FRAGMENT('BODY');
export const WHEEL_FRAGMENT = LIT_FRAGMENT('WHEEL');

/**
 * Contact shadow: the soft darkening right under the floor and the tyres, where the sun's shadow
 * map is too coarse and the sky is blocked. Drawn on a quad under each car, blended.
 */
export const CONTACT_FRAGMENT = `#version 300 es
precision highp float;
${FRAME}
in vec3 vWorld;
in vec3 vLocal;
out vec4 outColor;
float box(vec2 p, vec2 c, vec2 h) {
  vec2 q = abs(p - c) - h;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0);
}
void main() {
  vec2 p = vLocal.xz;
  float body = 1.0 - smoothstep(-0.35, 0.5, box(p, vec2(0.25, 0.0), vec2(2.1, 0.45)));
  vec2 front = vec2(${f(FRONT_AXLE_X)}, ${f(FRONT_TRACK_HALF)});
  vec2 rear = vec2(${f(REAR_AXLE_X)}, ${f(REAR_TRACK_HALF)});
  vec2 fh = vec2(0.2, ${f(FRONT_TYRE_WIDTH / 2)});
  vec2 rh = vec2(0.22, ${f(REAR_TYRE_WIDTH / 2)});
  float d = min(min(box(p, front, fh), box(p, front * vec2(1.0, -1.0), fh)), min(box(p, rear, rh), box(p, rear * vec2(1.0, -1.0), rh)));
  float tyres = 1.0 - smoothstep(-0.05, 0.18, d);
  float fog = exp(-distance(vWorld, uEye.xyz) * uSkyZenith.w);
  outColor = vec4(0.0, 0.0, 0.0, max(body * 0.55, tyres * 0.75) * fog);
}`;
