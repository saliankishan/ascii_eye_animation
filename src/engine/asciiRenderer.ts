import { ASCII_RAMP, RAMP_LEN } from './asciiRamps';
import { EyeGridOutput } from './eyeModel';

const ATLAS_COLS = 10;
const ATLAS_ROWS = 8;
const TILE_W = 36;
const TILE_H = 62;

const VERT_SRC = `
  attribute vec2 aPos;
  varying vec2 vUv;
  void main() {
    vUv = aPos * 0.5 + 0.5;
    gl_Position = vec4(aPos, 0.0, 1.0);
  }
`;

const FRAG_SRC = `
  precision mediump float;

  varying vec2 vUv;

  uniform sampler2D uAtlas;
  uniform sampler2D uCells;
  uniform sampler2D uGlow;
  uniform vec2 uGridSize;
  uniform vec2 uAtlasGrid;
  uniform float uAura;
  uniform float uInvert;
  uniform float uTime;

  void main() {
    // Flip Y so row 0 of our JS grid maps cleanly to the top of the screen
    vec2 uv = vec2(vUv.x, 1.0 - vUv.y);

    // Subtle deep velvet obsidian-crimson atmospheric backdrop centered on eye
    vec2 centered = (uv - vec2(0.5, 0.535)) * vec2(1.15, 1.55);
    float dist2 = dot(centered, centered);
    vec3 bg = mix(
      vec3(0.012, 0.004, 0.008),
      vec3(0.115, 0.006, 0.024) * (0.55 + 0.85 * uAura),
      exp(-dist2 * 2.15)
    );
    if (uInvert > 0.5) {
      bg = vec3(0.09, 0.006, 0.018);
    }

    vec2 cellPos = uv * uGridSize;
    vec2 cellIdx = floor(cellPos);
    vec2 localUv = fract(cellPos);
    vec2 sampleUv = (cellIdx + 0.5) / uGridSize;

    vec4 cell = texture2D(uCells, sampleUv);
    float glyphIdx = floor(cell.a * 255.0 + 0.5);

    vec3 glyphColor = vec3(0.0);
    if (glyphIdx >= 0.5) {
      float gCol = mod(glyphIdx, uAtlasGrid.x);
      float gRow = floor(glyphIdx / uAtlasGrid.x);
      // Slight inset guards against bleeding from adjacent atlas cells
      vec2 padded = localUv * 0.90 + 0.05;
      vec2 atlasUv = (vec2(gCol, gRow) + padded) / uAtlasGrid;
      float alpha = texture2D(uAtlas, atlasUv).a;
      // Subtle ink contrast boost so thin bright monospace glyphs feel crisp & etched
      float crisp = smoothstep(0.10, 0.84, alpha);
      // Mild fill tint inside luminous crimson iris cells adds silky tonal continuity
      // while keeping every ASCII character cleanly sculpted and readable
      float luma = dot(cell.rgb, vec3(0.299, 0.587, 0.114));
      float underTint = (0.09 + 0.11 * luma) * smoothstep(0.08, 0.45, luma);
      glyphColor = cell.rgb * (crisp * 1.16 + underTint);
    }

    // Soft multi-ring velvety crimson & specular catchlight halation behind glyphs
    vec2 step1 = vec2(2.4, 1.35) / uGridSize;
    vec2 step2 = vec2(5.6, 3.10) / uGridSize;
    vec3 bloom = texture2D(uGlow, uv).rgb * 0.24;
    bloom += texture2D(uGlow, clamp(uv + vec2( step1.x, 0.0), 0.0, 1.0)).rgb * 0.11;
    bloom += texture2D(uGlow, clamp(uv + vec2(-step1.x, 0.0), 0.0, 1.0)).rgb * 0.11;
    bloom += texture2D(uGlow, clamp(uv + vec2(0.0,  step1.y), 0.0, 1.0)).rgb * 0.11;
    bloom += texture2D(uGlow, clamp(uv + vec2(0.0, -step1.y), 0.0, 1.0)).rgb * 0.11;
    bloom += texture2D(uGlow, clamp(uv + vec2( step2.x,  step2.y), 0.0, 1.0)).rgb * 0.08;
    bloom += texture2D(uGlow, clamp(uv + vec2(-step2.x,  step2.y), 0.0, 1.0)).rgb * 0.08;
    bloom += texture2D(uGlow, clamp(uv + vec2( step2.x, -step2.y), 0.0, 1.0)).rgb * 0.08;
    bloom += texture2D(uGlow, clamp(uv + vec2(-step2.x, -step2.y), 0.0, 1.0)).rgb * 0.08;

    // Micro-scanline sheen kept extremely restrained so it whispers depth, never noise
    float scan = 0.97 + 0.03 * sin(uv.y * uGridSize.y * 6.2831853 + uTime * 0.4);
    vec3 outCol = (bg + bloom * 0.56 + glyphColor) * scan;

    // Gentle edge vignette pulling outer frame peacefully back to #030103
    vec2 edge = vUv * 2.0 - 1.0;
    float vig = 1.0 - dot(edge, edge) * 0.14;
    outCol *= clamp(vig, 0.65, 1.0);

    gl_FragColor = vec4(clamp(outCol, 0.0, 1.0), 1.0);
  }
`;

