export interface IrisTexture {
  angRes: number;
  radRes: number;
  /** 0..1 fine radial fibrous strands */
  fiber: Float32Array;
  /** 0..1 dark scooped stromal crypt pits */
  crypt: Float32Array;
  /** 0..1 concentric outer contraction furrow darkening */
  furrow: Float32Array;
  /** 0..1 irregular jagged collarette crown ridge around r ~ 0.41 */
  collarette: Float32Array;
}

export interface ScalarField {
  w: number;
  h: number;
  data: Float32Array;
  dir: Float32Array;
}

export interface LashStrand {
  /** Normalized lid parametric position 0 (medial) .. 1 (lateral) */
  t: number;
  /** Outward lean in normalized u units */
  dx: number;
  /** Vertical rise (negative = upward) or drop (positive = downward) */
  dy: number;
  /** Control point droop/sweep for natural curved eyelash curl */
  ctrlDx: number;
  ctrlDy: number;
  thickness: number;
  strength: number;
}

export interface EyeAssets {
  iris: IrisTexture;
  veins: { w: number; h: number; data: Float32Array };
  brow: ScalarField & { uMin: number; uMax: number; vMin: number; vMax: number };
  upperLashes: LashStrand[];
  lowerLashes: LashStrand[];
  grain: { size: number; data: Float32Array };
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp(v: number, lo = 0, hi = 1): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
}

/**
 * Deposit a soft anti-aliased line segment onto a float buffer.
 */
function splatSegment(
  buf: Float32Array,
  dirBuf: Float32Array | null,
  w: number,
  h: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  radius: number,
  weight: number,
  angleNorm = 0
): void {
  const minX = Math.max(0, Math.floor(Math.min(x0, x1) - radius - 1));
  const maxX = Math.min(w - 1, Math.ceil(Math.max(x0, x1) + radius + 1));
  const minY = Math.max(0, Math.floor(Math.min(y0, y1) - radius - 1));
  const maxY = Math.min(h - 1, Math.ceil(Math.max(y0, y1) + radius + 1));
  const vx = x1 - x0;
  const vy = y1 - y0;
  const len2 = vx * vx + vy * vy + 1e-6;
  const invR = 1 / Math.max(0.35, radius);

  for (let y = minY; y <= maxY; y++) {
    const row = y * w;
    for (let x = minX; x <= maxX; x++) {
      const px = x - x0;
      const py = y - y0;
      const t = clamp((px * vx + py * vy) / len2);
      const dx = px - vx * t;
      const dy = py - vy * t;
      const d = Math.hypot(dx, dy) * invR;
      if (d < 1) {
        const fall = (1 - d * d);
        const add = fall * fall * weight;
        const idx = row + x;
        const next = 1 - (1 - buf[idx]) * (1 - clamp(add));
        if (dirBuf && add > buf[idx] * 0.45) {
          dirBuf[idx] = angleNorm;
        }
        buf[idx] = next;
      }
    }
  }
}

/**
 * Seamless polar macro iris stroma generator.
 */
