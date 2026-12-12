export type EyeStage = 0 | 1 | 2 | 3 | 4;

export type DensityPreset = 'classic' | 'detailed' | 'hyper';

export interface StageMeta {
  stage: EyeStage;
  title: string;
  short: string;
  whisper: string;
  accent: string;
}

/**
 * Pure 7-bit printable ASCII ramp ordered smoothly by visual ink weight
 * in bold monospace fonts (JetBrains Mono / Consolas).
 */
export const ASCII_RAMP =
  " .'`^\",:;Il!i><~+_-?][}{1)(|\\/tfjrxnuvczXYUJCLQ0OZmwqpdbkhao*#MW&8%B@$";

export const RAMP_LEN = ASCII_RAMP.length;

/**
 * High-energy glitch symbol bank mapped to indices inside ASCII_RAMP
 * so we share a single tightly packed glyph atlas texture.
 */
const GLITCH_CHARS = '@#$%&/!?<>[]{}=+*^~|:\\';
export const GLITCH_INDICES: number[] = Array.from(GLITCH_CHARS)
  .map((ch) => ASCII_RAMP.indexOf(ch))
  .filter((idx) => idx > 0);

/**
 * Lookup helpers for directional ASCII strokes (used gently on brows,
 * eyelash sweeps, waterline glint, and crisp radial iris streaks).
 */
function idxOf(ch: string, fallback: number): number {
  const i = ASCII_RAMP.indexOf(ch);
  return i >= 0 ? i : fallback;
}

export const GLYPH_DIR = {
  slash: idxOf('/', 28),
  backslash: idxOf('\\', 29),
  pipe: idxOf('|', 27),
  dash: idxOf('-', 19),
  underscore: idxOf('_', 18),
  tilde: idxOf('~', 16),
  equals: idxOf('=', 17),
  tick: idxOf("'", 2),
  colon: idxOf(':', 7),
  semicolon: idxOf(';', 8),
  hash: idxOf('#', 61),
  at: idxOf('@', 66),
  percent: idxOf('%', 64),
  star: idxOf('*', 60),
  plus: idxOf('+', 17),
  parenL: idxOf('(', 26),
  parenR: idxOf(')', 25),
} as const;

export const STAGE_META: Record<EyeStage, StageMeta> = {
  0: {
    stage: 0,
    title: 'CRIMSON EYE // DORMANT',
    short: 'DORMANT',
    whisper: 'THE EYE FOLLOWS YOUR GAZE',
    accent: '#b83249',
  },
  1: {
    stage: 1,
    title: 'SHARINGAN // ONE TOMOE',
    short: 'I TOMOE',
    whisper: 'PERCEPTION AWAKENING',
    accent: '#d9213a',
  },
  2: {
    stage: 2,
    title: 'SHARINGAN // TWO TOMOE',
    short: 'II TOMOE',
    whisper: 'KINETIC CLARITY LOCKED',
    accent: '#eb1e39',
  },
  3: {
    stage: 3,
    title: 'SHARINGAN // THREE TOMOE',
    short: 'III TOMOE',
    whisper: 'PREDICTIVE GAZE COMPLETE',
    accent: '#ff1f3d',
  },
  4: {
    stage: 4,
    title: 'MANGEKYO // ITACHI',
    short: 'MANGEKYO',
    whisper: 'WITHIN THE TSUKUYOMI',
    accent: '#ff2b4a',
  },
};

export const DENSITY_PRESETS: Record<
  DensityPreset,
  { label: string; targetCols: number; minCellW: number; maxCellW: number }
> = {
  classic: {
    label: 'CLASSIC',
    targetCols: 112,
    minCellW: 6.5,
    maxCellW: 13.5,
  },
  detailed: {
    label: 'DETAILED',
    targetCols: 168,
    minCellW: 4.8,
    maxCellW: 9.8,
  },
  hyper: {
    label: 'HYPER',
    targetCols: 232,
    minCellW: 3.8,
    maxCellW: 7.4,
  },
};

export const DENSITY_ORDER: DensityPreset[] = ['classic', 'detailed', 'hyper'];
