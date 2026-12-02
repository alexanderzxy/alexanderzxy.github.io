/**
 * ============================================================================
 *  ASTROLABE ENGINE — Pure WebGL2 Orbital Ring & Ephemeris Particle Renderer
 *  - Zero external dependencies
 *  - 160K+ Keplerian ring particles + inclined astrolabe belt + deep-space stars
 *  - Analytical celestial sphere, atmospheric Fresnel limb, planet-on-ring shadow
 *  - Live Velocity Verlet orbital meteors spawned on click
 *  - 13-tap Karis-averaged mip-chain bloom (zero Kawase grid / firefly artifacts)
 *  - Smooth camera dive transition matched to destination editorial theme
 * ============================================================================
 */
(function (global) {
  'use strict';

  // ---- Math helpers ----
  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function hexToRgb01(hex) {
    const clean = hex.replace('#', '');
    const num = parseInt(clean, 16);
    return [((num >> 16) & 255) / 255, ((num >> 8) & 255) / 255, (num & 255) / 255];
  }

  // Deterministic PRNG (Mulberry32) for clean reproducible astronomical beauty
  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function gaussianRand(rng) {
    const u1 = Math.max(rng(), 1e-6);
    const u2 = rng();
    return Math.sqrt(-2.0 * Math.log(u1)) * Math.cos(6.2831853 * u2);
  }

  function mat4Perspective(out, fovy, aspect, near, far) {
    const f = 1.0 / Math.tan(fovy * 0.5);
    const nf = 1.0 / (near - far);
    out.fill(0);
    out[0] = f / Math.max(aspect, 0.001);
    out[5] = f;
    out[10] = (far + near) * nf;
    out[11] = -1;
    out[14] = 2 * far * near * nf;
    return out;
  }

  function mat4LookAt(out, eye, target, up) {
    let zx = eye[0] - target[0], zy = eye[1] - target[1], zz = eye[2] - target[2];
    let len = Math.hypot(zx, zy, zz) || 1;
    zx /= len; zy /= len; zz /= len;

    let xx = up[1] * zz - up[2] * zy;
    let xy = up[2] * zx - up[0] * zz;
    let xz = up[0] * zy - up[1] * zx;
    len = Math.hypot(xx, xy, xz) || 1;
    xx /= len; xy /= len; xz /= len;

    let yx = zy * xz - zz * xy;
    let yy = zz * xx - zx * xz;
    let yz = zx * xy - zy * xx;

    out[0] = xx; out[1] = yx; out[2] = zx; out[3] = 0;
    out[4] = xy; out[5] = yy; out[6] = zy; out[7] = 0;
    out[8] = xz; out[9] = yz; out[10] = zz; out[11] = 0;
    out[12] = -(xx * eye[0] + xy * eye[1] + xz * eye[2]);
    out[13] = -(yx * eye[0] + yy * eye[1] + yz * eye[2]);
    out[14] = -(zx * eye[0] + zy * eye[1] + zz * eye[2]);
    out[15] = 1;
    return out;
  }

  function mat4Multiply(out, a, b) {
    for (let i = 0; i < 4; i++) {
      const bi0 = b[i * 4], bi1 = b[i * 4 + 1], bi2 = b[i * 4 + 2], bi3 = b[i * 4 + 3];
      out[i * 4]     = a[0] * bi0 + a[4] * bi1 + a[8]  * bi2 + a[12] * bi3;
      out[i * 4 + 1] = a[1] * bi0 + a[5] * bi1 + a[9]  * bi2 + a[13] * bi3;
      out[i * 4 + 2] = a[2] * bi0 + a[6] * bi1 + a[10] * bi2 + a[14] * bi3;
      out[i * 4 + 3] = a[3] * bi0 + a[7] * bi1 + a[11] * bi2 + a[15] * bi3;
    }
    return out;
  }

  // Rotation matrix for inclined planes
  function makeTiltBasis(tiltX, tiltZ) {
    const cx = Math.cos(tiltX), sx = Math.sin(tiltX);
    const cz = Math.cos(tiltZ), sz = Math.sin(tiltZ);
    // Rz(tiltZ) * Rx(tiltX)
    return {
      // right axis (local X in world)
      rx: cz, ry: sz, rz: 0,
      // normal axis (local Y in world)
      nx: -sz * cx, ny: cz * cx, nz: sx,
      // forward axis (local Z in world)
      fx: sz * sx, fy: -cz * sx, fz: cx
    };
  }

  // ---- GLSL Shaders ----
  const QUAD_VS = `#version 300 es
precision highp float;
out vec2 vUv;
void main() {
  vec2 pos = vec2((gl_VertexID & 1) << 2, (gl_VertexID & 2) << 1) - 1.0;
  vUv = pos * 0.5 + 0.5;
  gl_Position = vec4(pos, 0.0, 1.0);
}`;

  // Pass 1: Analytical Celestial Core + Atmospheric Limb + Silky Ring Dust Sheet + Astrolabe Arcs
  const STAGE_FS = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 fragColor;

uniform vec2 uResolution;
uniform vec3 uCamPos;
uniform vec3 uCamRight;
uniform vec3 uCamUp;
uniform vec3 uCamFwd;
uniform float uTanHalfFov;
uniform float uTime;
uniform float uAccentBoost;
uniform float uDive;
uniform vec3 uMainR;
uniform vec3 uMainN;
uniform vec3 uMainF;
uniform vec3 uSecR;
uniform vec3 uSecN;
uniform vec3 uSecF;

const float PLANET_R = 0.78;
const vec3 LIGHT_DIR = normalize(vec3(-0.68, 0.46, 0.56));
const vec3 CYAN = vec3(0.115, 0.660, 0.690);       // Linear-space Glacier Cyan (#5ED4D8)
const vec3 ICE_WHITE = vec3(0.76, 0.90, 0.96);
const vec3 WARM_GOLD = vec3(0.84, 0.72, 0.52);
const vec3 DEEP_VOID = vec3(0.0012, 0.0022, 0.0052); // True linear-space #060A12 obsidian navy

float hash31(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}

float valueNoise(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(hash31(i), hash31(i + vec3(1,0,0)), f.x),
        mix(hash31(i + vec3(0,1,0)), hash31(i + vec3(1,1,0)), f.x), f.y),
    mix(mix(hash31(i + vec3(0,0,1)), hash31(i + vec3(1,0,1)), f.x),
        mix(hash31(i + vec3(0,1,1)), hash31(i + vec3(1,1,1)), f.x), f.y),
    f.z
  );
}

// Smooth ring density profile matching the 160K particle distribution
float ringDensity(float r, float theta) {
  float cRing = smoothstep(1.16, 1.32, r) * smoothstep(1.58, 1.48, r) * 0.24;
  float bRing = smoothstep(1.52, 1.66, r) * smoothstep(2.40, 2.30, r) * 0.92;
  float aRing = smoothstep(2.56, 2.66, r) * smoothstep(3.26, 3.12, r) * 0.54;
  // Subtle Encke gap at r = 3.01
  float encke = 1.0 - 0.72 * exp(-pow((r - 3.01) / 0.026, 2.0));
  aRing *= encke;
  // Delicate F-ring filament
  float fRing = exp(-pow((r - 3.38) / 0.024, 2.0)) * 0.42;

  // Fine concentric resonance striations
  float bands = 0.80 + 0.20 * sin(r * 34.0 + sin(theta * 2.0 - uTime * 0.12) * 0.35);
  float fine  = 0.90 + 0.10 * cos(r * 78.0 - theta * 3.0);
  return (cRing + bRing + aRing + fRing) * bands * fine;
}