function buildIrisTexture(): IrisTexture {
  const angRes = 512;
  const radRes = 192;
  const rand = mulberry32(419083);

  // Random harmonic bank for seamless periodic radial striations
  const harmonics: Array<{ freq: number; phase: number; twist: number; amp: number }> = [];
  for (let i = 0; i < 38; i++) {
    const freq = Math.round(9 + Math.pow(rand(), 1.35) * 142);
    harmonics.push({
      freq,
      phase: rand() * Math.PI * 2,
      twist: (rand() - 0.5) * 10.5,
      amp: 1 / Math.pow(freq, 0.42),
    });
  }

  // Organic scalloped collarette ring radius around 0.415
  const collarette = new Float32Array(angRes);
  for (let ai = 0; ai < angRes; ai++) {
    const a = (ai / angRes) * Math.PI * 2;
    const wave =
      0.032 * Math.sin(a * 7 + 0.4) +
      0.022 * Math.sin(a * 13 - 1.7) +
      0.015 * Math.sin(a * 23 + 2.1) +
      0.009 * Math.sin(a * 37 - 0.8);
    collarette[ai] = 0.41 + wave;
  }

  // Smooth periodic noise table along angle for filament bundles
  const bundleA = new Float32Array(angRes);
  const bundleB = new Float32Array(angRes);
  for (let ai = 0; ai < angRes; ai++) {
    bundleA[ai] = rand();
    bundleB[ai] = rand();
  }

  const sampleWrap = (arr: Float32Array, pos: number) => {
    const wrapped = ((pos % angRes) + angRes) % angRes;
    const i0 = Math.floor(wrapped);
    const i1 = (i0 + 1) % angRes;
    const f = wrapped - i0;
    const sf = f * f * (3 - 2 * f);
    return arr[i0] * (1 - sf) + arr[i1] * sf;
  };

  const fiber = new Float32Array(angRes * radRes);
  const furrow = new Float32Array(angRes * radRes);

  for (let ai = 0; ai < angRes; ai++) {
    const a = (ai / angRes) * Math.PI * 2;
    const colR = collarette[ai];
    for (let ri = 0; ri < radRes; ri++) {
      const r = ri / (radRes - 1);
      // Slight gentle swirling twist mimicking interlaced collagen fibers
      const warpA = 4.2 * Math.sin(r * 9.5 + Math.sin(a * 6) * 1.4);
      const warpB = -3.8 * Math.cos(r * 11.2 - Math.cos(a * 8) * 1.2);
      const b1 = sampleWrap(bundleA, ai * 1.0 + warpA);
      const b2 = sampleWrap(bundleB, ai * 2.0 + warpB);

      let sum = 0;
      let norm = 0;
      for (let h = 0; h < harmonics.length; h++) {
        const hm = harmonics[h];
        const v = Math.sin(a * hm.freq + r * hm.twist + hm.phase);
        sum += v * hm.amp;
        norm += hm.amp;
      }
      const harmonicVal = 0.5 + 0.5 * (sum / norm);

      // Sharpen fine silky filament crests
      const ridge = Math.pow(clamp(harmonicVal * 0.62 + b1 * 0.24 + b2 * 0.14), 1.18);

      // Slightly tighter shimmering radial folds near pupil inner margin
      const pupillarySpokes =
        (0.5 + 0.5 * Math.sin(a * 54 + Math.sin(a * 9) * 1.6)) *
        smoothstep(colR + 0.04, 0.24, r);

      // Highlighted raised crown weaving right around the collarette ridge
      const collRidge = Math.exp(-Math.pow((r - colR) / 0.042, 2));

      fiber[ri * angRes + ai] = clamp(
        ridge * 0.78 + pupillarySpokes * 0.24 + collRidge * (0.28 + 0.28 * b1)
      );

      // Faint interrupted concentric contraction furrows in outer ciliary belt
      const f1 = Math.exp(-Math.pow((r - (0.69 + 0.015 * Math.sin(a * 5 + 0.8))) / 0.014, 2));
      const f2 = Math.exp(-Math.pow((r - (0.78 + 0.014 * Math.sin(a * 7 - 1.1))) / 0.013, 2));
      const f3 = Math.exp(-Math.pow((r - (0.855 + 0.01 * Math.cos(a * 6 + 2.0))) / 0.011, 2));
      const arcMask = smoothstep(0.18, 0.78, 0.5 + 0.5 * Math.sin(a * 4 - 0.6 + r * 3));
      const arcMask2 = smoothstep(0.25, 0.85, 0.5 + 0.5 * Math.cos(a * 5 + 1.4));
      furrow[ri * angRes + ai] = clamp((f1 * 0.62 + f2 * 0.58) * arcMask + f3 * 0.45 * arcMask2);
    }
  }

  // Fuchs' crypts: scattered radial almond-shaped deep dark pockets
  const crypt = new Float32Array(angRes * radRes);
  const cryptCount = 34;
  for (let c = 0; c < cryptCount; c++) {
    const ca = rand() * Math.PI * 2;
    const cr = 0.36 + rand() * 0.36;
    const ra = 0.045 + rand() * 0.075;
    const rr = 0.055 + rand() * 0.11;
    const depth = 0.35 + rand() * 0.52;

    for (let ri = 0; ri < radRes; ri++) {
      const r = ri / (radRes - 1);
      const dr = (r - cr) / rr;
      if (Math.abs(dr) > 1.2) continue;
      const taper = 1 - 0.42 * dr * dr;
      for (let ai = 0; ai < angRes; ai++) {
        const a = (ai / angRes) * Math.PI * 2;
        let da = Math.atan2(Math.sin(a - ca), Math.cos(a - ca));
        da /= Math.max(0.015, ra * Math.max(0.25, taper));
        const d2 = da * da + dr * dr;
        if (d2 < 1) {
          const val = (1 - d2) * (1 - d2) * depth;
          const idx = ri * angRes + ai;
          crypt[idx] = Math.min(1, crypt[idx] + val);
        }
      }
    }
  }

  return { angRes, radRes, fiber, crypt, furrow, collarette };
}

/**
 * Recursive organic meandering scleral capillary field.
 * UV maps horizontally across [-1.05, 1.05] and vertically across [-0.55, 0.55].
 */
