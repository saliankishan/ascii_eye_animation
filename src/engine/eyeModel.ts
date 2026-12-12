import {
  ASCII_RAMP,
  EyeStage,
  GLITCH_INDICES,
  GLYPH_DIR,
  RAMP_LEN,
} from './asciiRamps';
import { EyeAssets, getEyeAssets, LashStrand } from './textures';

export interface EyeGridOutput {
  cols: number;
  rows: number;
  /** Tightly packed RGBA bytes per cell: r, g, b, glyphIndex (0..255) */
  cells: Uint8Array;
  /** Per-cell soft optical bloom weight (0..255) for crimson/specular glow */
  glow: Uint8Array;
  /** Normalized flash tint (0..1) for subtle viewport aura sync */
  auraEnergy: number;
  /** True during Tsukuyomi negative-inversion pulse frames */
  invertPulse: boolean;
}

const U_MIN = -0.96; // inner medial corner (lacrimal tear duct)
const U_MAX = 0.98;  // outer lateral corner
const U_SPAN = U_MAX - U_MIN;
const IRIS_RADIUS = 0.405;

// Dynamic compact lash buffer dims (updated smoothly each frame in ~0.12ms)
const LASH_W = 192;
const LASH_H = 112;
const LASH_U_MIN = -1.16;
const LASH_U_MAX = 1.44;
const LASH_V_MIN = -0.78;
const LASH_V_MAX = 0.68;

const TWO_PI = Math.PI * 2;
const GLITCH_DURATION = 1.28;

function clamp(v: number, lo = 0, hi = 1): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
}

/** Polynomial smooth minimum for silky liquid blade-to-ring fillets */
function smin(a: number, b: number, k: number): number {
  const h = clamp(0.5 + (0.5 * (b - a)) / k, 0, 1);
  return b * (1 - h) + a * h - k * h * (1 - h);
}

