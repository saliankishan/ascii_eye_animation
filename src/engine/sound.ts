import { EyeStage } from './asciiRamps';

class EyeAudio {
  private ctx: AudioContext | null = null;
  public enabled = true;

  private ensure(): AudioContext | null {
    if (!this.enabled || typeof window === 'undefined') return null;
    try {
      const AC =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AC) return null;
      if (!this.ctx) {
        this.ctx = new AC();
      }
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return this.ctx;
    } catch {
      return null;
    }
  }

  public playAwaken(stage: EyeStage): void {
    const ctx = this.ensure();
    if (!ctx) return;
    const now = ctx.currentTime;

    if (stage === 0) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(220, now);
      osc.frequency.exponentialRampToValueAtTime(92, now + 0.32);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.04, now + 0.025);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.36);
      osc.connect(gain).connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.38);
      return;
    }

    if (stage === 4) {
      // Mangekyo: deep resonant sub + haunting crystalline swirling harmonic triad
      const sub = ctx.createOscillator();
      const subGain = ctx.createGain();
      sub.type = 'sine';
      sub.frequency.setValueAtTime(118, now);
      sub.frequency.exponentialRampToValueAtTime(44, now + 1.05);
      subGain.gain.setValueAtTime(0.0001, now);
      subGain.gain.linearRampToValueAtTime(0.09, now + 0.03);
      subGain.gain.exponentialRampToValueAtTime(0.0001, now + 1.15);
      sub.connect(subGain).connect(ctx.destination);
      sub.start(now);
      sub.stop(now + 1.18);

      const freqs = [311.13, 466.16, 622.25, 932.33];
      freqs.forEach((f, idx) => {
        const osc = ctx.createOscillator();
        const filter = ctx.createBiquadFilter();
        const g = ctx.createGain();
        osc.type = idx % 2 === 0 ? 'triangle' : 'sine';
        osc.frequency.setValueAtTime(f * 0.72, now);
        osc.frequency.exponentialRampToValueAtTime(f, now + 0.16);
        osc.frequency.exponentialRampToValueAtTime(f * 0.992, now + 1.35);

        filter.type = 'bandpass';
        filter.frequency.setValueAtTime(f * 1.4, now);
        filter.Q.value = 3.2;

        const peak = 0.042 / (idx * 0.55 + 1);
        g.gain.setValueAtTime(0.0001, now);
        g.gain.linearRampToValueAtTime(peak, now + 0.035 + idx * 0.012);
        g.gain.exponentialRampToValueAtTime(0.0001, now + 1.38 - idx * 0.12);

        osc.connect(filter).connect(g).connect(ctx.destination);
        osc.start(now);
        osc.stop(now + 1.42);
      });
      return;
    }

    // Standard Tomoe (1, 2, 3): taut rising glassy flare + soft heartbeat sub
    const base = 270 + stage * 58;
    const ratios = [1, 1.498, 2.01];
    ratios.forEach((ratio, idx) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = idx === 1 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(base * ratio * 0.66, now);
      osc.frequency.exponentialRampToValueAtTime(base * ratio, now + 0.11);
      osc.frequency.exponentialRampToValueAtTime(base * ratio * 1.025, now + 0.56);

      const peak = 0.048 / (idx + 1);
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(peak, now + 0.018);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.58);

      osc.connect(g).connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.6);
    });

    const thump = ctx.createOscillator();
    const tGain = ctx.createGain();
    thump.type = 'sine';
    thump.frequency.setValueAtTime(105 + stage * 8, now);
    thump.frequency.exponentialRampToValueAtTime(48, now + 0.24);
    tGain.gain.setValueAtTime(0.0001, now);
    tGain.gain.linearRampToValueAtTime(0.06, now + 0.015);
    tGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.26);
    thump.connect(tGain).connect(ctx.destination);
    thump.start(now);
    thump.stop(now + 0.28);
  }

  public playGlitch(): void {
    const ctx = this.ensure();
    if (!ctx) return;
    const now = ctx.currentTime;
    const dur = 1.12;

    // Filtered crackle burst
    const len = Math.floor(ctx.sampleRate * dur);
    const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
    const ch = buffer.getChannelData(0);
    let seed = 1337;
    for (let i = 0; i < len; i++) {
      seed = (seed * 16807) % 2147483647;
      const white = (seed / 2147483647) * 2 - 1;
      const env = Math.pow(1 - i / len, 0.9);
      const gate = ((Math.floor(i / (ctx.sampleRate * 0.042)) * 7) % 3) === 0 ? 0.18 : 1.0;
      ch[i] = white * env * gate;
    }

    const noise = ctx.createBufferSource();
    noise.buffer = buffer;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.value = 2.6;
    filter.frequency.setValueAtTime(2400, now);
    filter.frequency.exponentialRampToValueAtTime(520, now + 0.28);
    filter.frequency.setValueAtTime(3200, now + 0.34);
    filter.frequency.exponentialRampToValueAtTime(280, now + 0.78);
    filter.frequency.setValueAtTime(1400, now + 0.84);
    filter.frequency.exponentialRampToValueAtTime(220, now + dur);

    const nGain = ctx.createGain();
    nGain.gain.setValueAtTime(0.0001, now);
    nGain.gain.linearRampToValueAtTime(0.075, now + 0.02);
    nGain.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    noise.connect(filter).connect(nGain).connect(ctx.destination);
    noise.start(now);
    noise.stop(now + dur + 0.02);

    // Stuttering descending optical lock-loss pitch tears
    const steps = [880, 620, 1140, 410, 290, 540, 185];
    steps.forEach((freq, idx) => {
      const t0 = now + idx * 0.115;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(freq, t0);
      osc.frequency.exponentialRampToValueAtTime(freq * 0.62, t0 + 0.085);

      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 1250;

      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime(0.022 * (1 - idx * 0.1), t0 + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.09);

      osc.connect(lp).connect(g).connect(ctx.destination);
      osc.start(t0);
      osc.stop(t0 + 0.095);
    });
  }
}

export const eyeAudio = new EyeAudio();