function buildVeinMap(): { w: number; h: number; data: Float32Array } {
  const w = 256;
  const h = 128;
  const data = new Float32Array(w * h);
  const rand = mulberry32(99173);

  const growBranch = (
    x: number,
    y: number,
    angle: number,
    steps: number,
    stepLen: number,
    radius: number,
    weight: number,
    depth: number
  ) => {
    let cx = x;
    let cy = y;
    let ang = angle;
    for (let s = 0; s < steps; s++) {
      const frac = s / steps;
      ang += (rand() - 0.5) * (0.42 + depth * 0.12);
      // Slight gentle curve avoiding dead center pupil zone
      const nx = cx + Math.cos(ang) * stepLen;
      const ny = cy + Math.sin(ang) * stepLen;
      const rNow = radius * (1 - frac * 0.65);
      const wNow = weight * (1 - frac * 0.72);
      splatSegment(data, null, w, h, cx, cy, nx, ny, rNow, wNow);
      cx = nx;
      cy = ny;
      if (cx < -4 || cx > w + 4 || cy < -4 || cy > h + 4) break;

      if (depth < 2 && s > 4 && rand() < 0.19) {
        const forkSign = rand() < 0.5 ? -1 : 1;
        growBranch(
          cx,
          cy,
          ang + forkSign * (0.34 + rand() * 0.42),
          Math.max(6, Math.round((steps - s) * (0.58 + rand() * 0.28))),
          stepLen * 0.88,
          rNow * 0.76,
          wNow * 0.72,
          depth + 1
        );
      }
    }
  };

  // Medial corner vessels (slightly richer near lacrimal caruncle)
  for (let i = 0; i < 11; i++) {
    const startY = h * (0.28 + (i / 10) * 0.48 + (rand() - 0.5) * 0.06);
    const dir = (rand() - 0.5) * 0.58 + (h * 0.52 - startY) * 0.005;
    growBranch(
      w * (0.04 + rand() * 0.09),
      startY,
      dir,
      20 + Math.floor(rand() * 14),
      3.1,
      1.15 + rand() * 0.45,
      0.34 + rand() * 0.24,
      0
    );
  }

  // Lateral corner vessels (sweeping inward)
  for (let i = 0; i < 10; i++) {
    const startY = h * (0.24 + (i / 9) * 0.52 + (rand() - 0.5) * 0.06);
    const dir = Math.PI + (rand() - 0.5) * 0.55 - (h * 0.48 - startY) * 0.005;
    growBranch(
      w * (0.87 + rand() * 0.09),
      startY,
      dir,
      19 + Math.floor(rand() * 14),
      3.1,
      1.1 + rand() * 0.42,
      0.31 + rand() * 0.23,
      0
    );
  }

  return { w, h, data };
}

/**
 * Feathered brooding angled eyebrow baked onto a fast scalar + stroke-angle grid.
 */
function buildBrowField(): ScalarField & {
  uMin: number;
  uMax: number;
  vMin: number;
  vMax: number;
} {
  const w = 240;
  const h = 96;
  const uMin = -1.36;
  const uMax = 1.48;
  const vMin = -1.04;
  const vMax = -0.34;
  const data = new Float32Array(w * h);
  const dir = new Float32Array(w * h);
  const rand = mulberry32(77312);

  // Spine shape: fierce calm low inner head rising slightly to crisp arch, tapering outward
  const spineY = (t: number): number => {
    const rise = -0.575 - 0.205 * Math.pow(Math.sin(t * Math.PI * 0.72), 1.15);
    const tailDrop = 0.215 * Math.pow(smoothstep(0.68, 1.0, t), 1.55);
    return rise + tailDrop;
  };

  const spineThick = (t: number): number => {
    const head = smoothstep(0.0, 0.14, t);
    const tail = 1 - smoothstep(0.56, 1.0, t) * 0.88;
    return (0.092 - 0.022 * t) * (0.45 + 0.55 * head) * tail;
  };

  const toPx = (u: number) => ((u - uMin) / (uMax - uMin)) * (w - 1);
  const toPy = (v: number) => ((v - vMin) / (vMax - vMin)) * (h - 1);

  const hairCount = 275;
  for (let i = 0; i < hairCount; i++) {
    const t = Math.pow(rand(), 0.96);
    const u0 = -1.16 + t * 2.48 + (rand() - 0.5) * 0.04;
    const thick = spineThick(t);
    const offsetV = (rand() - 0.5) * 1.95 * thick;
    const v0 = spineY(t) + offsetV;

    // Medial hairs grow more vertically; mid/tail hairs lay sleekly outward
    let ang: number;
    if (t < 0.16) {
      ang = -1.08 + (t / 0.16) * 0.62 + (rand() - 0.5) * 0.28;
    } else if (t < 0.66) {
      const k = (t - 0.16) / 0.5;
      ang = -0.46 + k * 0.34 + (offsetV > 0 ? -0.14 : 0.12) + (rand() - 0.5) * 0.18;
    } else {
      const k = (t - 0.66) / 0.34;
      ang = -0.06 + k * 0.38 + (rand() - 0.5) * 0.14;
    }

    const len = (0.095 + rand() * 0.115) * (0.68 + 0.45 * (1 - t * 0.48));
    const u1 = u0 + Math.cos(ang) * len;
    const v1 = v0 + Math.sin(ang) * len;

    // Fade outer edges & medial tip softly so hairs look planted in skin
    const edgeFade = 1 - Math.min(1, Math.abs(offsetV) / (thick * 1.15));
    const endFade = smoothstep(0.0, 0.16, t) * (1 - smoothstep(0.84, 1.0, t) * 0.72);
    const weight = (0.28 + rand() * 0.48) * (0.4 + 0.6 * edgeFade) * (0.38 + 0.62 * endFade);
    const radius = 0.85 + rand() * 0.85;

    splatSegment(data, dir, w, h, toPx(u0), toPy(v0), toPx(u1), toPy(v1), radius, weight, ang);
  }

  return { w, h, uMin, uMax, vMin, vMax, data, dir };
}