void main() {
  vec2 ndc = vUv * 2.0 - 1.0;
  float aspect = uResolution.x / max(uResolution.y, 1.0);
  vec3 rd = normalize(uCamFwd + uCamRight * (ndc.x * aspect * uTanHalfFov) + uCamUp * (ndc.y * uTanHalfFov));
  vec3 ro = uCamPos;

  // 1. Deep obsidian-navy space backdrop with ultra-subtle center nebula lift (true linear space)
  float radial = length(ndc * vec2(aspect * 0.65, 1.0));
  vec3 col = DEEP_VOID + vec3(0.0024, 0.0058, 0.0135) * exp(-radial * radial * 2.2);
  col += CYAN * (0.0045 + 0.009 * uAccentBoost) * exp(-radial * radial * 4.2);

  // 2. Ray-sphere intersection for central celestial body
  float b = dot(ro, rd);
  float c = dot(ro, ro) - PLANET_R * PLANET_R;
  float disc = b * b - c;
  float tSphere = 1e9;
  bool hitPlanet = false;
  if (disc > 0.0) {
    float t0 = -b - sqrt(disc);
    if (t0 > 0.0) {
      tSphere = t0;
      hitPlanet = true;
    }
  }

  // Closest distance of ray to origin (for outer atmospheric limb halo)
  float tClosest = max(-b, 0.0);
  vec3 pClosest = ro + rd * tClosest;
  float dOrigin = length(pClosest);

  // Outer soft Rayleigh halo around the planet limb
  float haloDist = max(dOrigin - PLANET_R, 0.0);
  float outerHalo = exp(-haloDist * 9.5) * 0.24 + exp(-haloDist * 3.2) * 0.032;
  float sunSide = 0.28 + 0.72 * clamp(dot(normalize(pClosest + 1e-4), LIGHT_DIR), -0.35, 1.0);
  vec3 haloCol = mix(vec3(0.06, 0.24, 0.42), CYAN, 0.60 + 0.25 * uAccentBoost) * outerHalo * sunSide;
  if (!hitPlanet) {
    col += haloCol;
  }

  // 3. Ray-plane intersection for Main Equatorial Ring dust veil & astrolabe arcs
  float denomMain = dot(rd, uMainN);
  float tMain = -1.0;
  vec3 mainRingCol = vec3(0.0);
  float mainRingAlpha = 0.0;

  if (abs(denomMain) > 1e-4) {
    tMain = -dot(ro, uMainN) / denomMain;
    if (tMain > 0.0) {
      vec3 hit = ro + rd * tMain;
      float lx = dot(hit, uMainR);
      float lz = dot(hit, uMainF);
      float r = length(vec2(lx, lz));
      float theta = atan(lz, lx);

      if (r > 1.12 && r < 4.55) {
        // Check planet eclipse shadow on ring plane
        float projL = dot(hit, LIGHT_DIR);
        float perp2 = dot(hit, hit) - projL * projL;
        float shadow = 1.0;
        if (projL < 0.0) {
          shadow = smoothstep(PLANET_R * 0.90, PLANET_R * 1.10, sqrt(max(perp2, 0.0)));
          shadow = mix(0.08, 1.0, shadow);
        }

        // Continuous silky dust sheet (linear-calibrated so individual particles shine on top)
        float dens = ringDensity(r, theta);
        if (dens > 0.001) {
          vec3 dustTone = mix(WARM_GOLD * 0.55, vec3(0.14, 0.28, 0.48), smoothstep(1.35, 2.35, r));
          dustTone = mix(dustTone, CYAN * 0.85, smoothstep(2.45, 3.38, r) * (0.45 + 0.25 * uAccentBoost));
          float grazing = clamp(0.16 / (abs(denomMain) + 0.24), 0.35, 1.0);
          mainRingAlpha = clamp(dens * 0.16 * grazing, 0.0, 0.32);
          mainRingCol += dustTone * mainRingAlpha * shadow * (0.72 + 0.32 * uAccentBoost);
        }

        // Hairline Astrolabe Ephemeris Circles & Seamless Cosine Ticks (zero atan branch cut!)
        float fw = max(fwidth(r), 0.003);
        float arcInner = 1.0 - smoothstep(fw * 0.5, fw * 1.6, abs(r - 3.66));
        float arcOuter = 1.0 - smoothstep(fw * 0.5, fw * 1.6, abs(r - 4.18));
        float rotTheta = theta + uTime * 0.015;
        // Seamless radial tick marks using trigonometric cosine (never splits at +-PI)
        float tickZone = smoothstep(3.66, 3.68, r) * smoothstep(3.76, 3.74, r);
        float ticks = tickZone * smoothstep(0.965, 0.996, cos(rotTheta * 36.0));
        float majorZone = smoothstep(3.64, 3.66, r) * smoothstep(3.88, 3.86, r);
        float majorTicks = majorZone * smoothstep(0.9975, 0.9998, cos(rotTheta * 4.0));

        float astrolabe = (arcInner * 0.065 + arcOuter * 0.032 + ticks * 0.055 + majorTicks * 0.18) * (0.85 + 0.85 * uAccentBoost);
        mainRingCol += mix(ICE_WHITE, CYAN, 0.72) * astrolabe * mix(0.35, 1.0, shadow);
      }
    }
  }

  // 4. Subtle analytical glow for the Secondary Inclined Orbital Ring
  float denomSec = dot(rd, uSecN);
  float tSec = -1.0;
  vec3 secRingCol = vec3(0.0);
  if (abs(denomSec) > 1e-4) {
    tSec = -dot(ro, uSecN) / denomSec;
    if (tSec > 0.0) {
      vec3 hitS = ro + rd * tSec;
      float rS = length(vec2(dot(hitS, uSecR), dot(hitS, uSecF)));
      float secVeil = exp(-pow((rS - 3.32) / 0.36, 2.0)) * 0.022;
      float fwS = max(fwidth(rS), 0.0035);
      float secLine = (1.0 - smoothstep(fwS * 0.5, fwS * 1.7, abs(rS - 3.32))) * 0.048;
      secRingCol = mix(vec3(0.16, 0.30, 0.56), CYAN, 0.62) * (secVeil + secLine) * (0.85 + 0.65 * uAccentBoost);
    }
  }

  // 5. Composite back-rings -> planet -> front-rings cleanly
  if (tMain > tSphere && tMain > 0.0) col += mainRingCol;
  if (tSec > tSphere && tSec > 0.0) col += secRingCol;

  if (hitPlanet) {
    vec3 p = ro + rd * tSphere;
    vec3 N = normalize(p);
    vec3 V = -rd;
    float ndl = dot(N, LIGHT_DIR);
    float diffuse = pow(smoothstep(-0.14, 0.94, ndl), 1.65);
    float fresnel = pow(1.0 - max(dot(N, V), 0.0), 3.8);

    // Subtle serene latitude atmospheric flow (smooth, zero speckle)
    vec3 localP = vec3(dot(N, uMainR), dot(N, uMainN), dot(N, uMainF));
    float swirl = valueNoise(localP * vec3(2.4, 7.2, 2.4) + vec3(uTime * 0.03, 0.0, 0.0));
    float bands = 0.5 + 0.5 * sin(localP.y * 14.0 + swirl * 2.2);

    // Ring shadow cast onto the planet surface
    float pShadow = 1.0;
    float denomL = dot(LIGHT_DIR, uMainN);
    if (abs(denomL) > 1e-4) {
      float tL = -dot(p, uMainN) / denomL;
      if (tL > 0.0) {
        vec3 pR = p + LIGHT_DIR * tL;
        float rL = length(vec2(dot(pR, uMainR), dot(pR, uMainF)));
        float rdens = ringDensity(rL, atan(dot(pR, uMainF), dot(pR, uMainR)));
        pShadow = 1.0 - clamp(rdens * 0.72, 0.0, 0.75);
      }
    }

    // Velvety obsidian eclipse body + subtle crescent starlight + glacier-cyan atmospheric rim
    vec3 darkSide = vec3(0.0022, 0.0042, 0.0095);
    vec3 litBody  = mix(vec3(0.045, 0.11, 0.21), vec3(0.32, 0.46, 0.58), bands * 0.55 + 0.22);
    vec3 planetCol = mix(darkSide, litBody, diffuse * pShadow);

    // Luminous Glacier-Cyan atmospheric terminator & rim scattering
    float limbSun = smoothstep(-0.32, 0.76, ndl);
    planetCol += mix(CYAN, ICE_WHITE, 0.30) * fresnel * (0.08 + 1.15 * limbSun) * (0.95 + 0.42 * uAccentBoost);
    // Warm subtle core crescent highlight
    planetCol += WARM_GOLD * pow(max(ndl, 0.0), 5.0) * 0.18 * pShadow;

    col = planetCol;
  }

  if (tMain < tSphere && tMain > 0.0) {
    col = col * (1.0 - mainRingAlpha * 0.48) + mainRingCol;
  }
  if (tSec < tSphere && tSec > 0.0) {
    col += secRingCol;
  }

  // Strictly finite energy clamp for RGBA16F safety
  col = clamp(col, vec3(0.0), vec3(4.0));
  fragColor = vec4(col, 1.0);
}`;

  // Pass 2A: 160K+ Area-Conserving Anti-Aliased Keplerian Ring + Inclined Belt + Stars
  const PARTICLES_VS = `#version 300 es
precision highp float;

// Interleaved vertex attributes:
// aOrbit: x = radius, y = initialAngle, z = verticalOffset, w = angularSpeed
// aMeta:  x = size, y = brightness, z = colorTemp (0..1), w = layerId (0=main, 1=inclined, 2=star)
layout(location = 0) in vec4 aOrbit;
layout(location = 1) in vec4 aMeta;