function buildGlyphAtlasCanvas(): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = ATLAS_COLS * TILE_W;
  canvas.height = ATLAS_ROWS * TILE_H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `700 ${Math.round(TILE_H * 0.80)}px "JetBrains Mono", "Consolas", "SFMono-Regular", Menlo, monospace`;

  for (let i = 0; i < RAMP_LEN; i++) {
    const ch = ASCII_RAMP[i];
    if (ch === ' ') continue;
    const gx = i % ATLAS_COLS;
    const gy = Math.floor(i / ATLAS_COLS);
    const cx = (gx + 0.5) * TILE_W;
    const cy = (gy + 0.52) * TILE_H;
    ctx.fillText(ch, cx, cy);
  }

  return canvas;
}

function compileShader(gl: WebGLRenderingContext, type: number, src: string): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, src);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

export class AsciiEyeRenderer {
  private canvas: HTMLCanvasElement;
  private gl: WebGLRenderingContext | null = null;
  private ctx2d: CanvasRenderingContext2D | null = null;

  private program: WebGLProgram | null = null;
  private quadBuf: WebGLBuffer | null = null;
  private atlasTex: WebGLTexture | null = null;
  private cellsTex: WebGLTexture | null = null;
  private glowTex: WebGLTexture | null = null;

  private uGridSize: WebGLUniformLocation | null = null;
  private uAtlasGrid: WebGLUniformLocation | null = null;
  private uAura: WebGLUniformLocation | null = null;
  private uInvert: WebGLUniformLocation | null = null;
  private uTime: WebGLUniformLocation | null = null;

  private glowRgba = new Uint8Array(0);
  private texCols = 0;
  private texRows = 0;
  private elapsed = 0;

