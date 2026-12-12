import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  DENSITY_ORDER,
  DENSITY_PRESETS,
  DensityPreset,
  EyeStage,
  STAGE_META,
} from './engine/asciiRamps';
import { AsciiEyeRenderer } from './engine/asciiRenderer';
import { CrimsonEyeEngine } from './engine/eyeModel';
import { eyeAudio } from './engine/sound';
import { PythonDrawer } from './components/PythonDrawer';

const STAGES: EyeStage[] = [0, 1, 2, 3, 4];

function computeGridDims(
  viewW: number,
  viewH: number,
  density: DensityPreset,
  cellAspect: number
): { cols: number; rows: number } {
  const preset = DENSITY_PRESETS[density];
  const rawCellW = viewW / preset.targetCols;
  const cellW = Math.max(preset.minCellW, Math.min(preset.maxCellW, rawCellW));
  const cellH = cellW / cellAspect;
  const cols = Math.max(58, Math.round(viewW / cellW));
  const rows = Math.max(30, Math.round(viewH / cellH));
  return { cols, rows };
}

export function App() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const engineRef = useRef<CrimsonEyeEngine | null>(null);
  const rendererRef = useRef<AsciiEyeRenderer | null>(null);
  const densityRef = useRef<DensityPreset>('hyper');
  const dimsRef = useRef<{ viewW: number; viewH: number; cols: number; rows: number }>({
    viewW: 1280,
    viewH: 720,
    cols: 232,
    rows: 110,
  });
  const touchStartRef = useRef<{ x: number; y: number; time: number } | null>(null);
  const lastGlitchUiRef = useRef(false);

  const [stage, setStage] = useState<EyeStage>(0);
  const [glitching, setGlitching] = useState(false);
  const [density, setDensity] = useState<DensityPreset>('hyper');
  const [gridLabel, setGridLabel] = useState('232×110');
  const [soundOn, setSoundOn] = useState(true);
  const [pythonOpen, setPythonOpen] = useState(false);

  const syncStageAdvance = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    const res = engine.advanceStage();
    if (res.event === 'awaken') {
      setStage(res.stage);
      eyeAudio.playAwaken(res.stage);
    } else if (res.event === 'glitch') {
      setStage(0);
      setGlitching(true);
      lastGlitchUiRef.current = true;
      eyeAudio.playGlitch();
    }
  }, []);

  const jumpToStage = useCallback((next: EyeStage) => {
    const engine = engineRef.current;
    if (!engine || engine.isGlitching()) return;
    engine.setStage(next);
    setStage(next);
    eyeAudio.playAwaken(next);
  }, []);

  const triggerResetGlitch = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    if (engine.stage > 0 && engine.startGlitchReset()) {
      setStage(0);
      setGlitching(true);
      lastGlitchUiRef.current = true;
      eyeAudio.playGlitch();
    }
  }, []);

  const cycleDensity = useCallback(() => {
    setDensity((prev) => {
      const next = DENSITY_ORDER[(DENSITY_ORDER.indexOf(prev) + 1) % DENSITY_ORDER.length];
      densityRef.current = next;
      const renderer = rendererRef.current;
      const { viewW, viewH } = dimsRef.current;
      const { cols, rows } = computeGridDims(
        viewW,
        viewH,
        next,
        renderer ? renderer.cellAspect : 0.58
      );
      dimsRef.current = { viewW, viewH, cols, rows };
      setGridLabel(`${cols}×${rows}`);
      return next;
    });
  }, []);

  const toggleSound = useCallback(() => {
    setSoundOn((prev) => {
      const next = !prev;
      eyeAudio.enabled = next;
      return next;
    });
  }, []);

  const handleBlink = useCallback(() => {
    engineRef.current?.triggerBlink();
  }, []);

  // Main engine & WebGL render loop
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const engine = new CrimsonEyeEngine();
    const renderer = new AsciiEyeRenderer(canvas);
    engineRef.current = engine;
    rendererRef.current = renderer;

    const updateSize = () => {
      const viewW = window.innerWidth;
      const viewH = window.innerHeight;
      const dpr = window.devicePixelRatio || 1;
      renderer.resize(viewW, viewH, dpr);
      const { cols, rows } = computeGridDims(viewW, viewH, densityRef.current, renderer.cellAspect);
      dimsRef.current = { viewW, viewH, cols, rows };
      setGridLabel(`${cols}×${rows}`);
    };

    updateSize();
    window.addEventListener('resize', updateSize);

    // Refresh monospace glyph texture atlas once JetBrains Mono webfont arrives
    if (document.fonts && document.fonts.ready) {
      void document.fonts.ready.then(() => {
        rendererRef.current?.rebuildAtlas();
      });
    }

    const handlePointerMove = (e: PointerEvent) => {
      const { viewW, viewH } = dimsRef.current;
      const cx = viewW * 0.5;
      const cy = viewH * 0.535;
      const nx = (e.clientX - cx) / Math.max(1, viewW * 0.44);
      const ny = (e.clientY - cy) / Math.max(1, viewH * 0.44);
      engine.setPointerNormalized(nx, ny);
    };

    window.addEventListener('pointermove', handlePointerMove, { passive: true });

    let rafId = 0;
    let lastTime = performance.now();

    const frame = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;

      engine.step(dt);
      const isNowGlitch = engine.isGlitching();
      if (isNowGlitch !== lastGlitchUiRef.current) {
        lastGlitchUiRef.current = isNowGlitch;
        setGlitching(isNowGlitch);
      }

      const { cols, rows, viewW, viewH } = dimsRef.current;
      const grid = engine.renderGrid(cols, rows, viewW, viewH);
      renderer.draw(grid, dt);

      rafId = window.requestAnimationFrame(frame);
    };

    rafId = window.requestAnimationFrame(frame);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', updateSize);
      window.removeEventListener('pointermove', handlePointerMove);
      renderer.dispose();
      rendererRef.current = null;
      engineRef.current = null;
    };
  }, []);

  // Keyboard interactions (Esc resets / closes drawer, B/Space blinks, 1-5 forms, D density, M mute)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.key === 'Escape') {
        if (pythonOpen) {
          setPythonOpen(false);
        } else {
          triggerResetGlitch();
        }
        return;
      }

      if (pythonOpen) return;

      if (e.key === 'b' || e.key === 'B' || e.key === ' ') {
        e.preventDefault();
        handleBlink();
      } else if (e.key === 'd' || e.key === 'D') {
        cycleDensity();
      } else if (e.key === 'm' || e.key === 'M') {
        toggleSound();
      } else if (e.key >= '1' && e.key <= '5') {
        jumpToStage((Number(e.key) - 1) as EyeStage);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [pythonOpen, triggerResetGlitch, handleBlink, cycleDensity, toggleSound, jumpToStage]);

  const handleStagePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.pointerType === 'mouse') {
      if (e.button === 0) {
        syncStageAdvance();
      }
      return;
    }
    // Touch: update gaze right away and wait for release to distinguish tap vs drag
    const { viewW, viewH } = dimsRef.current;
    engineRef.current?.setPointerNormalized(
      (e.clientX - viewW * 0.5) / Math.max(1, viewW * 0.44),
      (e.clientY - viewH * 0.535) / Math.max(1, viewH * 0.44)
    );
    touchStartRef.current = { x: e.clientX, y: e.clientY, time: performance.now() };
  };

  const handleStagePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.pointerType === 'mouse' || !touchStartRef.current) return;
    const dx = e.clientX - touchStartRef.current.x;
    const dy = e.clientY - touchStartRef.current.y;
    const elapsed = performance.now() - touchStartRef.current.time;
    touchStartRef.current = null;
    if (Math.hypot(dx, dy) < 16 && elapsed < 420) {
      syncStageAdvance();
    }
  };

  const meta = STAGE_META[stage];
  const headingText = glitching ? 'GLITCH // REBOOTING' : meta.title;
  const whisperText = glitching
    ? 'SIGNAL FRACTURE // RESTORING OCULAR MATRIX'
    : meta.whisper;

  return (
    <main className="relative h-screen w-screen overflow-hidden bg-[#030103]">
      {/* Live Full-Viewport Interactive Full-Color ASCII Eye */}
      <canvas
        ref={canvasRef}
        onPointerDown={handleStagePointerDown}
        onPointerUp={handleStagePointerUp}
        aria-label={`${headingText}. Move pointer to guide gaze, click to awaken next form.`}
        className="ascii-stage block h-full w-full"
      />

      {/* Top HUD Bar */}
      <header className="pointer-events-none fixed inset-x-0 top-0 z-10 flex items-start justify-between gap-4 px-5 py-4 sm:px-7 sm:py-5">
        <div className="flex flex-col gap-2.5">
          <div className="flex items-center gap-2.5">
            <span
              className={`inline-block h-1.5 w-1.5 rounded-full ${glitching ? 'animate-ping bg-[#ff2a48]' : 'dot-pulse'}`}
              style={{
                backgroundColor: glitching ? '#ff2a48' : meta.accent,
                boxShadow: `0 0 10px ${glitching ? '#ff2a48' : meta.accent}`,
              }}
            />
            <h1
              className={`text-[11px] font-semibold tracking-[0.22em] transition-colors duration-300 sm:text-xs ${
                glitching ? 'text-[#ff3352]' : 'text-[#cf3a54]'
              }`}
            >
              {headingText}
            </h1>
          </div>

          {/* Discrete interactive form pips (0: Dormant .. 4: Mangekyo) */}
          <nav
            aria-label="Eye evolution stages"
            className="pointer-events-auto flex items-center gap-1.5"
          >
            {STAGES.map((s) => {
              const active = !glitching && stage === s;
              const passed = !glitching && stage > s;
              return (
                <button
                  key={s}
                  type="button"
                  title={STAGE_META[s].title}
                  aria-label={STAGE_META[s].title}
                  aria-pressed={active}
                  onClick={(e) => {
                    e.stopPropagation();
                    jumpToStage(s);
                  }}
                  className="group cursor-pointer py-1.5"
                >
                  <span
                    className={`block h-[2px] transition-all duration-300 ${
                      active
                        ? 'w-7 bg-[#f2294a] shadow-[0_0_8px_rgba(255,36,72,0.85)]'
                        : passed
                          ? 'w-4 bg-[#8a2135] group-hover:bg-[#d92947]'
                          : 'w-4 bg-[#3d1d24] group-hover:bg-[#823241]'
                    }`}
                  />
                </button>
              );
            })}
          </nav>
        </div>

        <p className="hidden pt-0.5 text-right text-[10px] tracking-[0.2em] text-[#6a4c53] sm:block">
          MOVE TO TRACK <span className="mx-1.5 text-[#43262d]">•</span> CLICK TO AWAKEN{' '}
          <span className="mx-1.5 text-[#43262d]">•</span> ESC TO RESET
        </p>
        <p className="pt-0.5 text-right text-[10px] tracking-[0.18em] text-[#6a4c53] sm:hidden">
          TAP TO AWAKEN
        </p>
      </header>

      {/* Bottom Atmospheric Whisper & Subtle Controls */}
      <footer className="pointer-events-none fixed inset-x-0 bottom-0 z-10 flex items-end justify-between gap-3 px-5 py-4 sm:items-center sm:px-7 sm:py-5">
        <span className="hidden text-[10px] tracking-[0.18em] text-[#4e333a] md:inline">
          {gridLabel} ASCII
        </span>

        <p
          className={`text-[10px] tracking-[0.22em] transition-colors duration-300 sm:text-[11px] md:absolute md:left-1/2 md:-translate-x-1/2 ${
            glitching ? 'text-[#ff3f5c]' : 'text-[#7b3544]'
          }`}
        >
          {whisperText}
        </p>

        <div className="pointer-events-auto flex items-center gap-2.5 text-[10px] tracking-[0.16em] text-[#6d4d55]">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              cycleDensity();
            }}
            title="Cycle ASCII density (D)"
            className="cursor-pointer transition-colors hover:text-[#e7cbd0]"
          >
            {DENSITY_PRESETS[density].label}
          </button>
          <span className="text-[#3a2027]">·</span>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              handleBlink();
            }}
            title="Blink (B / Space)"
            className="hidden cursor-pointer transition-colors hover:text-[#e7cbd0] sm:inline"
          >
            BLINK
          </button>
          <span className="hidden text-[#3a2027] sm:inline">·</span>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              toggleSound();
            }}
            title="Toggle sound effects (M)"
            className="cursor-pointer transition-colors hover:text-[#e7cbd0]"
          >
            {soundOn ? 'SFX ON' : 'SFX OFF'}
          </button>
          <span className="text-[#3a2027]">·</span>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setPythonOpen(true);
            }}
            className="cursor-pointer text-[#a93a4f] transition-colors hover:text-[#ff4967]"
          >
            PYTHON .PY
          </button>
        </div>
      </footer>

      <PythonDrawer open={pythonOpen} onClose={() => setPythonOpen(false)} />
    </main>
  );
}

export default App;