uniform mat4 uViewProj;
uniform vec3 uCamPos;
uniform float uTime;
uniform float uDpr;
uniform float uHeight;
uniform float uAccentBoost;
uniform float uDive;
uniform vec3 uCursorWorld;
uniform float uCursorActive;
uniform vec3 uMainR;
uniform vec3 uMainN;
uniform vec3 uMainF;
uniform vec3 uSecR;
uniform vec3 uSecN;
uniform vec3 uSecF;

out vec3 vColor;
out float vEnergy;

const float PLANET_R = 0.78;
const vec3 LIGHT_DIR = normalize(vec3(-0.68, 0.46, 0.56));
const vec3 CYAN = vec3(0.13, 0.72, 0.76);
const vec3 ICE  = vec3(0.84, 0.94, 1.00);
const vec3 GOLD = vec3(0.92, 0.76, 0.52);
const vec3 SLATE = vec3(0.24, 0.46, 0.78);

void main() {
  float layer = aMeta.w;
  vec3 worldPos;

  if (layer < 1.5) {
    float r = aOrbit.x;
    float theta = aOrbit.y + uTime * aOrbit.w;
    float yOff = aOrbit.z;
    float c = cos(theta);
    float s = sin(theta);

    if (layer < 0.5) {
      // Main equatorial ring
      worldPos = uMainR * (r * c) + uMainF * (r * s) + uMainN * yOff;
      // Gentle tactile gravitational ripple near mouse pointer
      if (uCursorActive > 0.005) {
        vec3 diff = worldPos - uCursorWorld;
        float d2 = dot(diff, diff);
        float wave = exp(-d2 * 1.65) * uCursorActive;
        worldPos += uMainN * (wave * 0.095 * sin(uTime * 3.0 - d2 * 2.5));
      }
    } else {
      // Secondary inclined astrolabe belt
      worldPos = uSecR * (r * c) + uSecF * (r * s) + uSecN * yOff;
    }
  } else {
    // Deep-space distant star (stored directly in aOrbit.xyz)
    worldPos = aOrbit.xyz;
  }

  // Analytical occlusion behind central planet sphere (silky antialiased limb mask)
  float occ = 1.0;
  if (layer < 2.5) {
    vec3 seg = worldPos - uCamPos;
    float segLen = length(seg);
    vec3 dir = seg / max(segLen, 1e-4);
    float proj = dot(-uCamPos, dir);
    if (proj > 0.0 && proj < segLen) {
      vec3 closest = uCamPos + dir * proj;
      float distToCenter = length(closest);
      occ = smoothstep(PLANET_R * 0.95, PLANET_R * 1.03, distToCenter);
    }
  }

  // Planet eclipse shadow on ring particles
  float eclipse = 1.0;
  if (layer < 1.5) {
    float projL = dot(worldPos, LIGHT_DIR);
    if (projL < 0.0) {
      float perp2 = max(dot(worldPos, worldPos) - projL * projL, 0.0);
      eclipse = mix(0.24, 1.0, smoothstep(PLANET_R * 0.90, PLANET_R * 1.08, sqrt(perp2)));
    }
  }

  vec4 clipPos = uViewProj * vec4(worldPos, 1.0);
  gl_Position = clipPos;

  float depth = max(clipPos.w, 0.35);

  // Area-conserving anti-aliased point size (NEVER drops below 2.25*dpr -> ZERO sub-pixel shimmering)
  float scale = uHeight * 0.56;
  float rawSize = (aMeta.x * scale) / depth;
  float minSize = 2.25 * uDpr;
  float maxSize = (layer > 1.5 ? 5.5 : 10.0) * uDpr;
  float finalSize = clamp(rawSize, minSize, maxSize);

  float areaRatio = clamp(rawSize / max(finalSize, 1e-3), 0.0, 1.0);
  float energy = aMeta.y * areaRatio * areaRatio * occ * eclipse;

  // Color palette mapped smoothly by colorTemp & layer
  float t = aMeta.z;
  vec3 col;
  if (layer < 0.5) {
    col = mix(GOLD, SLATE, smoothstep(0.0, 0.55, t));
    col = mix(col, CYAN, smoothstep(0.52, 0.92, t));
    col = mix(col, ICE, smoothstep(0.88, 1.0, t));
    // Boost glacier cyan gently on nav hover intent
    col = mix(col, CYAN * 1.18, uAccentBoost * 0.24 * smoothstep(0.35, 0.95, t));
    // Cursor proximity soft glow
    if (uCursorActive > 0.005) {
      float d2 = dot(worldPos - uCursorWorld, worldPos - uCursorWorld);
      float glow = exp(-d2 * 1.8) * uCursorActive;
      col = mix(col, ICE, glow * 0.55);
      energy *= (1.0 + glow * 0.55);
    }
  } else if (layer < 1.5) {
    col = mix(SLATE, CYAN, t * 0.72 + uAccentBoost * 0.18);
    col = mix(col, ICE, smoothstep(0.82, 1.0, t));
  } else {
    // Calm distant star with ultra-gentle breathing phase
    float breathe = 0.86 + 0.14 * sin(uTime * 0.85 + aOrbit.w * 6.2831);
    col = mix(vec3(0.76, 0.84, 0.96), mix(GOLD, CYAN, t), 0.45);
    energy *= breathe;
  }

  // Subtle radiance surge during camera dive
  energy *= (1.42 + uDive * 0.55);

  // Strictly bound per-particle energy so additive accumulation stays velvety clean
  vEnergy = clamp(energy, 0.0, 1.65);
  vColor = col;
  gl_PointSize = occ > 0.01 ? finalSize : 0.0;
}`;

  const PARTICLES_FS = `#version 300 es
precision highp float;

in vec3 vColor;
in float vEnergy;
out vec4 fragColor;

void main() {
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float r2 = dot(p, p);
  if (r2 > 1.0) discard;

  // Smooth Gaussian core + cosine window to 0 at r=1 (zero square edges, zero snapping)
  float r = sqrt(r2);
  float profile = exp(-r2 * 5.6) * smoothstep(1.0, 0.55, r);
  vec3 col = clamp(vColor * vEnergy * profile, vec3(0.0), vec3(1.8));
  fragColor = vec4(col, 1.0);
}`;

  // Pass 2B: Live Orbital Meteors & Comet Trails
  const METEORS_VS = `#version 300 es
precision highp float;

layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aParam; // x = size, y = alpha/life, z = heat(0=tail,1=head)

uniform mat4 uViewProj;
uniform vec3 uCamPos;
uniform float uDpr;
uniform float uHeight;

out vec3 vColor;
out float vEnergy;

const float PLANET_R = 0.78;
const vec3 CYAN = vec3(0.14, 0.75, 0.80);
const vec3 ICE  = vec3(0.90, 0.98, 1.00);

void main() {
  if (aParam.y <= 0.002) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = 0.0;
    vEnergy = 0.0;
    vColor = vec3(0.0);
    return;
  }

  // Analytical planet occlusion
  vec3 seg = aPos - uCamPos;
  float segLen = length(seg);
  vec3 dir = seg / max(segLen, 1e-4);
  float proj = dot(-uCamPos, dir);
  float occ = 1.0;
  if (proj > 0.0 && proj < segLen) {
    occ = smoothstep(PLANET_R * 0.95, PLANET_R * 1.03, length(uCamPos + dir * proj));
  }

  vec4 clipPos = uViewProj * vec4(aPos, 1.0);
  gl_Position = clipPos;
  float depth = max(clipPos.w, 0.35);

  float rawSize = (aParam.x * uHeight * 0.56) / depth;
  float minSize = 2.6 * uDpr;
  float finalSize = clamp(rawSize, minSize, 18.0 * uDpr);
  float areaRatio = clamp(rawSize / max(finalSize, 1e-3), 0.0, 1.0);

  vColor = mix(CYAN, ICE, aParam.z);
  vEnergy = clamp(aParam.y * (0.55 + 1.35 * aParam.z) * areaRatio * areaRatio * occ, 0.0, 2.0);
  gl_PointSize = occ > 0.01 ? finalSize : 0.0;
}`;

  // Pass 3A: Soft-Knee Bloom Prefilter with strict anti-firefly ceiling
  const BLOOM_PREFILTER_FS = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uTex;
uniform vec2 uTexelSize;

float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }

vec3 karisSample(vec2 uv) {
  vec3 c = texture(uTex, uv).rgb;
  // Guard against any non-finite or excessive HDR spike before bloom
  c = clamp(c, vec3(0.0), vec3(2.4));
  float w = 1.0 / (1.0 + luma(c));
  return c * w;
}

void main() {
  // 4-sample box with Karis weighting at prefilter stage
  vec2 d = uTexelSize * 0.5;
  vec3 c0 = clamp(texture(uTex, vUv + vec2(-d.x, -d.y)).rgb, vec3(0.0), vec3(2.4));
  vec3 c1 = clamp(texture(uTex, vUv + vec2( d.x, -d.y)).rgb, vec3(0.0), vec3(2.4));
  vec3 c2 = clamp(texture(uTex, vUv + vec2(-d.x,  d.y)).rgb, vec3(0.0), vec3(2.4));
  vec3 c3 = clamp(texture(uTex, vUv + vec2( d.x,  d.y)).rgb, vec3(0.0), vec3(2.4));

  float w0 = 1.0 / (1.0 + luma(c0));
  float w1 = 1.0 / (1.0 + luma(c1));
  float w2 = 1.0 / (1.0 + luma(c2));
  float w3 = 1.0 / (1.0 + luma(c3));
  vec3 col = (c0 * w0 + c1 * w1 + c2 * w2 + c3 * w3) / max(w0 + w1 + w2 + w3, 1e-4);

  // Smooth soft-knee threshold
  float br = max(col.r, max(col.g, col.b));
  float threshold = 0.58;
  float knee = 0.42;
  float soft = clamp(br - threshold + knee, 0.0, 2.0 * knee);
  soft = (soft * soft) / (4.0 * knee + 1e-4);
  float contrib = max(soft, br - threshold) / max(br, 1e-4);
  vec3 outCol = clamp(col * contrib, vec3(0.0), vec3(1.65));

  fragColor = vec4(outCol, 1.0);
}`;

  // Pass 3B: Jimenez / COD:AW 13-Tap Downsample with Karis Average (100% eliminates Kawase grid artifacts!)
  const BLOOM_DOWN_FS = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uTex;