/** Fast deterministic hash returning 0..1 */
function hash21(x: number, y: number, seed: number): number {
  let n = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

/** Eyelid vertical bounds in normalized eye coordinates */
function sampleLid(
  t: number,
  blink: number,
  gazeY: number,
  squint: number
): { upper: number; lower: number; base: number } {
  const ct = clamp(t, 0, 1);
  const sBase = ct * ct * (3 - 2 * ct);
  // Subtle natural canthal tilt (medial corner dipped, lateral slightly swept upward)
  const base = 0.068 * (1 - sBase) + -0.028 * sBase;

  // Peak upper eyelid slightly medial (t ~ 0.43), fullest lower scoop slightly lateral (t ~ 0.58)
  const sUp = Math.pow(ct, 0.78) * Math.pow(1 - ct, 1.04) * 3.62;
  const sLo = Math.pow(ct, 1.08) * Math.pow(1 - ct, 0.76) * 3.64;

  // Natural dainty lacrimal rounding bay tucked tightly at the inner tear duct
  const ductBay = 0.030 * Math.exp(-Math.pow((ct - 0.055) / 0.048, 2));

  // Lid-globe vertical coupling: upper lid lifts as you gaze upward, drapes slightly gazing down
  const openUp = (0.388 - gazeY * 0.072 - squint * 0.048) * sUp + ductBay * 0.48;
  const openLo = (0.326 + Math.max(0, gazeY) * 0.036 - squint * 0.052) * sLo + ductBay * 0.44;

  // Real human blinks lower the upper lid ~87% of the span and lift the lower lid ~13%
  const meet = base + openLo * 0.74;
  const upper = lerp(base - openUp, meet, blink);
  const lower = lerp(base + openLo, meet, blink);
  return { upper, lower, base };
}

/** Map a stroke angle (radians in screen coords where +y is down) to a directional ASCII glyph */
function angleToSlashGlyph(ang: number): number {
  const a = ((ang % Math.PI) + Math.PI) % Math.PI; // 0 .. PI
  if (a < 0.28 || a > Math.PI - 0.28) return GLYPH_DIR.dash;
  if (a < 1.18) return GLYPH_DIR.backslash;
  if (a < 1.96) return GLYPH_DIR.pipe;
  return GLYPH_DIR.slash;
}

export class CrimsonEyeEngine {
  private assets: EyeAssets;

  public stage: EyeStage = 0;
  public glitchRemaining = 0;

  // Target pointer gaze normalized roughly in [-1.25, +1.25]
  private targetGazeX = 0;
  private targetGazeY = 0;
  private gazeX = 0;
  private gazeY = 0;
  private velGazeX = 0;
  private velGazeY = 0;

  // Micro-saccades (subtle natural ocular tremor/fixation shift)
  private time = 0;
  private saccadeTimer = 1.4;
  private saccadeX = 0;
  private saccadeY = 0;
  private saccadeCurX = 0;
  private saccadeCurY = 0;

  // Idle pointer wanders gracefully if user hasn't moved cursor yet
  private hasPointerMoved = false;

  // Blink state
  private blinkTimer = 3.8;
  private blinkPhase = -1; // -1 inactive, else elapsed seconds
  private blinkAmount = 0;
  private readonly blinkCloseDur = 0.082;
  private readonly blinkHoldDur = 0.026;
  private readonly blinkOpenDur = 0.168;

  // Awakening dynamics (rotational burst, radial chakra flare, pupil snap, subtle tension squint)
  private irisAngle = 0;
  private irisSpinVel = 0;
  private pulse = 0; // 0..1 decaying flare wave
  private pulseRadius = 0;
  private pupilScale = 1.0;
  private pupilVel = 0;
  private squint = 0;
  private stageBlendIntensity = 0; // 0 dormant -> 1 full sharingan luminance
  private mangekyoMix = 0;

  // Snapshot stage shown flickering mid-glitch before settling to dormant
  private glitchFromStage: EyeStage = 4;

  // Reusable packed output buffers
  private cols = 0;
  private rows = 0;
  private cells = new Uint8Array(0);
  private glow = new Uint8Array(0);

  // Per-column cached eyelid height profiles
  private colU = new Float32Array(0);
  private colT = new Float32Array(0);
  private colUpper = new Float32Array(0);
  private colLower = new Float32Array(0);
  private colBase = new Float32Array(0);

  // Dynamic compact lash buffer (baked once per frame from current lid profile)
  private lashMask = new Float32Array(LASH_W * LASH_H);
  private lashDir = new Float32Array(LASH_W * LASH_H);

  // Horizontal glitch tear offsets per row
  private rowShift = new Int16Array(0);
  private rowGlitchAmt = new Float32Array(0);

  constructor() {
    this.assets = getEyeAssets();
  }

  public isGlitching(): boolean {
    return this.glitchRemaining > 0;
  }

  public setPointerNormalized(nx: number, ny: number): void {
    this.hasPointerMoved = true;
    // Soft radial tanh compression feels more realistic near far viewport corners
    const dist = Math.hypot(nx, ny);
    const maxR = 1.15;
    if (dist > 0.0001) {
      const compressed = Math.tanh(dist * 0.92) * maxR;
      this.targetGazeX = (nx / dist) * compressed;
      this.targetGazeY = (ny / dist) * compressed;
    } else {
      this.targetGazeX = 0;
      this.targetGazeY = 0;
    }
  }

  public triggerBlink(): void {
    if (this.blinkPhase < 0 || this.blinkPhase > this.blinkCloseDur + this.blinkHoldDur) {
      this.blinkPhase = 0;
    }
  }

  /**
   * Advance form cyclically: 0 -> 1 -> 2 -> 3 -> 4 -> GLITCH -> 0.
   * Returns an event descriptor for synchronized audio / HUD feedback.
   */
  public advanceStage(): { event: 'awaken' | 'glitch' | 'ignored'; stage: EyeStage } {
    if (this.glitchRemaining > 0) {
      return { event: 'ignored', stage: this.stage };
    }
    if (this.stage === 4) {
      this.startGlitchReset();
      return { event: 'glitch', stage: 0 };
    }
    const next = (this.stage + 1) as EyeStage;
    this.setStage(next);
    return { event: 'awaken', stage: next };
  }

  public setStage(next: EyeStage): void {
    if (this.glitchRemaining > 0) return;
    if (next === this.stage) {
      // Gentle reactive flare if clicking the already active indicator
      this.pulse = 0.65;
      this.pulseRadius = 0.14;
      this.irisSpinVel += next === 0 ? 0 : 4.2;
      this.pupilVel -= 3.0;
      return;
    }
    this.stage = next;
    this.pulse = 1.0;
    this.pulseRadius = 0.08;
    // Snappy iconic Sharingan spin burst on awakening (stronger & deeper for Mangekyo)
    if (next > 0) {
      this.irisSpinVel = next === 4 ? 10.6 : 5.4 + next * 1.15;
    } else {
      this.irisSpinVel = -2.2;
    }
    // Brief sharp reflexive pupil constriction
    this.pupilVel = -4.6;
  }

  public startGlitchReset(): boolean {
    if (this.glitchRemaining > 0) return false;
    this.glitchFromStage = this.stage === 0 ? 4 : this.stage;
    this.stage = 0;
    this.glitchRemaining = GLITCH_DURATION;
    this.irisSpinVel = -14.5;
    this.pulse = 1.0;
    this.pulseRadius = 0.1;
    this.pupilVel = 4.2;
    return true;
  }

  private ensureSize(cols: number, rows: number): void {
    if (this.cols === cols && this.rows === rows) return;
    this.cols = cols;
    this.rows = rows;
    this.cells = new Uint8Array(cols * rows * 4);
    this.glow = new Uint8Array(cols * rows);
    this.colU = new Float32Array(cols);
    this.colT = new Float32Array(cols);
    this.colUpper = new Float32Array(cols);
    this.colLower = new Float32Array(cols);
    this.colBase = new Float32Array(cols);
    this.rowShift = new Int16Array(rows);
    this.rowGlitchAmt = new Float32Array(rows);
  }

  public step(rawDt: number): void {
    const dt = Math.min(rawDt, 0.05);
    this.time += dt;

    // Gentle watchful drift before first pointer interaction so the page immediately feels alive
    let goalX = this.targetGazeX;
    let goalY = this.targetGazeY;
    if (!this.hasPointerMoved) {
      goalX = Math.sin(this.time * 0.55) * 0.24 + Math.sin(this.time * 0.21) * 0.12;
      goalY = Math.cos(this.time * 0.43) * 0.11;
    }

    // Subtle human fixation micro-saccades
    this.saccadeTimer -= dt;
    if (this.saccadeTimer <= 0) {
      this.saccadeTimer = 0.65 + hash21(Math.floor(this.time * 100), 17, 3) * 1.95;
      const amp = this.stage === 4 ? 0.012 : 0.022;
      this.saccadeX = (hash21(Math.floor(this.time * 131), 31, 7) - 0.5) * 2 * amp;
      this.saccadeY = (hash21(Math.floor(this.time * 173), 59, 11) - 0.5) * 1.6 * amp;
    }
    const sacFollow = 1 - Math.exp(-26 * dt);
    this.saccadeCurX += (this.saccadeX - this.saccadeCurX) * sacFollow;
    this.saccadeCurY += (this.saccadeY - this.saccadeCurY) * sacFollow;

    // Critically-damped spring gaze tracking (responsive snap without robotic twitch)
    const stiffness = 135;
    const damping = 21;
    const ax = (goalX - this.gazeX) * stiffness - this.velGazeX * damping;
    const ay = (goalY - this.gazeY) * stiffness - this.velGazeY * damping;
    this.velGazeX += ax * dt;
    this.velGazeY += ay * dt;
    this.gazeX += this.velGazeX * dt;
    this.gazeY += this.velGazeY * dt;

    const gazeSpeed = Math.hypot(this.velGazeX, this.velGazeY);

    // Blink schedule & asymmetric lid easing
    if (this.blinkPhase < 0) {
      this.blinkTimer -= dt;
      if (this.blinkTimer <= 0 && this.glitchRemaining <= 0) {
        this.blinkPhase = 0;
        const r = hash21(Math.floor(this.time * 60), this.stage, 91);
        this.blinkTimer = 3.4 + r * 3.8;
      }
      this.blinkAmount = 0;
    } else {
      this.blinkPhase += dt;
      const tClose = this.blinkCloseDur;
      const tHold = tClose + this.blinkHoldDur;
      const tTotal = tHold + this.blinkOpenDur;
      if (this.blinkPhase < tClose) {
        const p = this.blinkPhase / tClose;
        this.blinkAmount = p * p * (2.4 - 1.4 * p);
      } else if (this.blinkPhase < tHold) {
        this.blinkAmount = 1;
      } else if (this.blinkPhase < tTotal) {
        const p = (this.blinkPhase - tHold) / this.blinkOpenDur;
        this.blinkAmount = Math.pow(1 - p, 2.25);
      } else {
        this.blinkPhase = -1;
        this.blinkAmount = 0;
      }
    }

    // Glitch timer decay
    if (this.glitchRemaining > 0) {
      this.glitchRemaining = Math.max(0, this.glitchRemaining - dt);
    }

    // Hypnotic subtle slow drift spin when awakened + reactive inertia on sharp gaze shifts
    const baseDrift =
      this.stage === 0 ? 0.0 : this.stage === 4 ? 0.24 : 0.14 + this.stage * 0.045;
    if (this.stage > 0 && gazeSpeed > 1.35) {
      this.irisSpinVel += Math.min(gazeSpeed - 1.35, 3.0) * dt * 2.2;
    }
    this.irisSpinVel *= Math.exp(-3.4 * dt);
    this.irisAngle += (baseDrift + this.irisSpinVel) * dt;

    // Awakening radial flare expansion
    if (this.pulse > 0.001) {
      this.pulse *= Math.exp(-2.85 * dt);
      this.pulseRadius += dt * 1.65;
    } else {
      this.pulse = 0;
    }

    // Subtle organic hippus (breathing pupil radius) + stage tightness
    const targetPupil =
      (this.stage === 0 ? 1.0 : this.stage === 4 ? 0.92 : 0.88) +
      0.042 * Math.sin(this.time * 1.45) +
      0.02 * Math.sin(this.time * 2.8 + 1.1);
    const pAcc = (targetPupil - this.pupilScale) * 58 - this.pupilVel * 11;
    this.pupilVel += pAcc * dt;
    this.pupilScale = clamp(this.pupilScale + this.pupilVel * dt, 0.58, 1.28);

    // Subtle focused narrowing on higher stages and momentarily during awakening flare
    const targetSquint =
      (this.stage === 0 ? 0.0 : this.stage === 4 ? 0.34 : 0.06 * this.stage) + this.pulse * 0.28;
    this.squint += (targetSquint - this.squint) * (1 - Math.exp(-8.5 * dt));

    const targetIntensity = this.stage === 0 ? 0.0 : 0.52 + this.stage * 0.12;
    this.stageBlendIntensity += (targetIntensity - this.stageBlendIntensity) * (1 - Math.exp(-6.5 * dt));

    const targetMgk = this.stage === 4 ? 1.0 : 0.0;
    this.mangekyoMix += (targetMgk - this.mangekyoMix) * (1 - Math.exp(-9.0 * dt));
  }

  /** Rasterize the 64 curved parametric eyelashes attached to the live eyelid contours */
  private bakeLashes(blink: number, gazeY: number, squint: number): void {
    const mask = this.lashMask;
    const dir = this.lashDir;
    mask.fill(0);

    const invU = (LASH_W - 1) / (LASH_U_MAX - LASH_U_MIN);
    const invV = (LASH_H - 1) / (LASH_V_MAX - LASH_V_MIN);

    const drawSet = (strands: LashStrand[], isUpper: boolean) => {
      const segs = 6;
      // During a blink, upper lashes pitch downward cleanly as the lid sweeps shut
      const upperPitchY = isUpper ? lerp(1.0, -0.58, smoothstep(0.15, 0.98, blink)) : lerp(1.0, 0.62, blink);
      const upperReachX = isUpper ? lerp(1.0, 0.82, blink) : 1.0;

      for (let i = 0; i < strands.length; i++) {
        const s = strands[i];
        const u0 = U_MIN + s.t * U_SPAN;
        const lid = sampleLid(s.t, blink, gazeY, squint);
        // Offset lower lashes gracefully right beneath the luminous wet waterline!
        const v0 = isUpper ? lid.upper - 0.004 : lid.lower + 0.036 * (1 - blink * 0.72);

        const cu = u0 + s.ctrlDx * upperReachX;
        const cv = v0 + s.ctrlDy * upperPitchY;
        const u2 = u0 + s.dx * upperReachX;
        const v2 = v0 + s.dy * upperPitchY;

        let pu = u0;
        let pv = v0;
        for (let k = 1; k <= segs; k++) {
          const f = k / segs;
          const om = 1 - f;
          const nu = om * om * u0 + 2 * om * f * cu + f * f * u2;
          const nv = om * om * v0 + 2 * om * f * cv + f * f * v2;

          const x0 = (pu - LASH_U_MIN) * invU;
          const y0 = (pv - LASH_V_MIN) * invV;
          const x1 = (nu - LASH_U_MIN) * invU;
          const y1 = (nv - LASH_V_MIN) * invV;

          // Taper smoothly from bold velvet lash root to needle-fine feathered tip
          const rad = s.thickness * invU * (1.08 - f * 0.78);
          const wt = s.strength * (1.0 - f * 0.56);
          const ang = Math.atan2(nv - pv, nu - pu);

          const minX = Math.max(0, Math.floor(Math.min(x0, x1) - rad - 0.8));
          const maxX = Math.min(LASH_W - 1, Math.ceil(Math.max(x0, x1) + rad + 0.8));
          const minY = Math.max(0, Math.floor(Math.min(y0, y1) - rad - 0.8));
          const maxY = Math.min(LASH_H - 1, Math.ceil(Math.max(y0, y1) + rad + 0.8));

          const vx = x1 - x0;
          const vy = y1 - y0;
          const len2 = vx * vx + vy * vy + 1e-5;
          const invR = 1 / Math.max(0.55, rad);

          for (let y = minY; y <= maxY; y++) {
            const row = y * LASH_W;
            for (let x = minX; x <= maxX; x++) {
              const px = x - x0;
              const py = y - y0;
              const proj = clamp((px * vx + py * vy) / len2);
              const d = Math.hypot(px - vx * proj, py - vy * proj) * invR;
              if (d < 1) {
                const a = (1 - d * d) * wt;
                const idx = row + x;
                if (a > mask[idx]) {
                  mask[idx] = a;
                  dir[idx] = ang;
                }
              }
            }
          }

          pu = nu;
          pv = nv;
        }
      }
    };

    drawSet(this.assets.upperLashes, true);
    drawSet(this.assets.lowerLashes, false);
  }

  /**
   * Evaluate crisp anti-aliased signed distance (negative = solid black ink seal)
   * for the Sharingan tomoe (stages 1-3) and Itachi Mangekyo Sharingan (stage 4).
   */
  private evalSealSDF(
    lx: number,
    ly: number,
    r: number,
    a: number,
    stage: EyeStage
  ): number {
    if (stage === 0) return 10;

    if (stage === 1 || stage === 2 || stage === 3) {
      const rOrbit = 0.568;
      // Sleek crisp orbital connecting ring
      let dMin = Math.abs(r - rOrbit) - 0.015;

      const headR = 0.114;
      const tailSpan = 0.86;
      const step = TWO_PI / stage;

      for (let n = 0; n < stage; n++) {
        const baseA = n * step - Math.PI * 0.5;
        const hx = rOrbit * Math.cos(baseA);
        const hy = rOrbit * Math.sin(baseA);
        // Perfect plump circular tomoe head
        const dHead = Math.hypot(lx - hx, ly - hy) - headR;
        if (dHead < dMin) dMin = dHead;

        // Graceful swept tapering curved comma tail extending trailing along orbit
        const diff = Math.atan2(Math.sin(a - baseA), Math.cos(a - baseA));
        if (diff >= -0.05 && diff <= tailSpan) {
          const s = clamp(diff / tailSpan, 0, 1);
          // Slight outward arch pulling delicately inward toward the needle-sharp tip
          const rSpine = rOrbit + 0.052 * Math.sin(s * Math.PI * 0.92) - 0.032 * s * s;
          const halfW = headR * 0.96 * Math.pow(1 - s, 1.48);
          const dTail = Math.abs(r - rSpine) - halfW;
          if (dTail < dMin) dMin = dTail;
        }
      }
      return dMin;
    }

    // Stage 4: Iconic Itachi Uchiha 3-blade pinwheel Mangekyo Sharingan
    const dHub = r - 0.226;
    const dOuterRing = 0.848 - r;

    const uR = clamp((r - 0.16) / (0.87 - 0.16), 0, 1);
    // Bold signature pinwheel swirl sweeping gracefully from hub into the thick black perimeter ring
    const swirl = 1.38 * Math.pow(uR, 1.15);
    const rel = a - swirl;
    const sec = Math.atan2(Math.sin(rel * 3), Math.cos(rel * 3)) / 3; // [-pi/3, pi/3]

    const centerShift = 0.075 * Math.sin(uR * Math.PI * 0.92);
    const delta = sec - centerShift;

    // Sleek concave inner lead curve + muscular swirling outer scythe hook flaring into outer ring
    const rimFlare = 0.28 * Math.pow(smoothstep(0.55, 1.0, uR), 1.65);
    const hubFlare = 0.18 * Math.pow(1 - uR, 2.4);
    const wLead = 0.165 + 0.085 * uR + hubFlare;
    const wTrail = 0.165 + 0.175 * Math.sin(uR * Math.PI * 0.88) + rimFlare + hubFlare;

    const dAng = delta >= 0 ? delta - wLead : -delta - wTrail;
    const dBlade = dAng * Math.max(0.24, r);

    // Smooth-min produces clean curved liquid fillets uniting hub, 3 blades, and thick outer band
    let seal = smin(dHub, dBlade, 0.068);
    seal = smin(seal, dOuterRing, 0.076);

    // Carve the sharp glowing crimson pinhole right at dead center of the pupil
    const dPin = 0.094 - r;
    return Math.max(seal, dPin);
  }

  public renderGrid(
    cols: number,
    rows: number,
    viewW: number,
    viewH: number
  ): EyeGridOutput {
    this.ensureSize(cols, rows);

    const cells = this.cells;
    const glow = this.glow;
    const assets = this.assets;
    const irisTex = assets.iris;
    const veins = assets.veins;
    const brow = assets.brow;
    const grain = assets.grain;
    const grainMask = grain.size - 1;

    // Glitch timing envelope (1 -> 0)
    const gNorm = this.glitchRemaining / GLITCH_DURATION;
    const isGlitch = gNorm > 0;
    const glitchTick = Math.floor(this.time * 26);

    // Stark brief Tsukuyomi negative-inversion flash frames during early/mid fracture
    const invertPulse =
      isGlitch &&
      ((gNorm > 0.84 && gNorm < 0.94) ||
        (gNorm > 0.58 && gNorm < 0.64));

    // Flicker momentarily shut during glitch reboot snap just before recovering dormant form
    let effBlink = this.blinkAmount;
    if (isGlitch && gNorm > 0.22 && gNorm < 0.36) {
      effBlink = Math.max(effBlink, smoothstep(0.36, 0.27, gNorm));
    } else if (isGlitch && gNorm <= 0.22 && gNorm > 0.11) {
      effBlink = Math.max(effBlink, smoothstep(0.11, 0.22, gNorm));
    }

    // Active rendered seal stage (flickers chaotically between forms mid-glitch)
    let activeStage: EyeStage = this.stage;
    if (isGlitch) {
      if (gNorm > 0.56) {
        activeStage = hash21(glitchTick, 5, 19) < 0.72 ? this.glitchFromStage : 3;
      } else if (gNorm > 0.28) {
        activeStage = (Math.floor(hash21(glitchTick, 9, 43) * 5) as EyeStage);
      } else {
        activeStage = 0;
      }
    }

    const gx = clamp(this.gazeX + this.saccadeCurX, -1.15, 1.15);
    const gy = clamp(this.gazeY + this.saccadeCurY, -1.0, 1.0);

    // Physical uniform coordinate scalar so iris is a TRUE geometric circle on any screen ratio
    const unit = Math.min(viewW * 0.325, viewH * 0.50);
    const cx = viewW * 0.5;
    // Slight downward optical balance leaving breathing space for the brooding angled eyebrow above
    const cy = viewH * 0.535;
    const cellW = viewW / cols;
    const cellH = viewH / rows;
    const invUnit = 1 / Math.max(1, unit);

    // Precompute vertical lid contour bounds per ASCII column
    for (let x = 0; x < cols; x++) {
      const px = (x + 0.5) * cellW;
      const u = (px - cx) * invUnit;
      const t = (u - U_MIN) / U_SPAN;
      this.colU[x] = u;
      this.colT[x] = t;
      const lid = sampleLid(t, effBlink, gy, this.squint);
      this.colUpper[x] = lid.upper;
      this.colLower[x] = lid.lower;
      this.colBase[x] = lid.base;
    }

    // Update curved dynamic lashes anchored tightly to current lid contour
    this.bakeLashes(effBlink, gy, this.squint);

    // Prepare glitch horizontal slice tearing table
    if (isGlitch) {
      const bandHeight = Math.max(2, Math.round(rows / 15));
      for (let y = 0; y < rows; y++) {
        const band = Math.floor(y / bandHeight);
        const h1 = hash21(band, glitchTick, 101);
        const h2 = hash21(y, glitchTick, 211);
        if (h1 < 0.42 * (0.35 + gNorm * 0.85)) {
          const mag = (hash21(band, glitchTick, 307) - 0.5) * 2 * cols * 0.24 * gNorm;
          this.rowShift[y] = Math.round(mag + (h2 - 0.5) * 3 * gNorm);
          this.rowGlitchAmt[y] = clamp((0.35 + h1) * gNorm);
        } else if (h2 < 0.08 * gNorm) {
          this.rowShift[y] = Math.round((hash21(y, glitchTick, 409) - 0.5) * cols * 0.12 * gNorm);
          this.rowGlitchAmt[y] = 0.5 * gNorm;
        } else {
          this.rowShift[y] = 0;
          this.rowGlitchAmt[y] = 0;
        }
      }
    }

    // 3D eyeball rotation projection parameters (resting gently tucked beneath upper lid arch)
    const irisCx = gx * 0.305 + 0.02;
    const irisCy = gy * 0.145 - 0.062;
    const gazeMag = Math.min(0.95, Math.hypot(gx * 0.56, gy * 0.48));
    const foreshorten = Math.sqrt(Math.max(0.72, 1 - gazeMag * gazeMag * 0.32));
    const gDirX = gazeMag > 0.001 ? (gx * 0.56) / gazeMag : 1;
    const gDirY = gazeMag > 0.001 ? (gy * 0.48) / gazeMag : 0;

    // Slight corneal specular drift (less than iris plane because glass dome floats in front)
    const specCx = irisCx * 0.74;
    const specCy = irisCy * 0.74;

    // Normalized upper-left key light direction for spherical sclera & orbital skin shading
    const lxKey = -0.44;
    const lyKey = -0.58;
    const lzKey = 0.685;

    const irisGlowBoost = this.stageBlendIntensity + this.pulse * 0.75 + (isGlitch ? gNorm * 0.55 : 0);
    const breathing = 0.5 + 0.5 * Math.sin(this.time * 1.9);
    const browInvU = (brow.w - 1) / (brow.uMax - brow.uMin);
    const browInvV = (brow.h - 1) / (brow.vMax - brow.vMin);
    const lashInvU = (LASH_W - 1) / (LASH_U_MAX - LASH_U_MIN);
    const lashInvV = (LASH_H - 1) / (LASH_V_MAX - LASH_V_MIN);
    const invIrisR = 1 / IRIS_RADIUS;
    const pupilR = 0.278 * this.pupilScale;
    const sinRot = Math.sin(-this.irisAngle);
    const cosRot = Math.cos(-this.irisAngle);

    // Vein scroll shift so capillaries physically glide with the rotating eyeball!
    const veinShiftU = -irisCx * 0.72;
    const veinShiftV = -irisCy * 0.72;

    // Subtle Tsukuyomi atmospheric crimson bleed tint under lower waterline in stage 4
    const strainTint = this.mangekyoMix * (0.42 + 0.14 * breathing);

    // Precompute cell coordinates & evaluate optical field
    for (let y = 0; y < rows; y++) {
      const py = (y + 0.5) * cellH;
      const v = (py - cy) * invUnit;
      const rowOff = y * cols;
      const grainRow = (y & grainMask) * grain.size;

      // Occasional tight vertical jitter during intense glitch
      const vJitter =
        isGlitch && gNorm > 0.42 && hash21(y, glitchTick, 503) < 0.08 * gNorm
          ? (hash21(y, glitchTick, 601) - 0.5) * 0.055
          : 0;
      const vs = v + vJitter;

      // Hard dropout scanlines briefly right near glitch midpoint
      const scanDropout =
        isGlitch && hash21(y, glitchTick, 709) < 0.075 * gNorm * gNorm;

      for (let x = 0; x < cols; x++) {
        const outIdx = rowOff + x;
        const c4 = outIdx * 4;

        if (scanDropout) {
          cells[c4] = 0;
          cells[c4 + 1] = 0;
          cells[c4 + 2] = 0;
          cells[c4 + 3] = 0;
          glow[outIdx] = 0;
          continue;
        }

        const u = this.colU[x];
        const t = this.colT[x];
        const yUp = this.colUpper[x];
        const yLo = this.colLower[x];
        const microGrain = grain.data[grainRow + (x & grainMask)];

        let r = 0;
        let g = 0;
        let b = 0;
        let cellGlow = 0;
        let forcedGlyph = -1;

        const insideHorizontal = u > U_MIN && u < U_MAX;
        const openGap = yLo - yUp;
        const insideAperture = insideHorizontal && openGap > 0.008 && vs > yUp && vs < yLo;

        if (insideAperture) {
          const distUp = vs - yUp;
          const distLo = yLo - vs;
          const endFade = smoothstep(0.0, 0.11, t) * smoothstep(1.0, 0.89, t);

          // Inner lacrimal caruncle (dainty anatomical rounded pink tear duct tucked at medial corner)
          const caruncleEdge =
            -0.812 + 0.052 * Math.pow((vs - (this.colBase[x] + 0.012)) / 0.15, 2);
          const plicaEdge = caruncleEdge + 0.044;
          const caruncleMask = 1 - smoothstep(caruncleEdge - 0.022, caruncleEdge + 0.024, u);

          // 3D curved eyeball sphere normal (radiates outward smoothly for authentic globe rounding)
          const sx = clamp(u / 1.18, -0.96, 0.96);
          const sy = clamp((vs - 0.01) / 0.88, -0.96, 0.96);
          const sz = Math.sqrt(Math.max(0.06, 1 - sx * sx - sy * sy));

          const ndotl = clamp(sx * lxKey + sy * lyKey + sz * lzKey);
          const sphereLight = 0.28 + 0.72 * Math.pow(ndotl, 0.82);

          // Sclera base color: realistic cool moonlit ivory-pearl blending to shadowed rose-plum in recessed corners
          const cornerAO = 0.44 + 0.56 * smoothstep(0.0, 0.22, t) * smoothstep(1.0, 0.79, t);
          // Deep arched cast shadow dropped by overhanging upper eyelid & curved lashes
          const upperShadowDepth = 0.145 + (1 - effBlink) * 0.02;
          let lidShadow = smoothstep(0.0, upperShadowDepth, distUp);
          lidShadow = 0.21 + 0.79 * Math.pow(lidShadow, 0.72);
          // Subtle feathered upper lash shadow combs poking softly across top edge of globe
          if (distUp < 0.14) {
            const lashComb = 0.5 + 0.5 * Math.sin(u * 52 + vs * 16 + Math.sin(u * 14) * 1.4);
            lidShadow *= 1 - (1 - distUp / 0.14) * 0.24 * lashComb;
          }
          // Narrow gentle lower rim occlusion right above the tear meniscus
          const lowerAO = 0.62 + 0.38 * smoothstep(0.0, 0.062, distLo);

          const sclLight = sphereLight * cornerAO * lidShadow * lowerAO;
          // Pearl ivory lit tone vs cool dusty rose-mauve globe shadow
          r = lerp(52, 238, sclLight);
          g = lerp(24, 214, sclLight);
          b = lerp(34, 212, sclLight);

          // Warm blush softly warming sclera close to medial/lateral conjunctival folds
          const edgeWarm = (1 - smoothstep(0.08, 0.38, t)) * 0.36 + smoothstep(0.68, 0.96, t) * 0.24;
          r = lerp(r, 206 * sclLight + 28, edgeWarm);
          g = lerp(g, 88 * sclLight + 10, edgeWarm);
          b = lerp(b, 98 * sclLight + 14, edgeWarm);

          // Subtle rose-crimson ambient glow reflected across nearby sclera when Sharingan awakens
          const dCenterGlobe = Math.hypot(u - irisCx, vs - irisCy);
          const auraRefl =
            Math.exp(-Math.pow(Math.max(0, dCenterGlobe - IRIS_RADIUS) / 0.27, 2)) *
            (0.11 + 0.19 * irisGlowBoost);
          r += auraRefl * 155;
          g += auraRefl * 10;
          b += auraRefl * 24;

          // Sample organic branching scleral capillaries (scrolling with rotating eyeball!)
          const vu = ((u + veinShiftU + 1.05) / 2.1) * (veins.w - 1);
          const vv = ((vs + veinShiftV + 0.55) / 1.1) * (veins.h - 1);
          if (vu >= 0 && vu < veins.w - 1 && vv >= 0 && vv < veins.h - 1) {
            const vx0 = vu | 0;
            const vy0 = vv | 0;
            const veinRaw = veins.data[vy0 * veins.w + vx0];
            if (veinRaw > 0.01) {
              const distFromLimbus = smoothstep(IRIS_RADIUS + 0.01, IRIS_RADIUS + 0.22, dCenterGlobe);
              const veinStrength = clamp(
                veinRaw * distFromLimbus * (0.48 + this.mangekyoMix * 0.42 + this.pulse * 0.2) * (0.4 + 0.6 * lidShadow)
              );
              r = lerp(r, 152, veinStrength);
              g = lerp(g, 18, veinStrength);
              b = lerp(b, 30, veinStrength);
            }
          }

          // Subtle glossy vertical plica semilunaris ridge right beside the tear duct
          const plicaRidge = Math.exp(-Math.pow((u - plicaEdge) / 0.019, 2)) * endFade * 2.2;
          if (plicaRidge > 0.02 && u < -0.58) {
            const pm = clamp(plicaRidge * 0.55);
            r = lerp(r, 182 * sclLight + 30, pm);
            g = lerp(g, 74 * sclLight + 10, pm);
            b = lerp(b, 86 * sclLight + 14, pm);
          }

          // Paint moist sculpted inner lacrimal caruncle with wet pinpoint glint
          if (caruncleMask > 0.005) {
            const cShade = 0.42 + 0.58 * clamp(1 - Math.hypot((u + 0.885) / 0.10, (vs - 0.055) / 0.082));
            const cr = lerp(64, 198, cShade) * lidShadow;
            const cg = lerp(18, 86, cShade) * lidShadow;
            const cb = lerp(28, 96, cShade) * lidShadow;
            r = lerp(r, cr, caruncleMask);
            g = lerp(g, cg, caruncleMask);
            b = lerp(b, cb, caruncleMask);

            // Wet teardrop specular spark nested inside inner corner
            const cSpec = Math.exp(-((u + 0.862) * (u + 0.862) + (vs - 0.054) * (vs - 0.054)) / 0.00062);
            if (cSpec > 0.04) {
              const sp = cSpec * lidShadow * 0.92;
              r = lerp(r, 255, sp);
              g = lerp(g, 238, sp);
              b = lerp(b, 240, sp);
              cellGlow = Math.max(cellGlow, sp * 0.45);
            }
          }

          // Wet scleral meniscus highlight ribbon sparkling along bottom edge where lid touches eyeball
          if (distLo < 0.036 && caruncleMask < 0.55) {
            const men = Math.exp(-Math.pow((distLo - 0.012) / 0.011, 2)) * endFade;
            const shimmer = 0.55 + 0.45 * Math.sin(u * 23 + this.gazeX * 4);
            const mAmt = men * (0.28 + 0.34 * shimmer);
            r = lerp(r, 255, mAmt);
            g = lerp(g, 224 + 24 * shimmer, mAmt);
            b = lerp(b, 228 + 20 * shimmer, mAmt);
            if (mAmt > 0.46 && dCenterGlobe > IRIS_RADIUS * 0.88) {
              forcedGlyph = shimmer > 0.72 ? GLYPH_DIR.equals : GLYPH_DIR.tilde;
            }
          }

          // === IRIS & CORNEA WITH 3D PERSPECTIVE FORESHORTENING ===
          const dxI = u - irisCx;
          const dyI = vs - irisCy;
          // Project along/perpendicular to gaze axis for spherical elliptical foreshortening
          const along = dxI * gDirX + dyI * gDirY;
          const perp = -dxI * gDirY + dyI * gDirX;
          const uxI = (along / foreshorten * gDirX - perp * gDirY) * invIrisR;
          const uyI = (along / foreshorten * gDirY + perp * gDirX) * invIrisR;
          const ir = Math.hypot(uxI, uyI);

          // Soft hazy bluish-burgundy corneal limbus transition cuff (real eyes don't have razor MS-Paint circles!)
          if (ir < 1.08 && caruncleMask < 0.9) {
            const irisAlpha = (1 - smoothstep(0.92, 1.055, ir)) * (1 - caruncleMask);

            // Slight outward bluish-slate translucent bevel right outside dark limbal edge
            if (ir > 0.90) {
              const bevel = Math.exp(-Math.pow((ir - 0.975) / 0.055, 2)) * (1 - caruncleMask) * 0.35;
              r = lerp(r, 78 * lidShadow, bevel);
              g = lerp(g, 48 * lidShadow, bevel);
              b = lerp(b, 58 * lidShadow, bevel);
            }

            if (irisAlpha > 0.005) {
              // Rotate iris coordinate space for dynamic Sharingan drift / awakening spin
              const lx = uxI * cosRot - uyI * sinRot;
              const ly = uxI * sinRot + uyI * cosRot;
              const ia = Math.atan2(ly, lx);
              const normA = ((ia / TWO_PI) % 1 + 1) % 1;
              const ai = Math.min(irisTex.angRes - 1, (normA * irisTex.angRes) | 0);
              const ri = Math.min(irisTex.radRes - 1, (clamp(ir) * (irisTex.radRes - 1)) | 0);
              const tIdx = ri * irisTex.angRes + ai;

              const fiber = irisTex.fiber[tIdx];
              const crypt = irisTex.crypt[tIdx];
              const furrow = irisTex.furrow[tIdx];
              const collR = irisTex.collarette[ai];

              // Corneal caustic refraction glow: light entering upper-left illuminates OPPOSITE lower-right iris dome!
              const causticDot = clamp(uxI * 0.64 + uyI * 0.72 + 0.22);
              const causticRadial = Math.exp(-Math.pow((ir - 0.57) / 0.29, 2));
              const caustic = Math.pow(causticDot, 1.55) * causticRadial;

              // Secondary gentler ambient upper rim fill so fibers still read cleanly in shadow
              const collGlow = Math.exp(-Math.pow((ir - collR) / 0.075, 2)) * (0.48 + 0.52 * fiber);

              // Awakening expanding luminescence ring sweeping outward from pupil to limbus
              const shock =
                this.pulse > 0.01
                  ? Math.exp(-Math.pow((ir - this.pulseRadius) / 0.14, 2)) * this.pulse
                  : 0;

              // Layered anatomical crimson luminance profile
              const baseGlow = 0.25 + this.stageBlendIntensity * 0.26;
              let stroma =
                baseGlow +
                fiber * (0.39 + this.stageBlendIntensity * 0.14) +
                collGlow * 0.24 +
                caustic * (0.48 + this.stageBlendIntensity * 0.14) -
                crypt * (activeStage === 0 ? 0.36 : 0.22) -
                furrow * (activeStage === 0 ? 0.24 : 0.14) +
                shock * 0.68;

              // Darken deeply right near the inner pupillary ruff edge
              stroma *= 0.62 + 0.38 * smoothstep(pupilR * 0.9, pupilR + 0.15, ir);
              stroma = clamp(stroma, 0.04, 1.32);

              // Rich cinematic oxblood -> arterial ruby -> luminous vermilion-scarlet ramp
              let irR: number;
              let irG: number;
              let irB: number;
              if (stroma < 0.42) {
                const k = stroma / 0.42;
                irR = lerp(34, 152, k);
                irG = lerp(1, 5, k);
                irB = lerp(7, 20, k);
              } else if (stroma < 0.85) {
                const k = (stroma - 0.42) / 0.43;
                irR = lerp(152, 246, k);
                irG = lerp(5, 32 + this.stageBlendIntensity * 8, k);
                irB = lerp(20, 46, k);
              } else {
                const k = clamp((stroma - 0.85) / 0.47);
                irR = 255;
                irG = lerp(40, 128, k);
                irB = lerp(46, 86, k);
              }

              // Subtle golden-ember filament sparks right along bright collarette peaks
              if (collGlow > 0.52 && activeStage < 4) {
                const spark = (collGlow - 0.52) * 0.85;
                irR = Math.min(255, irR + spark * 45);
                irG = Math.min(255, irG + spark * 58);
                irB = Math.min(255, irB + spark * 18);
              }

              // Deep velvety blurred outer limbal ring anchoring iris into the eye
              const limbusDark = smoothstep(0.76, 0.94, ir);
              irR = lerp(irR, 8, limbusDark * 0.94);
              irG = lerp(irG, 0, limbusDark * 0.97);
              irB = lerp(irB, 3, limbusDark * 0.94);

              // Evaluate Sharingan tomoe or Itachi Mangekyo seal markings (anti-aliased SDF!)
              let isDarkSeal = 0;
              if (activeStage > 0) {
                const dSeal = this.evalSealSDF(lx, ly, ir, ia, activeStage);
                const aa = 0.026;
                isDarkSeal = 1 - smoothstep(-aa * 0.55, aa, dSeal);

                // Intense fiery arterial rim hugging right outside the pitch-black Sharingan seal
                if (dSeal > -0.01 && dSeal < 0.115) {
                  const rim = Math.exp(-Math.pow(dSeal / 0.048, 2));
                  const boost = activeStage === 4 ? 0.58 : 0.42;
                  irR = Math.min(255, irR + rim * 125 * boost);
                  irG = Math.min(255, irG + rim * 34 * boost);
                  irB = Math.min(255, irB + rim * 28 * boost);
                  cellGlow = Math.max(cellGlow, rim * 0.48 * irisAlpha);
                }

                // Bright scarlet center pinhole gleam in Itachi's Mangekyo
                if (activeStage === 4 && ir < 0.11) {
                  const pinCore = 1 - smoothstep(0.045, 0.102, ir);
                  irR = lerp(irR, 255, pinCore);
                  irG = lerp(irG, 44, pinCore);
                  irB = lerp(irB, 56, pinCore);
                  cellGlow = Math.max(cellGlow, pinCore * 0.95);
                }
              }

              // Deep black pupil core (Stages 0-3; Stage 4 sculpts hub + crimson center dot via SDF above)
              let pupilMask = 0;
              if (activeStage < 4) {
                // Tiny subtle inward pupil parallax relative to outer iris margin
                const pxI = uxI + gx * 0.032;
                const pyI = uyI + gy * 0.022;
                const pr = Math.hypot(pxI, pyI);
                pupilMask = 1 - smoothstep(pupilR - 0.025, pupilR + 0.022, pr);
                // Delicate bright burning orange-red pupillary ring when Sharingan activates
                if (activeStage > 0 && pr > pupilR - 0.01 && pr < pupilR + 0.09) {
                  const pRim = Math.exp(-Math.pow((pr - pupilR - 0.018) / 0.032, 2)) * 0.44;
                  irR = Math.min(255, irR + pRim * 110);
                  irG = Math.min(255, irG + pRim * 32);
                  irB = Math.min(255, irB + pRim * 22);
                }
              }

              const inkDark = Math.max(pupilMask, isDarkSeal);
              // Keep very faint ultra-deep oxblood floor inside black seals so glyphs remain whisper-present
              irR = lerp(irR, 9, inkDark);
              irG = lerp(irG, 1, inkDark);
              irB = lerp(irB, 3, inkDark);

              // Cast overhanging upper eyelid shadow softly over the top of the iris (less intense when glowing bright!)
              const irisLidShad = lerp(lidShadow, 0.34 + 0.66 * lidShadow, this.stageBlendIntensity * 0.62);
              irR *= irisLidShad;
              irG *= irisLidShad;
              irB *= irisLidShad;

              // Contribute velvety optical bloom softly from vibrant backlit ruby areas
              const rubyEnergy = clamp((irR - 115) / 140) * (1 - inkDark) * (0.26 + 0.42 * this.stageBlendIntensity + this.pulse * 0.55);
              cellGlow = Math.max(cellGlow, rubyEnergy * irisAlpha * irisLidShad);

              r = lerp(r, irR, irisAlpha);
              g = lerp(g, irG, irisAlpha);
              b = lerp(b, irB, irisAlpha);

              // Subtle faint radial stroke glyph nudge on crisp mid-iris dark shadow borders
              if (inkDark > 0.72 && activeStage === 0) {
                forcedGlyph = GLYPH_DIR.at;
              } else if (inkDark > 0.72) {
                forcedGlyph = GLYPH_DIR.hash;
              }
            }
          }

          // === CONVEX GLASS CORNEA SPECULAR CATCHLIGHTS (sit ON TOP of pupil & dark Sharingan marks!) ===
          const cdx = (u - specCx) * invIrisR;
          const cdy = (vs - specCy) * invIrisR;
          const cRad = Math.hypot(cdx, cdy);
          if (cRad < 1.06 && caruncleMask < 0.6) {
            // Primary slightly arched studio/moonlight softbox window reflection (upper-left)
            const wx = (cdx + 0.37) * 0.94 + (cdy + 0.33) * 0.34;
            const wy = -(cdx + 0.37) * 0.34 + (cdy + 0.33) * 0.94;
            const winBend = wy - wx * wx * 0.38;
            const winDist = Math.max(Math.abs(wx) - 0.155, Math.abs(winBend) - 0.085);
            let primarySpec = 1 - smoothstep(-0.02, 0.055, winDist);
            // Tiny subtle curved window mullion line notch for instant photorealistic depth
            const mullion = Math.exp(-Math.pow((wx - 0.02) / 0.018, 2)) * 0.28;
            primarySpec = clamp(primarySpec * (1 - mullion)) * (0.45 + 0.55 * smoothstep(0.0, 0.075, distUp));

            // Crisp pinpoint secondary skylight bead nestled slightly inset near pupil edge
            const sub1 = Math.exp(-((cdx + 0.14) ** 2 + (cdy + 0.48) ** 2) / 0.0046) * 0.88 * smoothstep(0.0, 0.06, distUp);
            // Delicate opposite lower-right corneal bounce gleam
            const sub2 = Math.exp(-((cdx - 0.42) ** 2 + (cdy - 0.36) ** 2) / 0.0052) * 0.62;
            // Gossamer diffuse translucent sky veil kissing the curved lower inner edge of cornea
            const rimReflect =
              Math.exp(-Math.pow((cRad - 0.80) / 0.085, 2)) *
              smoothstep(0.05, 0.78, cdy) *
              0.22;

            const specTotal = clamp(Math.max(primarySpec, sub1, sub2) + rimReflect);
            if (specTotal > 0.015) {
              const halo = clamp(
                Math.exp(-((cdx + 0.36) ** 2 + (cdy + 0.33) ** 2) / 0.068) * 0.24
              );
              const mixAmt = clamp(specTotal + halo);
              r = lerp(r, 255, mixAmt);
              g = lerp(g, 246, mixAmt * 0.96);
              b = lerp(b, 246, mixAmt * 0.97);
              cellGlow = Math.max(cellGlow, specTotal * 0.96);
              if (specTotal > 0.58) {
                forcedGlyph = -1; // pick boldest bright '@'/'$' glyph from ramp
              }
            }
          }
        } else {
          // === MOONLIT ANATOMICAL EYELIDS, ORBITAL SOCKET, TEAR TROUGH & BROW ===
          const nearT = clamp(t, 0, 1);
          const nearU = U_MIN + nearT * U_SPAN;
          const outHoriz = Math.abs(u - nearU);
          const horizEnvelope = Math.exp(-outHoriz * outHoriz * 2.15);

          // Oval dark obsidian vignette framing the eye region seamlessly out of #030103 void
          const envX = (u - 0.04) / 1.56;
          const envY = (vs + 0.13) / 1.08;
          const envR2 = envX * envX + envY * envY;

          if (envR2 < 1.38) {
            const vignette = Math.pow(clamp(1 - envR2 / 1.24), 1.62);

            const dAbove = yUp - vs; // > 0 above upper lid margin
            const dBelow = vs - yLo; // > 0 below lower lid margin
            const inSpan = smoothstep(-0.24, 0.06, t) * smoothstep(1.24, 0.94, t);

            // Base directional orbital facial illumination (soft moonlit upper-left bias)
            const faceGrad = clamp(0.46 - (u - 0.05) * 0.16 - (vs + 0.15) * 0.18);
            let skinL = (0.14 + 0.24 * faceGrad) * vignette;
            let blush = 0.0;
            let crimsonBounce = 0.0;

            // Deep orbital socket shading flanking upper-inner nose bridge
            const noseBridgeAO = Math.exp(-((u + 1.06) ** 2 / 0.16 + (vs + 0.28) ** 2 / 0.15));
            skinL *= 1 - noseBridgeAO * 0.54;

            if (dAbove >= 0) {
              // Supratarsal double-eyelid crease curve mirroring upper lid arch
              const creaseArch = 0.125 + 0.048 * Math.sin(nearT * Math.PI) * (1 - 0.22 * effBlink);
              const creaseDist = dAbove - creaseArch * (0.42 + 0.58 * inSpan);

              // Rounded fleshy pretarsal eyelid shelf catching moonlit rim highlight
              if (dAbove < creaseArch * 1.15 && outHoriz < 0.35) {
                const shelfNorm = clamp(dAbove / Math.max(0.05, creaseArch));
                const roundCrest = Math.sin(shelfNorm * Math.PI);
                // When blinking closed, expose subtle curved globe bulge beneath thin eyelid skin!
                const globeBulge = Math.exp(-Math.pow((u - irisCx) / 0.54, 2)) * effBlink * 0.17;
                skinL += (roundCrest * 0.29 + globeBulge) * horizEnvelope * (0.55 + 0.45 * (1 - Math.abs(nearT - 0.44)));
                // Warm crimson translucency right beside lash margin
                blush += (1 - shelfNorm) * 0.38 * horizEnvelope;
                crimsonBounce += (1 - shelfNorm) * (0.12 + 0.28 * irisGlowBoost) * horizEnvelope * (1 - effBlink * 0.7);
              }

              // Deep hooded supratarsal double-eyelid crease fold line
              const creaseDark =
                Math.exp(-Math.pow(creaseDist / 0.027, 2)) *
                smoothstep(-0.08, 0.14, t) *
                smoothstep(1.16, 0.88, t) *
                (1 - effBlink * 0.42);
              skinL *= 1 - creaseDark * 0.78;
              blush += creaseDark * 0.22;

              // Subtle sculpted brow-bone ridge highlight curving above the fold
              const browBone =
                Math.exp(-Math.pow((creaseDist - 0.165) / 0.115, 2)) *
                smoothstep(-0.18, 0.26, t) *
                smoothstep(1.26, 0.82, t);
              skinL += browBone * (0.27 - Math.abs(u - 0.22) * 0.07) * vignette;

              // Thin dark velvet upper eyelash root eyeliner line hugging right along yUp
              if (dAbove < 0.042 && outHoriz < 0.10) {
                const liner = (1 - smoothstep(0.0, 0.032, dAbove)) * (1 - outHoriz / 0.10);
                skinL *= 1 - liner * 0.90;
              }
            } else if (dBelow >= 0) {
              // Wet translucent lower waterline ribbon catching glossy moonlit + crimson bounce light!
              const wlThick = 0.039 * Math.sin(smoothstep(-0.02, 1.02, nearT) * Math.PI) * (1 - effBlink * 0.82);
              if (dBelow < wlThick + 0.016 && outHoriz < 0.08 && effBlink < 0.92) {
                const wlPeak = Math.exp(-Math.pow((dBelow - wlThick * 0.44) / Math.max(0.011, wlThick * 0.46), 2));
                const specAlong = 0.64 + 0.36 * Math.exp(-Math.pow((u - irisCx) / 0.44, 2));
                skinL = lerp(skinL, 0.56 * specAlong, wlPeak * 0.88);
                blush = lerp(blush, 0.74, wlPeak * 0.88);
                crimsonBounce += wlPeak * (0.18 + 0.36 * irisGlowBoost + strainTint * 0.45);
                if (wlPeak > 0.62) {
                  forcedGlyph = GLYPH_DIR.dash;
                }
              }

              // Soft plush lower lid margin roll right beneath waterline (aegyo-sal)
              const rollOffset = 0.098 + 0.024 * Math.sin(nearT * Math.PI);
              const rollRidge = Math.exp(-Math.pow((dBelow - rollOffset) / 0.062, 2)) * horizEnvelope;
              skinL += rollRidge * (0.28 + 0.08 * Math.exp(-Math.pow((u - 0.06) / 0.62, 2)));
              blush += rollRidge * 0.22;
              crimsonBounce +=
                rollRidge *
                Math.exp(-Math.pow((u - irisCx) / 0.56, 2)) *
                (0.08 + 0.28 * irisGlowBoost) *
                (1 - effBlink * 0.85);

              // Subtle lower palpebral furrow directly below plush roll
              const troughDist = dBelow - (0.195 + 0.03 * nearT);
              const troughDark =
                Math.exp(-Math.pow(troughDist / 0.038, 2)) *
                smoothstep(-0.10, 0.18, t) *
                smoothstep(1.12, 0.76, t);
              skinL *= 1 - troughDark * 0.46;

              // Restrained iconic Itachi-style diagonal nasojugal stress crease descending smoothly inward-down
              const itachiLineU = -0.68 + (vs - 0.14) * 0.76;
              if (vs > 0.13 && vs < 0.74) {
                const dLine = Math.abs(u - itachiLineU);
                const lineMask =
                  Math.exp(-Math.pow(dLine / 0.022, 2)) *
                  smoothstep(0.13, 0.25, vs) *
                  smoothstep(0.74, 0.44, vs);
                skinL *= 1 - lineMask * (0.48 + this.mangekyoMix * 0.22);
              }

              // Delicate lit upper cheekbone dome glowing faintly underneath eye shadow
              const cheekGlow = Math.exp(-((u - 0.26) ** 2 / 0.58 + (vs - 0.48) ** 2 / 0.14));
              skinL += cheekGlow * 0.18 * vignette;
              crimsonBounce += cheekGlow * (0.04 + 0.11 * this.stageBlendIntensity) * (1 - effBlink);
            } else {
              // Tight horizontal medial/lateral canthus closure line (or closed eyelid seam during blink!)
              const seam = Math.exp(-Math.pow(vs - (yUp + yLo) * 0.5, 2) / 0.00055) * horizEnvelope;
              skinL *= 1 - seam * 0.88;
            }

            // Moonlit desaturated porcelain-ash skin palette infused with warm crimson subsurface tint
            const sl = clamp(skinL);
            r = lerp(4, 152, sl);
            g = lerp(2, 114, sl);
            b = lerp(4, 118, sl);

            if (blush > 0.01) {
              const bl = clamp(blush);
              r = lerp(r, Math.min(220, r * 1.32 + 26 * sl), bl * 0.78);
              g = lerp(g, g * 0.66, bl * 0.65);
              b = lerp(b, b * 0.74, bl * 0.65);
            }
            if (crimsonBounce > 0.01) {
              const cb = clamp(crimsonBounce);
              r = Math.min(255, r + cb * 112);
              g = Math.min(255, g + cb * 8);
              b = Math.min(255, b + cb * 22);
              cellGlow = Math.max(cellGlow, cb * 0.24);
            }

            // Composite feathered angled eyebrow hair field
            if (u >= brow.uMin && u < brow.uMax && vs >= brow.vMin && vs < brow.vMax) {
              const bx = ((u - brow.uMin) * browInvU) | 0;
              const by = ((vs - brow.vMin) * browInvV) | 0;
              const bIdx = by * brow.w + bx;
              const hairAmt = brow.data[bIdx];
              if (hairAmt > 0.06) {
                const darkMix = clamp(hairAmt * 0.92);
                // Cool ink-black charcoal hairs catching tiny cool moonlit sheen
                r = lerp(r, 15, darkMix);
                g = lerp(g, 9, darkMix);
                b = lerp(b, 12, darkMix);
                if (hairAmt > 0.34) {
                  forcedGlyph = angleToSlashGlyph(brow.dir[bIdx]);
                }
              }
            }
          }

          // Whisper-faint atmospheric crimson aura contour orbiting past the eye during awakened forms
          if (irisGlowBoost > 0.05 && envR2 > 0.58 && envR2 < 1.56) {
            const wave = Math.sin(Math.atan2(vs, u) * 6 - this.time * 0.9 + envR2 * 4);
            const ringHalo =
              Math.exp(-Math.pow(Math.sqrt(envR2) - (0.96 + this.pulse * 0.14), 2) / 0.048) *
              (0.55 + 0.45 * wave) *
              (0.08 + 0.16 * this.stageBlendIntensity + 0.32 * this.pulse) *
              (0.78 + 0.22 * breathing);
            if (ringHalo > 0.03) {
              r = Math.min(255, r + ringHalo * 165);
              g = Math.min(255, g + ringHalo * 12);
              b = Math.min(255, b + ringHalo * 32);
              cellGlow = Math.max(cellGlow, ringHalo * 0.36);
            }
          }
        }

        // === DYNAMIC CURVED EYELASH OVERLAY (frames both upper eyelid shelf & subtly drapes upper globe!) ===
        if (u >= LASH_U_MIN && u < LASH_U_MAX && vs >= LASH_V_MIN && vs < LASH_V_MAX) {
          const lx = ((u - LASH_U_MIN) * lashInvU) | 0;
          const ly = ((vs - LASH_V_MIN) * lashInvV) | 0;
          const lIdx = ly * LASH_W + lx;
          const lAmt = this.lashMask[lIdx];
          if (lAmt > 0.14) {
            const k = clamp((lAmt - 0.14) / 0.72);
            // Only let upper lashes whisper gently over sclera if very near lid margin
            const allow = insideAperture ? smoothstep(0.075, 0.0, vs - yUp) * 0.78 : 1.0;
            const mixL = k * allow;
            if (mixL > 0.08) {
              r = lerp(r, 7, mixL);
              g = lerp(g, 2, mixL);
              b = lerp(b, 4, mixL);
              cellGlow *= 1 - mixL * 0.85;
              if (mixL > 0.42 && !insideAperture) {
                forcedGlyph = angleToSlashGlyph(this.lashDir[lIdx]);
              }
            }
          }
        }

        // Subtle organic blue-ish dither prevents banding in velvety dark ASCII skin shadows
        const lumRaw = (r * 0.299 + g * 0.587 + b * 0.114) / 255;
        if (lumRaw < 0.022 && forcedGlyph < 0) {
          cells[c4] = 0;
          cells[c4 + 1] = 0;
          cells[c4 + 2] = 0;
          cells[c4 + 3] = 0;
          glow[outIdx] = 0;
          continue;
        }

        let glyphIdx: number;
        if (forcedGlyph >= 0) {
          glyphIdx = forcedGlyph;
        } else {
          // Gentle perceptual gamma lift makes ASCII midtone fibers gleam vividly without blowing out highlights
          const mapped = clamp(Math.pow(lumRaw, 0.86) + microGrain * 0.032, 0, 1);
          glyphIdx = Math.min(RAMP_LEN - 1, Math.max(1, Math.round(mapped * (RAMP_LEN - 1))));
          if (ASCII_RAMP[glyphIdx] === ' ') glyphIdx = 1;
        }

        // Brief stark Tsukuyomi negative-scarlet inversion strobe during glitch kickoff
        if (invertPulse && (lumRaw > 0.06 || insideAperture)) {
          const inv = 1 - clamp(lumRaw * 1.15);
          if (r > g * 1.55) {
            // Vivid crimson stays stark bone-white or deep obsidian inverted
            r = 250;
            g = 244;
            b = 246;
            cellGlow = 0.85;
          } else {
            r = lerp(18, 228, inv);
            g = lerp(4, 24, inv);
            b = lerp(8, 42, inv);
          }
        }

        cells[c4] = clamp(Math.round(r), 0, 255);
        cells[c4 + 1] = clamp(Math.round(g), 0, 255);
        cells[c4 + 2] = clamp(Math.round(b), 0, 255);
        cells[c4 + 3] = glyphIdx;
        glow[outIdx] = clamp(Math.round(cellGlow * 255), 0, 255);
      }
    }

    // === POST-PASS: HORIZONTAL SLICE TEAR + CHROMATIC ABERRATION + SYMBOL SCRAMBLE ON GLITCH ===
    if (isGlitch) {
      const scratch = new Uint8Array(cols * 4);
      const splitPx = Math.max(1, Math.round(cols * 0.022 * gNorm));
      for (let y = 0; y < rows; y++) {
        const shift = this.rowShift[y];
        const amt = this.rowGlitchAmt[y];
        if (shift === 0 && amt < 0.01 && gNorm < 0.35) continue;

        const rowBase = y * cols * 4;
        const glowBase = y * cols;
        scratch.set(cells.subarray(rowBase, rowBase + cols * 4));

        for (let x = 0; x < cols; x++) {
          const sx = x - shift;
          const dst = rowBase + x * 4;
          if (sx < 0 || sx >= cols) {
            cells[dst] = 0;
            cells[dst + 1] = 0;
            cells[dst + 2] = 0;
            cells[dst + 3] = 0;
            glow[glowBase + x] = 0;
            continue;
          }

          const srcC = sx * 4;
          const srcR = clamp(sx - splitPx, 0, cols - 1) * 4;
          const srcB = clamp(sx + splitPx, 0, cols - 1) * 4;

          let cr = scratch[srcR];
          let cg = scratch[srcC + 1];
          let cb = scratch[srcB + 2];
          let gi = scratch[srcC + 3];

          // Pick glyph from shifted fringes if chromatic ghost lands on dark background
          if (gi === 0) {
            gi = scratch[srcR + 3] || scratch[srcB + 3];
          }

          // Corrupt random bright/torn glyphs into chaotic raw ASCII noise bursts
          if (gi > 0) {
            const rnd = hash21(x, y, glitchTick);
            if (rnd < 0.16 * gNorm + amt * 0.24) {
              gi = GLITCH_INDICES[Math.floor(hash21(x + 7, y + 13, glitchTick) * GLITCH_INDICES.length)];
              const mode = hash21(x + 31, y, glitchTick);
              if (mode < 0.56) {
                cr = 255;
                cg = 18;
                cb = 48;
                glow[glowBase + x] = 220;
              } else if (mode < 0.84) {
                cr = 248;
                cg = 244;
                cb = 252;
                glow[glowBase + x] = 200;
              } else {
                cr = 68;
                cg = 6;
                cb = 18;
                glow[glowBase + x] = 40;
              }
            }
          }

          cells[dst] = cr;
          cells[dst + 1] = cg;
          cells[dst + 2] = cb;
          cells[dst + 3] = gi;
        }
      }
    }

    const auraEnergy = clamp(
      0.18 + this.stageBlendIntensity * 0.45 + this.pulse * 0.5 + (isGlitch ? gNorm * 0.4 : 0)
    );

    return {
      cols,
      rows,
      cells,
      glow,
      auraEnergy,
      invertPulse,
    };
  }
}