/**
 * Parametric upper & lower eyelash strands with natural tuft clumping.
 */
function buildLashes(): { upperLashes: LashStrand[]; lowerLashes: LashStrand[] } {
  const rand = mulberry32(314159);
  const upperLashes: LashStrand[] = [];
  const lowerLashes: LashStrand[] = [];

  // Create ~15 slight tuft anchors so tips converge lightly like real eyelashes
  const upperCount = 40;
  for (let i = 0; i < upperCount; i++) {
    const baseT = 0.13 + (i / (upperCount - 1)) * 0.85;
    const t = clamp(baseT + (rand() - 0.5) * 0.012, 0.11, 0.99);
    const clumpBias = Math.sin(i * 1.85) * 0.028;

    // Shortest near inner tear duct, longest and sweeping boldly on outer arch
    const archLen = 0.11 + 0.215 * Math.pow(smoothstep(0.10, 0.82, t), 1.08) * (1 - 0.22 * smoothstep(0.90, 1.0, t));
    const len = archLen * (0.82 + rand() * 0.34);

    // Fan direction sweeps from leaning gently left medially to strongly outward laterally
    const fan = -0.34 + 1.38 * Math.pow(t, 1.12) + clumpBias;
    const dx = Math.sin(fan) * len * 1.08;
    const dy = -Math.cos(fan * 0.82) * len;

    // Subtle S/J outward lash curl (dips gently forward at root, hooks sharply upward toward tip)
    upperLashes.push({
      t,
      dx,
      dy,
      ctrlDx: dx * 0.54 + (t > 0.45 ? 0.026 : -0.01),
      ctrlDy: dy * 0.26,
      thickness: 0.015 + 0.011 * smoothstep(0.18, 0.78, t) * (0.8 + rand() * 0.35),
      strength: 0.72 + 0.28 * smoothstep(0.12, 0.48, t),
    });
  }

  // Finer, sparser, shorter lower lashes rooted slightly beneath the wet waterline
  const lowerCount = 24;
  for (let i = 0; i < lowerCount; i++) {
    const t = clamp(0.19 + (i / (lowerCount - 1)) * 0.76 + (rand() - 0.5) * 0.016, 0.17, 0.96);
    const archLen = 0.068 + 0.072 * Math.sin(smoothstep(0.15, 0.96, t) * Math.PI);
    const len = archLen * (0.78 + rand() * 0.38);
    const fan = -0.32 + 1.18 * t + Math.sin(i * 2.1) * 0.04;
    const dx = Math.sin(fan) * len * 0.95;
    const dy = Math.cos(fan * 0.75) * len;

    lowerLashes.push({
      t,
      dx,
      dy,
      ctrlDx: dx * 0.52,
      ctrlDy: dy * 0.34,
      thickness: 0.011 + rand() * 0.005,
      strength: 0.44 + 0.3 * smoothstep(0.22, 0.72, t),
    });
  }

  return { upperLashes, lowerLashes };
}

function buildGrain(size = 128): { size: number; data: Float32Array } {
  const rand = mulberry32(55109);
  const data = new Float32Array(size * size);
  for (let i = 0; i < data.length; i++) {
    data[i] = rand() - 0.5;
  }
  return { size, data };
}

let cachedAssets: EyeAssets | null = null;

export function getEyeAssets(): EyeAssets {
  if (!cachedAssets) {
    const { upperLashes, lowerLashes } = buildLashes();
    cachedAssets = {
      iris: buildIrisTexture(),
      veins: buildVeinMap(),
      brow: buildBrowField(),
      upperLashes,
      lowerLashes,
      grain: buildGrain(128),
    };
  }
  return cachedAssets;
}