uniform vec2 uTexelSize;
uniform int uUseKaris;

float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }

vec3 safeTex(vec2 uv) {
  return clamp(texture(uTex, clamp(uv, vec2(0.001), vec2(0.999))).rgb, vec3(0.0), vec3(2.4));
}

void main() {
  float x = uTexelSize.x;
  float y = uTexelSize.y;

  vec3 a = safeTex(vUv + vec2(-2.0*x,  2.0*y));
  vec3 b = safeTex(vUv + vec2( 0.0,    2.0*y));
  vec3 c = safeTex(vUv + vec2( 2.0*x,  2.0*y));

  vec3 d = safeTex(vUv + vec2(-2.0*x,  0.0));
  vec3 e = safeTex(vUv);
  vec3 f = safeTex(vUv + vec2( 2.0*x,  0.0));

  vec3 g = safeTex(vUv + vec2(-2.0*x, -2.0*y));
  vec3 h = safeTex(vUv + vec2( 0.0,   -2.0*y));
  vec3 i = safeTex(vUv + vec2( 2.0*x, -2.0*y));

  vec3 j = safeTex(vUv + vec2(-x,  y));
  vec3 k = safeTex(vUv + vec2( x,  y));
  vec3 l = safeTex(vUv + vec2(-x, -y));
  vec3 m = safeTex(vUv + vec2( x, -y));

  vec3 res;
  if (uUseKaris == 1) {
    vec3 g0 = (a + b + d + e) * 0.25;
    vec3 g1 = (b + c + e + f) * 0.25;
    vec3 g2 = (d + e + g + h) * 0.25;
    vec3 g3 = (e + f + h + i) * 0.25;
    vec3 g4 = (j + k + l + m) * 0.25;

    float kw0 = 0.125 / (1.0 + luma(g0));
    float kw1 = 0.125 / (1.0 + luma(g1));
    float kw2 = 0.125 / (1.0 + luma(g2));
    float kw3 = 0.125 / (1.0 + luma(g3));
    float kw4 = 0.500 / (1.0 + luma(g4));
    res = (g0*kw0 + g1*kw1 + g2*kw2 + g3*kw3 + g4*kw4) / max(kw0 + kw1 + kw2 + kw3 + kw4, 1e-4);
  } else {
    res  = e * 0.125;
    res += (a + c + g + i) * 0.03125;
    res += (b + d + f + h) * 0.0625;
    res += (j + k + l + m) * 0.125;
  }

  fragColor = vec4(max(res, vec3(0.0)), 1.0);
}`;

  // Pass 3C: 9-Tap Smooth Tent Upsample
  const BLOOM_UP_FS = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uTex;
uniform vec2 uTexelSize;

void main() {
  float x = uTexelSize.x * 1.15;
  float y = uTexelSize.y * 1.15;

  vec3 a = texture(uTex, vUv + vec2(-x,  y)).rgb;
  vec3 b = texture(uTex, vUv + vec2( 0.0, y)).rgb;
  vec3 c = texture(uTex, vUv + vec2( x,  y)).rgb;

  vec3 d = texture(uTex, vUv + vec2(-x,  0.0)).rgb;
  vec3 e = texture(uTex, vUv).rgb;
  vec3 f = texture(uTex, vUv + vec2( x,  0.0)).rgb;

  vec3 g = texture(uTex, vUv + vec2(-x, -y)).rgb;
  vec3 h = texture(uTex, vUv + vec2( 0.0,-y)).rgb;
  vec3 i = texture(uTex, vUv + vec2( x, -y)).rgb;

  vec3 col = e * 4.0 + (b + d + f + h) * 2.0 + (a + c + g + i);
  col *= (1.0 / 16.0);
  fragColor = vec4(col, 1.0);
}`;

  // Pass 4: ACES Filmic Composite + Dive Color Transition + Triangular Dithering
  const COMPOSITE_FS = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uSceneTex;
uniform sampler2D uBloomTex;
uniform float uBloomStrength;
uniform float uDive;
uniform vec3 uDiveColor;

vec3 acesFilm(vec3 x) {
  const float a = 2.51;
  const float b = 0.03;
  const float c = 2.43;
  const float d = 0.59;
  const float e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
}

// Interleaved gradient noise -> triangular dither to eliminate 8-bit dark-sky banding
float ign(vec2 p) {
  return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
}