  public readonly cellAspect = TILE_W / TILE_H;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    if (!this.initWebGL()) {
      this.ctx2d = canvas.getContext('2d', { alpha: false });
    }
  }

  private initWebGL(): boolean {
    const gl = this.canvas.getContext('webgl', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: false,
    });
    if (!gl) return false;

    const vs = compileShader(gl, gl.VERTEX_SHADER, VERT_SRC);
    const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAG_SRC);
    if (!vs || !fs) return false;

    const prog = gl.createProgram();
    if (!prog) return false;
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    gl.deleteShader(vs);
    gl.deleteShader(fs);

    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      gl.deleteProgram(prog);
      return false;
    }

    const quad = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
      gl.STATIC_DRAW
    );

    const aPos = gl.getAttribLocation(prog, 'aPos');
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

    gl.useProgram(prog);

    const makeTex = (filter: number) => {
      const t = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
      return t;
    };

    this.gl = gl;
    this.program = prog;
    this.quadBuf = quad;
    this.atlasTex = makeTex(gl.LINEAR);
    this.cellsTex = makeTex(gl.NEAREST);
    this.glowTex = makeTex(gl.LINEAR);

    gl.uniform1i(gl.getUniformLocation(prog, 'uAtlas'), 0);
    gl.uniform1i(gl.getUniformLocation(prog, 'uCells'), 1);
    gl.uniform1i(gl.getUniformLocation(prog, 'uGlow'), 2);
    this.uGridSize = gl.getUniformLocation(prog, 'uGridSize');
    this.uAtlasGrid = gl.getUniformLocation(prog, 'uAtlasGrid');
    this.uAura = gl.getUniformLocation(prog, 'uAura');
    this.uInvert = gl.getUniformLocation(prog, 'uInvert');
    this.uTime = gl.getUniformLocation(prog, 'uTime');

    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    this.rebuildAtlas();
    return true;
  }

  public rebuildAtlas(): void {
    const gl = this.gl;
    if (!gl || !this.atlasTex) return;
    const atlasCanvas = buildGlyphAtlasCanvas();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.atlasTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, atlasCanvas);
  }

  public resize(cssW: number, cssH: number, dpr: number): void {
    const clampedDpr = Math.min(dpr, 2);
    const pw = Math.max(1, Math.round(cssW * clampedDpr));
    const ph = Math.max(1, Math.round(cssH * clampedDpr));
    if (this.canvas.width !== pw || this.canvas.height !== ph) {
      this.canvas.width = pw;
      this.canvas.height = ph;
    }
    if (this.gl) {
      this.gl.viewport(0, 0, pw, ph);
    }
  }

  public draw(grid: EyeGridOutput, dt: number): void {
    this.elapsed += dt;
    if (this.gl) {
      this.drawWebGL(grid);
    } else if (this.ctx2d) {
      this.drawCanvas2D(grid);
    }
  }

  private drawWebGL(grid: EyeGridOutput): void {
    const gl = this.gl!;
    const { cols, rows, cells, glow, auraEnergy, invertPulse } = grid;
    const total = cols * rows;

    if (this.glowRgba.length !== total * 4) {
      this.glowRgba = new Uint8Array(total * 4);
    }
    const gOut = this.glowRgba;
    for (let i = 0; i < total; i++) {
      const gw = glow[i];
      const i4 = i * 4;
      if (gw === 0) {
        gOut[i4] = 0;
        gOut[i4 + 1] = 0;
        gOut[i4 + 2] = 0;
        gOut[i4 + 3] = 255;
      } else {
        const s = gw / 255;
        gOut[i4] = (cells[i4] * s) | 0;
        gOut[i4 + 1] = (cells[i4 + 1] * s) | 0;
        gOut[i4 + 2] = (cells[i4 + 2] * s) | 0;
        gOut[i4 + 3] = 255;
      }
    }

    const resized = this.texCols !== cols || this.texRows !== rows;
    this.texCols = cols;
    this.texRows = rows;

    gl.useProgram(this.program);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.atlasTex);

    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.cellsTex);
    if (resized) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, cols, rows, 0, gl.RGBA, gl.UNSIGNED_BYTE, cells);
    } else {
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, cols, rows, gl.RGBA, gl.UNSIGNED_BYTE, cells);
    }

    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, this.glowTex);
    if (resized) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, cols, rows, 0, gl.RGBA, gl.UNSIGNED_BYTE, gOut);
    } else {
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, cols, rows, gl.RGBA, gl.UNSIGNED_BYTE, gOut);
    }

    gl.uniform2f(this.uGridSize, cols, rows);
    gl.uniform2f(this.uAtlasGrid, ATLAS_COLS, ATLAS_ROWS);
    gl.uniform1f(this.uAura, auraEnergy);
    gl.uniform1f(this.uInvert, invertPulse ? 1.0 : 0.0);
    gl.uniform1f(this.uTime, this.elapsed);

    gl.drawArrays(gl.TRIANGLES, 0, 6);
  }

  private drawCanvas2D(grid: EyeGridOutput): void {
    const ctx = this.ctx2d!;
    const w = this.canvas.width;
    const h = this.canvas.height;
    const { cols, rows, cells, auraEnergy } = grid;

    ctx.fillStyle = '#030103';
    ctx.fillRect(0, 0, w, h);

    const grad = ctx.createRadialGradient(
      w * 0.5,
      h * 0.535,
      w * 0.04,
      w * 0.5,
      h * 0.535,
      Math.max(w, h) * 0.46
    );
    grad.addColorStop(0, `rgba(92, 4, 20, ${0.14 + auraEnergy * 0.22})`);
    grad.addColorStop(1, 'rgba(3, 1, 3, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    const cw = w / cols;
    const ch = h / rows;
    ctx.font = `700 ${Math.max(4, Math.round(ch * 0.92))}px "JetBrains Mono", "Consolas", monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    // Group active cells by slightly quantized RGB bucket to minimize fillStyle churn
    const buckets = new Map<number, number[]>();
    const total = cols * rows;
    for (let i = 0; i < total; i++) {
      const i4 = i * 4;
      const gi = cells[i4 + 3];
      if (gi === 0) continue;
      const r = cells[i4] & 0xf8;
      const g = cells[i4 + 1] & 0xf8;
      const b = cells[i4 + 2] & 0xf8;
      const key = (r << 16) | (g << 8) | b;
      let list = buckets.get(key);
      if (!list) {
        list = [];
        buckets.set(key, list);
      }
      list.push(i);
    }

    buckets.forEach((indices, key) => {
      const r = (key >> 16) & 255;
      const g = (key >> 8) & 255;
      const b = key & 255;
      ctx.fillStyle = `rgb(${r},${g},${b})`;
      for (let k = 0; k < indices.length; k++) {
        const idx = indices[k];
        const gx = idx % cols;
        const gy = (idx / cols) | 0;
        const chText = ASCII_RAMP[cells[idx * 4 + 3]] || '.';
        ctx.fillText(chText, (gx + 0.5) * cw, (gy + 0.54) * ch);
      }
    });
  }

  public dispose(): void {
    const gl = this.gl;
    if (!gl) return;
    if (this.atlasTex) gl.deleteTexture(this.atlasTex);
    if (this.cellsTex) gl.deleteTexture(this.cellsTex);
    if (this.glowTex) gl.deleteTexture(this.glowTex);
    if (this.quadBuf) gl.deleteBuffer(this.quadBuf);
    if (this.program) gl.deleteProgram(this.program);
    this.gl = null;
  }
}