void main() {
  vec3 scene = texture(uSceneTex, vUv).rgb;
  vec3 bloom = texture(uBloomTex, vUv).rgb;

  vec3 hdr = scene + bloom * uBloomStrength;
  vec3 mapped = acesFilm(hdr * 1.06);

  // Linear -> sRGB
  vec3 srgb = pow(max(mapped, vec3(0.0)), vec3(1.0 / 2.2));

  // Subtle calm vignette
  vec2 centered = vUv * 2.0 - 1.0;
  float vig = 1.0 - dot(centered, centered) * 0.14;
  srgb *= clamp(vig, 0.72, 1.0);

  // Smooth Dive transition into target inner-page surface color
  if (uDive > 0.001) {
    float r = length(centered);
    float veil = smoothstep(0.0, 1.0, uDive * 1.15 - r * 0.16 * (1.0 - uDive));
    srgb = mix(srgb, uDiveColor, clamp(veil, 0.0, 1.0));
  }

  // Triangular dithering (±0.75 / 255)
  float n1 = ign(gl_FragCoord.xy);
  float n2 = ign(gl_FragCoord.xy + vec2(17.0, 31.0));
  float dither = (n1 + n2 - 1.0) * (0.75 / 255.0);
  srgb = clamp(srgb + dither, 0.0, 1.0);

  fragColor = vec4(srgb, 1.0);
}`;

  // ---- Engine Class ----
  class AstrolabeEngine {
    constructor(canvas, options = {}) {
      this.canvas = canvas;
      this.onInteraction = options.onInteraction || function () {};
      this.gl = null;
      this.isFallback = false;
      this.paused = false;
      this.sleeping = false;
      this.rafId = null;

      // Reduced motion support
      this.reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

      // Tilted ring planes
      this.mainBasis = makeTiltBasis(0.42, -0.24);
      this.secBasis = makeTiltBasis(-0.56, 0.44);

      // Camera orbit state (spherical coordinates) — generous negative space framing
      this.defaultCam = { yaw: 0.44, pitch: 0.36, dist: 9.6 };
      this.cam = { yaw: 0.44, pitch: 0.36, dist: 9.6 };
      this.camTarget = { yaw: 0.44, pitch: 0.36, dist: 9.6 };
      this.camVel = { yaw: 0, pitch: 0 };

      // Navigation hover intent coupling
      this.intentOffset = { yaw: 0, pitch: 0, dist: 0, accent: 0 };
      this.intentTarget = { yaw: 0, pitch: 0, dist: 0, accent: 0 };

      // Dive transition state
      this.diveActive = false;
      this.diveProgress = 0;
      this.diveColor = hexToRgb01('#F7F9FA');

      // Pointer drag & cursor shimmer state
      this.dragging = false;
      this.dragMoved = false;
      this.pointerDownPos = { x: 0, y: 0 };
      this.lastPointer = { x: 0, y: 0 };
      this.cursorWorld = [0, 0, 0];
      this.cursorActive = 0;
      this.cursorTargetActive = 0;

      // Time & matrices
      this.simTime = 0;
      this.lastTs = 0;
      this.projMat = new Float32Array(16);
      this.viewMat = new Float32Array(16);
      this.viewProjMat = new Float32Array(16);
      this.camPos = [0, 0, 7.4];
      this.camRight = [1, 0, 0];
      this.camUp = [0, 1, 0];
      this.camFwd = [0, 0, -1];
      this.fovY = (44 * Math.PI) / 180;

      // Dynamic Orbital Meteors (Velocity Verlet)
      this.maxMeteors = 18;
      this.trailLen = 46;
      this.meteors = [];
      this.meteorFloatData = new Float32Array(this.maxMeteors * this.trailLen * 6);

      // Particle count (responsive)
      const isCompact = window.innerWidth < 768 || (navigator.hardwareConcurrency && navigator.hardwareConcurrency <= 4);
      this.particleCounts = isCompact
        ? { main: 54000, sec: 11000, stars: 5000 }
        : { main: 122000, sec: 26000, stars: 12000 };
      this.totalParticles = this.particleCounts.main + this.particleCounts.sec + this.particleCounts.stars;

      this.init();
    }

    init() {
      const gl = this.canvas.getContext('webgl2', {
        alpha: false,
        antialias: false,
        depth: false,
        stencil: false,
        powerPreference: 'high-performance',
        preserveDrawingBuffer: false
      });

      if (!gl) {
        this.isFallback = true;
        return;
      }
      this.gl = gl;

      // Check HDR Half-Float FBO capability
      const extFloat = gl.getExtension('EXT_color_buffer_float');
      const extHalf = gl.getExtension('EXT_color_buffer_half_float');
      this.useHalfFloat = Boolean(extFloat || extHalf);
      this.fboInternalFormat = this.useHalfFloat ? gl.RGBA16F : gl.RGBA8;
      this.fboType = this.useHalfFloat ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE;

      // Compile programs
      this.progStage = this.createProgram(QUAD_VS, STAGE_FS);
      this.progParticles = this.createProgram(PARTICLES_VS, PARTICLES_FS);
      this.progMeteors = this.createProgram(METEORS_VS, PARTICLES_FS);
      this.progPrefilter = this.createProgram(QUAD_VS, BLOOM_PREFILTER_FS);
      this.progDown = this.createProgram(QUAD_VS, BLOOM_DOWN_FS);
      this.progUp = this.createProgram(QUAD_VS, BLOOM_UP_FS);
      this.progComposite = this.createProgram(QUAD_VS, COMPOSITE_FS);

      this.emptyVao = gl.createVertexArray();
      this.buildStaticParticles();
      this.buildMeteorBuffer();
      this.seedAmbientMeteors();

      this.fbos = { scene: null, bloom: [] };
      this.resize();
      this.bindEvents();
      this.start();
    }

    compileShader(type, src) {
      const gl = this.gl;
      const sh = gl.createShader(type);
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        console.error('Shader compile error:', gl.getShaderInfoLog(sh));
        gl.deleteShader(sh);
        return null;
      }
      return sh;
    }

    createProgram(vsSrc, fsSrc) {
      const gl = this.gl;
      const vs = this.compileShader(gl.VERTEX_SHADER, vsSrc);
      const fs = this.compileShader(gl.FRAGMENT_SHADER, fsSrc);
      const prog = gl.createProgram();
      gl.attachShader(prog, vs);
      gl.attachShader(prog, fs);
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
        console.error('Program link error:', gl.getProgramInfoLog(prog));
      }
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      return prog;
    }

    createFBO(width, height) {
      const gl = this.gl;
      const w = Math.max(2, Math.floor(width));
      const h = Math.max(2, Math.floor(height));
      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, this.fboInternalFormat, w, h, 0, gl.RGBA, this.fboType, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

      const fbo = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);

      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.bindTexture(gl.TEXTURE_2D, null);
      return { fbo, tex, width: w, height: h };
    }

    destroyFBOs() {
      const gl = this.gl;
      if (!gl) return;
      const kill = (item) => {
        if (!item) return;
        gl.deleteFramebuffer(item.fbo);
        gl.deleteTexture(item.tex);
      };
      kill(this.fbos.scene);
      this.fbos.bloom.forEach(kill);
      this.fbos.scene = null;
      this.fbos.bloom = [];
    }

    resize() {
      if (!this.gl) return;
      const gl = this.gl;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(2, Math.floor(window.innerWidth * dpr));
      const h = Math.max(2, Math.floor(window.innerHeight * dpr));
      this.dpr = dpr;
      this.width = w;
      this.height = h;

      if (this.canvas.width !== w || this.canvas.height !== h) {
        this.canvas.width = w;
        this.canvas.height = h;
      }

      this.destroyFBOs();
      this.fbos.scene = this.createFBO(w, h);

      // 5-level mip chain for Karis-averaged bloom
      let bw = Math.max(2, w >> 1);
      let bh = Math.max(2, h >> 1);
      for (let i = 0; i < 5; i++) {
        this.fbos.bloom.push(this.createFBO(bw, bh));
        bw = Math.max(2, bw >> 1);
        bh = Math.max(2, bh >> 1);
      }
    }

    buildStaticParticles() {
      const gl = this.gl;
      const rng = mulberry32(20261202);
      const { main, sec, stars } = this.particleCounts;
      const total = main + sec + stars;
      // 8 floats per particle (32 bytes interleaved)
      const data = new Float32Array(total * 8);
      let idx = 0;

      // Helper to pick radius with authentic planetary ring structure (C, B, Cassini gap, A, Encke gap, F)
      const sampleRingRadius = () => {
        const u = rng();
        if (u < 0.08) {
          // C-Ring inner wisps
          return 1.18 + Math.pow(rng(), 0.85) * 0.38;
        } else if (u < 0.62) {
          // B-Ring luminous dense core
          return 1.56 + Math.pow(rng(), 1.05) * 0.82;
        } else if (u < 0.635) {
          // Cassini Division sparse dust
          return 2.38 + rng() * 0.20;
        } else if (u < 0.935) {
          // A-Ring with Encke gap exclusion
          let r = 2.58 + rng() * 0.66;
          if (Math.abs(r - 3.01) < 0.022 && rng() < 0.85) {
            r += (r > 3.01 ? 0.035 : -0.035);
          }
          return r;
        } else {
          // F-Ring braided luminous outer filament
          return 3.38 + gaussianRand(rng) * 0.024;
        }
      };

      // 1. Main Equatorial Ring Particles
      for (let i = 0; i < main; i++) {
        const r = sampleRingRadius();
        const theta = rng() * Math.PI * 2;
        // Subtle spiral density wave modulation on vertical scatter and brightness
        const wave = 0.5 + 0.5 * Math.cos(theta * 2.0 - r * 7.5);
        const thickness = r > 3.28 ? 0.014 : (0.015 + (r - 1.15) * 0.012);
        const yOff = gaussianRand(rng) * thickness;
        // Keplerian angular velocity: inner orbits faster than outer
        const speed = 0.24 / Math.pow(r, 1.35);

        const size = (0.010 + Math.pow(rng(), 3.2) * 0.024) * (r > 3.28 ? 1.15 : 1.0);
        // Subtle brightness tuned for 122K additive accumulation without blowing out
        let bright = (0.08 + Math.pow(rng(), 2.2) * 0.26) * (0.75 + 0.45 * wave);
        if (r > 1.56 && r < 2.38) bright *= 1.15;
        if (r > 3.30) bright *= 1.35; // luminous F-ring accent

        // Color temperature along radius + cyan resonance highlights
        let temp = clamp((r - 1.25) / 2.15 + gaussianRand(rng) * 0.09, 0.0, 1.0);
        if (r > 3.30) temp = clamp(0.75 + rng() * 0.25, 0.0, 1.0);

        data[idx++] = r;
        data[idx++] = theta;
        data[idx++] = yOff;
        data[idx++] = speed;
        data[idx++] = size;
        data[idx++] = bright;
        data[idx++] = temp;
        data[idx++] = 0.0; // layer 0
      }

      // 2. Secondary Inclined Astrolabe Belt
      for (let i = 0; i < sec; i++) {
        const r = 3.32 + gaussianRand(rng) * 0.26;
        const clampedR = clamp(r, 2.55, 4.25);
        const theta = rng() * Math.PI * 2;
        const yOff = gaussianRand(rng) * 0.036;
        const speed = -0.15 / Math.pow(clampedR, 1.25); // gentle counter-orbit for mesmerizing parallax
        const size = 0.009 + Math.pow(rng(), 3.0) * 0.020;
        const bright = 0.065 + Math.pow(rng(), 2.4) * 0.22;
        const temp = clamp(0.45 + rng() * 0.55, 0.0, 1.0);

        data[idx++] = clampedR;
        data[idx++] = theta;
        data[idx++] = yOff;
        data[idx++] = speed;
        data[idx++] = size;
        data[idx++] = bright;
        data[idx++] = temp;
        data[idx++] = 1.0; // layer 1
      }

      // 3. Deep-Space Ambient Starfield
      for (let i = 0; i < stars; i++) {
        const u = rng() * 2.0 - 1.0;
        const phi = rng() * Math.PI * 2;
        const rad = 18.0 + rng() * 26.0;
        const sinT = Math.sqrt(Math.max(0.0, 1.0 - u * u));
        const x = rad * sinT * Math.cos(phi);
        const y = rad * u;
        const z = rad * sinT * Math.sin(phi);

        const size = 0.032 + Math.pow(rng(), 4.2) * 0.095;
        const bright = 0.09 + Math.pow(rng(), 3.4) * 0.58;
        const temp = rng();

        data[idx++] = x;
        data[idx++] = y;
        data[idx++] = z;
        data[idx++] = rng(); // breathe phase
        data[idx++] = size;
        data[idx++] = bright;
        data[idx++] = temp;
        data[idx++] = 2.0; // layer 2
      }

      this.particleVao = gl.createVertexArray();
      this.particleVbo = gl.createBuffer();
      gl.bindVertexArray(this.particleVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.particleVbo);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);

      const stride = 8 * 4;
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 4, gl.FLOAT, false, stride, 0);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 4, gl.FLOAT, false, stride, 16);

      gl.bindVertexArray(null);
    }

    buildMeteorBuffer() {
      const gl = this.gl;
      this.meteorVao = gl.createVertexArray();
      this.meteorVbo = gl.createBuffer();
      gl.bindVertexArray(this.meteorVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.meteorVbo);
      gl.bufferData(gl.ARRAY_BUFFER, this.meteorFloatData.byteLength, gl.DYNAMIC_DRAW);

      const stride = 6 * 4;
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, stride, 0);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 3, gl.FLOAT, false, stride, 12);

      gl.bindVertexArray(null);
    }

    seedAmbientMeteors() {
      // Seed 3 serene shepherd comets gliding along the outer rings
      const angles = [0.6, 2.7, 4.9];
      angles.forEach((ang, i) => {
        const r = 2.48 + i * 0.46;
        const b = this.mainBasis;
        const c = Math.cos(ang), s = Math.sin(ang);
        const px = b.rx * r * c + b.fx * r * s;
        const py = b.ry * r * c + b.fy * r * s;
        const pz = b.rz * r * c + b.fz * r * s;
        this.spawnMeteorAt([px, py, pz], true);
      });
    }

    spawnMeteorAt(pos, isAmbient = false) {
      const b = this.mainBasis;
      let [x, y, z] = pos;
      let r = Math.hypot(x, y, z);
      if (r < 1.25) {
        const s = 1.45 / Math.max(r, 0.01);
        x *= s; y *= s; z *= s;
        r = 1.45;
      }
      if (r > 4.6) {
        const s = 4.2 / r;
        x *= s; y *= s; z *= s;
        r = 4.2;
      }

      // Tangential Keplerian velocity: cross(planeNormal, pos)
      let tx = b.ny * z - b.nz * y;
      let ty = b.nz * x - b.nx * z;
      let tz = b.nx * y - b.ny * x;
      const tLen = Math.hypot(tx, ty, tz) || 1;
      tx /= tLen; ty /= tLen; tz /= tLen;

      const mu = 3.2;
      const vCirc = Math.sqrt(mu / Math.max(r, 0.9));
      const speed = vCirc * (isAmbient ? 1.0 : (0.90 + Math.random() * 0.22));
      const vLift = isAmbient ? 0 : (Math.random() - 0.5) * 0.24;

      const trail = [];
      for (let i = 0; i < this.trailLen; i++) {
        trail.push([x, y, z]);
      }

      const meteor = {
        x, y, z,
        vx: tx * speed + b.nx * vLift,
        vy: ty * speed + b.ny * vLift,
        vz: tz * speed + b.nz * vLift,
        age: 0,
        maxAge: isAmbient ? 99999 : (5.5 + Math.random() * 2.5),
        ambient: isAmbient,
        trail,
        trailTimer: 0
      };

      if (this.meteors.length >= this.maxMeteors) {
        // Replace oldest non-ambient meteor
        const idx = this.meteors.findIndex((m) => !m.ambient);
        if (idx >= 0) this.meteors.splice(idx, 1);
        else this.meteors.shift();
      }
      this.meteors.push(meteor);
    }

    stepMeteors(dt) {
      const mu = 3.2;
      const eps2 = 0.36; // Softened potential prevents any singularity spike

      const accel = (x, y, z) => {
        const r2 = x * x + y * y + z * z + eps2;
        const invR3 = -mu / (r2 * Math.sqrt(r2));
        return [x * invR3, y * invR3, z * invR3];
      };

      for (let i = this.meteors.length - 1; i >= 0; i--) {
        const m = this.meteors[i];
        m.age += dt;
        if (!m.ambient && m.age > m.maxAge) {
          this.meteors.splice(i, 1);
          continue;
        }

        // Velocity Verlet symplectic integration
        const [ax1, ay1, az1] = accel(m.x, m.y, m.z);
        m.x += m.vx * dt + 0.5 * ax1 * dt * dt;
        m.y += m.vy * dt + 0.5 * ay1 * dt * dt;
        m.z += m.vz * dt + 0.5 * az1 * dt * dt;

        const [ax2, ay2, az2] = accel(m.x, m.y, m.z);
        m.vx += 0.5 * (ax1 + ax2) * dt;
        m.vy += 0.5 * (ay1 + ay2) * dt;
        m.vz += 0.5 * (az1 + az2) * dt;

        // Keep out of planet core cleanly
        const r = Math.hypot(m.x, m.y, m.z);
        if (r < 1.05) {
          const push = 1.05 / Math.max(r, 0.01);
          m.x *= push; m.y *= push; m.z *= push;
        }

        // Record smooth ribbon history
        m.trailTimer += dt;
        if (m.trailTimer >= 0.016) {
          m.trailTimer = 0;
          for (let j = this.trailLen - 1; j > 0; j--) {
            m.trail[j][0] = m.trail[j - 1][0];
            m.trail[j][1] = m.trail[j - 1][1];
            m.trail[j][2] = m.trail[j - 1][2];
          }
          m.trail[0][0] = m.x;
          m.trail[0][1] = m.y;
          m.trail[0][2] = m.z;
        }
      }

      // Pack into Float32Array
      const buf = this.meteorFloatData;
      buf.fill(0);
      let ptr = 0;
      for (let i = 0; i < this.meteors.length; i++) {
        const m = this.meteors[i];
        const lifeEnv = m.ambient
          ? 0.58
          : Math.min(m.age * 3.5, 1.0) * clamp((m.maxAge - m.age) / 1.4, 0.0, 1.0);

        for (let j = 0; j < this.trailLen; j++) {
          const frac = 1.0 - j / this.trailLen;
          const fade = Math.pow(frac, 2.3) * lifeEnv;
          const heat = j === 0 ? 1.0 : Math.pow(frac, 4.0) * 0.72;
          const size = j === 0 ? 0.068 : (0.016 + 0.036 * frac);

          buf[ptr++] = m.trail[j][0];
          buf[ptr++] = m.trail[j][1];
          buf[ptr++] = m.trail[j][2];
          buf[ptr++] = size;
          buf[ptr++] = fade;
          buf[ptr++] = heat;
        }
      }

      const gl = this.gl;
      gl.bindBuffer(gl.ARRAY_BUFFER, this.meteorVbo);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, buf);
    }

    raycastMainPlane(clientX, clientY) {
      const rect = this.canvas.getBoundingClientRect();
      const nx = ((clientX - rect.left) / Math.max(rect.width, 1)) * 2 - 1;
      const ny = 1 - ((clientY - rect.top) / Math.max(rect.height, 1)) * 2;
      const aspect = rect.width / Math.max(rect.height, 1);
      const tanHalf = Math.tan(this.fovY * 0.5);

      let dx = this.camFwd[0] + this.camRight[0] * (nx * aspect * tanHalf) + this.camUp[0] * (ny * tanHalf);
      let dy = this.camFwd[1] + this.camRight[1] * (nx * aspect * tanHalf) + this.camUp[1] * (ny * tanHalf);
      let dz = this.camFwd[2] + this.camRight[2] * (nx * aspect * tanHalf) + this.camUp[2] * (ny * tanHalf);
      const len = Math.hypot(dx, dy, dz) || 1;
      dx /= len; dy /= len; dz /= len;

      const b = this.mainBasis;
      const denom = dx * b.nx + dy * b.ny + dz * b.nz;
      if (Math.abs(denom) < 1e-4) return null;
      const t = -(this.camPos[0] * b.nx + this.camPos[1] * b.ny + this.camPos[2] * b.nz) / denom;
      if (t <= 0 || t > 30) return null;

      return [
        this.camPos[0] + dx * t,
        this.camPos[1] + dy * t,
        this.camPos[2] + dz * t
      ];
    }

    bindEvents() {
      const el = this.canvas;
      const onPointerDown = (e) => {
        if (this.sleeping || this.diveActive) return;
        this.dragging = true;
        this.dragMoved = false;
        this.pointerDownPos = { x: e.clientX, y: e.clientY };
        this.lastPointer = { x: e.clientX, y: e.clientY };
        el.classList.add('is-grabbing');
        if (el.setPointerCapture) {
          try { el.setPointerCapture(e.pointerId); } catch (_) {}
        }
      };

      const onPointerMove = (e) => {
        if (this.sleeping) return;
        const hit = this.raycastMainPlane(e.clientX, e.clientY);
        if (hit && Math.hypot(hit[0], hit[1], hit[2]) < 4.5) {
          this.cursorWorld = hit;
          this.cursorTargetActive = 1.0;
        } else {
          this.cursorTargetActive = 0.0;
        }

        if (!this.dragging) return;
        const dx = e.clientX - this.lastPointer.x;
        const dy = e.clientY - this.lastPointer.y;
        this.lastPointer = { x: e.clientX, y: e.clientY };

        if (Math.hypot(e.clientX - this.pointerDownPos.x, e.clientY - this.pointerDownPos.y) > 5) {
          this.dragMoved = true;
          this.onInteraction();
        }

        this.camTarget.yaw -= dx * 0.0055;
        this.camTarget.pitch = clamp(this.camTarget.pitch + dy * 0.0048, -1.15, 1.25);
        this.camVel.yaw = -dx * 0.0014;
        this.camVel.pitch = dy * 0.0012;
      };

      const onPointerUp = (e) => {
        if (!this.dragging) return;
        this.dragging = false;
        el.classList.remove('is-grabbing');
        if (!this.dragMoved && !this.sleeping && !this.diveActive) {
          const hit = this.raycastMainPlane(e.clientX, e.clientY);
          if (hit) {
            this.spawnMeteorAt(hit, false);
            this.onInteraction();
          }
        }
      };

      const onPointerLeave = () => {
        this.cursorTargetActive = 0.0;
      };

      const onWheel = (e) => {
        if (this.sleeping || this.diveActive) return;
        e.preventDefault();
        const delta = clamp(e.deltaY, -120, 120) * 0.005;
        this.camTarget.dist = clamp(this.camTarget.dist + delta, 5.0, 14.5);
        this.onInteraction();
      };

      el.addEventListener('pointerdown', onPointerDown);
      window.addEventListener('pointermove', onPointerMove, { passive: true });
      window.addEventListener('pointerup', onPointerUp);
      el.addEventListener('pointerleave', onPointerLeave);
      el.addEventListener('wheel', onWheel, { passive: false });
      window.addEventListener('resize', () => this.resize());
    }

    // ---- Public Controls ----
    resetOrbit() {
      this.camTarget.yaw = this.defaultCam.yaw;
      this.camTarget.pitch = this.defaultCam.pitch;
      this.camTarget.dist = this.defaultCam.dist;
      this.camVel.yaw = 0;
      this.camVel.pitch = 0;
    }

    togglePause() {
      this.paused = !this.paused;
      return this.paused;
    }

    setDestinationIntent(key) {
      if (key === 'notes') {
        this.intentTarget = { yaw: -0.14, pitch: 0.08, dist: -0.35, accent: 0.65 };
      } else if (key === 'projects') {
        this.intentTarget = { yaw: 0.16, pitch: -0.06, dist: -0.45, accent: 0.80 };
      } else if (key === 'about') {
        this.intentTarget = { yaw: 0.03, pitch: 0.15, dist: -0.28, accent: 0.52 };
      } else {
        this.intentTarget = { yaw: 0, pitch: 0, dist: 0, accent: 0 };
      }
    }

    setInnerTheme(mode) {
      this.diveColor = hexToRgb01(mode === 'dark' ? '#0B111C' : '#F7F9FA');
    }

    setDive(active, themeMode) {
      if (themeMode) this.setInnerTheme(themeMode);
      this.diveActive = active;
      if (active) {
        this.wake();
      }
    }

    sleep() {
      this.sleeping = true;
    }

    wake() {
      this.sleeping = false;
      this.lastTs = performance.now();
    }

    start() {
      if (this.rafId) return;
      this.lastTs = performance.now();
      const tick = (ts) => {
        this.rafId = requestAnimationFrame(tick);
        if (this.sleeping && this.diveProgress >= 0.999) return;
        const dt = Math.min((ts - this.lastTs) * 0.001, 0.05);
        this.lastTs = ts;
        this.update(dt);
        this.render();
      };
      this.rafId = requestAnimationFrame(tick);
    }

    update(dt) {
      // Smoothly interpolate dive progress
      const targetDive = this.diveActive ? 1.0 : 0.0;
      const diveSpeed = this.diveActive ? 7.2 : 5.2;
      this.diveProgress = lerp(this.diveProgress, targetDive, 1 - Math.exp(-diveSpeed * dt));
      if (!this.diveActive && this.diveProgress < 0.002) this.diveProgress = 0;

      // Damped inertia when not dragging
      if (!this.dragging) {
        this.camTarget.yaw += this.camVel.yaw;
        this.camTarget.pitch = clamp(this.camTarget.pitch + this.camVel.pitch, -1.15, 1.25);
        this.camVel.yaw *= Math.exp(-5.0 * dt);
        this.camVel.pitch *= Math.exp(-5.0 * dt);
        // Gentle autonomous astronomical drift
        if (!this.paused && !this.reducedMotion) {
          this.camTarget.yaw += dt * 0.022;
        }
      }

      // Smooth intent coupling
      const iEase = 1 - Math.exp(-5.5 * dt);
      this.intentOffset.yaw = lerp(this.intentOffset.yaw, this.intentTarget.yaw, iEase);
      this.intentOffset.pitch = lerp(this.intentOffset.pitch, this.intentTarget.pitch, iEase);
      this.intentOffset.dist = lerp(this.intentOffset.dist, this.intentTarget.dist, iEase);
      this.intentOffset.accent = lerp(this.intentOffset.accent, this.intentTarget.accent, iEase);

      // Camera damping
      const cEase = 1 - Math.exp(-6.5 * dt);
      this.cam.yaw = lerp(this.cam.yaw, this.camTarget.yaw, cEase);
      this.cam.pitch = lerp(this.cam.pitch, this.camTarget.pitch, cEase);
      this.cam.dist = lerp(this.cam.dist, this.camTarget.dist, cEase);

      this.cursorActive = lerp(this.cursorActive, this.cursorTargetActive, 1 - Math.exp(-8.0 * dt));

      if (!this.paused) {
        const timeScale = this.reducedMotion ? 0.25 : 1.0;
        const diveSurge = 1.0 + this.diveProgress * 1.8;
        this.simTime += dt * timeScale * diveSurge;
        this.stepMeteors(dt * timeScale);
      }

      // Compute final spherical camera position (diving smoothly inward toward the rings)
      const yaw = this.cam.yaw + this.intentOffset.yaw;
      const pitch = clamp(this.cam.pitch + this.intentOffset.pitch - this.diveProgress * 0.22, -1.25, 1.32);
      const dist = Math.max(1.9, this.cam.dist + this.intentOffset.dist - this.diveProgress * 3.6);

      const cp = Math.cos(pitch);
      this.camPos[0] = dist * cp * Math.sin(yaw);
      this.camPos[1] = dist * Math.sin(pitch);
      this.camPos[2] = dist * cp * Math.cos(yaw);

      const aspect = this.width / Math.max(this.height, 1);
      const liveFov = this.fovY + this.diveProgress * 0.24;
      mat4Perspective(this.projMat, liveFov, aspect, 0.1, 120.0);
      mat4LookAt(this.viewMat, this.camPos, [0, 0, 0], [0, 1, 0]);
      mat4Multiply(this.viewProjMat, this.projMat, this.viewMat);

      // Extract orthonormal camera basis from view matrix rows
      this.camRight[0] = this.viewMat[0]; this.camRight[1] = this.viewMat[4]; this.camRight[2] = this.viewMat[8];
      this.camUp[0]    = this.viewMat[1]; this.camUp[1]    = this.viewMat[5]; this.camUp[2]    = this.viewMat[9];
      this.camFwd[0]   = -this.viewMat[2]; this.camFwd[1]  = -this.viewMat[6]; this.camFwd[2]  = -this.viewMat[10];
      this.liveTanHalfFov = Math.tan(liveFov * 0.5);
    }

    render() {
      const gl = this.gl;
      if (!gl || !this.fbos.scene) return;

      const scene = this.fbos.scene;
      const bM = this.mainBasis;
      const bS = this.secBasis;

      // ---- PASS 1: Analytical Celestial Core + Ring Dust Veil + Astrolabe Guides ----
      gl.bindFramebuffer(gl.FRAMEBUFFER, scene.fbo);
      gl.viewport(0, 0, scene.width, scene.height);
      gl.disable(gl.BLEND);
      gl.useProgram(this.progStage);
      gl.bindVertexArray(this.emptyVao);

      gl.uniform2f(gl.getUniformLocation(this.progStage, 'uResolution'), scene.width, scene.height);
      gl.uniform3fv(gl.getUniformLocation(this.progStage, 'uCamPos'), this.camPos);
      gl.uniform3fv(gl.getUniformLocation(this.progStage, 'uCamRight'), this.camRight);
      gl.uniform3fv(gl.getUniformLocation(this.progStage, 'uCamUp'), this.camUp);
      gl.uniform3fv(gl.getUniformLocation(this.progStage, 'uCamFwd'), this.camFwd);
      gl.uniform1f(gl.getUniformLocation(this.progStage, 'uTanHalfFov'), this.liveTanHalfFov);
      gl.uniform1f(gl.getUniformLocation(this.progStage, 'uTime'), this.simTime);
      gl.uniform1f(gl.getUniformLocation(this.progStage, 'uAccentBoost'), this.intentOffset.accent);
      gl.uniform1f(gl.getUniformLocation(this.progStage, 'uDive'), this.diveProgress);
      gl.uniform3f(gl.getUniformLocation(this.progStage, 'uMainR'), bM.rx, bM.ry, bM.rz);
      gl.uniform3f(gl.getUniformLocation(this.progStage, 'uMainN'), bM.nx, bM.ny, bM.nz);
      gl.uniform3f(gl.getUniformLocation(this.progStage, 'uMainF'), bM.fx, bM.fy, bM.fz);
      gl.uniform3f(gl.getUniformLocation(this.progStage, 'uSecR'), bS.rx, bS.ry, bS.rz);
      gl.uniform3f(gl.getUniformLocation(this.progStage, 'uSecN'), bS.nx, bS.ny, bS.nz);
      gl.uniform3f(gl.getUniformLocation(this.progStage, 'uSecF'), bS.fx, bS.fy, bS.fz);

      gl.drawArrays(gl.TRIANGLES, 0, 3);

      // ---- PASS 2A: 160K+ Area-Conserving Keplerian Particles ----
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      gl.useProgram(this.progParticles);
      gl.bindVertexArray(this.particleVao);

      gl.uniformMatrix4fv(gl.getUniformLocation(this.progParticles, 'uViewProj'), false, this.viewProjMat);
      gl.uniform3fv(gl.getUniformLocation(this.progParticles, 'uCamPos'), this.camPos);
      gl.uniform1f(gl.getUniformLocation(this.progParticles, 'uTime'), this.simTime);
      gl.uniform1f(gl.getUniformLocation(this.progParticles, 'uDpr'), this.dpr);
      gl.uniform1f(gl.getUniformLocation(this.progParticles, 'uHeight'), scene.height);
      gl.uniform1f(gl.getUniformLocation(this.progParticles, 'uAccentBoost'), this.intentOffset.accent);
      gl.uniform1f(gl.getUniformLocation(this.progParticles, 'uDive'), this.diveProgress);
      gl.uniform3fv(gl.getUniformLocation(this.progParticles, 'uCursorWorld'), this.cursorWorld);
      gl.uniform1f(gl.getUniformLocation(this.progParticles, 'uCursorActive'), this.cursorActive);
      gl.uniform3f(gl.getUniformLocation(this.progParticles, 'uMainR'), bM.rx, bM.ry, bM.rz);
      gl.uniform3f(gl.getUniformLocation(this.progParticles, 'uMainN'), bM.nx, bM.ny, bM.nz);
      gl.uniform3f(gl.getUniformLocation(this.progParticles, 'uMainF'), bM.fx, bM.fy, bM.fz);
      gl.uniform3f(gl.getUniformLocation(this.progParticles, 'uSecR'), bS.rx, bS.ry, bS.rz);
      gl.uniform3f(gl.getUniformLocation(this.progParticles, 'uSecN'), bS.nx, bS.ny, bS.nz);
      gl.uniform3f(gl.getUniformLocation(this.progParticles, 'uSecF'), bS.fx, bS.fy, bS.fz);

      gl.drawArrays(gl.POINTS, 0, this.totalParticles);

      // ---- PASS 2B: Dynamic Velocity Verlet Orbital Meteors ----
      if (this.meteors.length > 0) {
        gl.useProgram(this.progMeteors);
        gl.bindVertexArray(this.meteorVao);
        gl.uniformMatrix4fv(gl.getUniformLocation(this.progMeteors, 'uViewProj'), false, this.viewProjMat);
        gl.uniform3fv(gl.getUniformLocation(this.progMeteors, 'uCamPos'), this.camPos);
        gl.uniform1f(gl.getUniformLocation(this.progMeteors, 'uDpr'), this.dpr);
        gl.uniform1f(gl.getUniformLocation(this.progMeteors, 'uHeight'), scene.height);
        gl.drawArrays(gl.POINTS, 0, this.meteors.length * this.trailLen);
      }

      // ---- PASS 3A: Anti-Firefly Soft-Knee Bloom Prefilter ----
      gl.disable(gl.BLEND);
      gl.bindVertexArray(this.emptyVao);
      const b0 = this.fbos.bloom[0];
      gl.bindFramebuffer(gl.FRAMEBUFFER, b0.fbo);
      gl.viewport(0, 0, b0.width, b0.height);
      gl.useProgram(this.progPrefilter);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, scene.tex);
      gl.uniform1i(gl.getUniformLocation(this.progPrefilter, 'uTex'), 0);
      gl.uniform2f(gl.getUniformLocation(this.progPrefilter, 'uTexelSize'), 1 / scene.width, 1 / scene.height);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      // ---- PASS 3B: 13-Tap Karis-Averaged Downsample Mip Chain ----
      gl.useProgram(this.progDown);
      const downTexLoc = gl.getUniformLocation(this.progDown, 'uTex');
      const downTsLoc = gl.getUniformLocation(this.progDown, 'uTexelSize');
      const downKarisLoc = gl.getUniformLocation(this.progDown, 'uUseKaris');

      for (let i = 1; i < this.fbos.bloom.length; i++) {
        const src = this.fbos.bloom[i - 1];
        const dst = this.fbos.bloom[i];
        gl.bindFramebuffer(gl.FRAMEBUFFER, dst.fbo);
        gl.viewport(0, 0, dst.width, dst.height);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, src.tex);
        gl.uniform1i(downTexLoc, 0);
        gl.uniform2f(downTsLoc, 1 / src.width, 1 / src.height);
        gl.uniform1i(downKarisLoc, i === 1 ? 1 : 0);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }

      // ---- PASS 3C: 9-Tap Smooth Tent Progressive Upsample ----
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      gl.useProgram(this.progUp);
      const upTexLoc = gl.getUniformLocation(this.progUp, 'uTex');
      const upTsLoc = gl.getUniformLocation(this.progUp, 'uTexelSize');

      for (let i = this.fbos.bloom.length - 1; i > 0; i--) {
        const src = this.fbos.bloom[i];
        const dst = this.fbos.bloom[i - 1];
        gl.bindFramebuffer(gl.FRAMEBUFFER, dst.fbo);
        gl.viewport(0, 0, dst.width, dst.height);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, src.tex);
        gl.uniform1i(upTexLoc, 0);
        gl.uniform2f(upTsLoc, 1 / src.width, 1 / src.height);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }

      // ---- PASS 4: ACES Filmic Composite + Dive Veil + Triangular Dither ----
      gl.disable(gl.BLEND);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, this.width, this.height);
      gl.useProgram(this.progComposite);

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, scene.tex);
      gl.uniform1i(gl.getUniformLocation(this.progComposite, 'uSceneTex'), 0);

      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, b0.tex);
      gl.uniform1i(gl.getUniformLocation(this.progComposite, 'uBloomTex'), 1);

      const bloomStr = 0.34 + this.intentOffset.accent * 0.10 + this.diveProgress * 0.18;
      gl.uniform1f(gl.getUniformLocation(this.progComposite, 'uBloomStrength'), bloomStr);
      gl.uniform1f(gl.getUniformLocation(this.progComposite, 'uDive'), this.diveProgress);
      gl.uniform3fv(gl.getUniformLocation(this.progComposite, 'uDiveColor'), this.diveColor);

      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
  }

  global.AstrolabeEngine = AstrolabeEngine;
})(window);
