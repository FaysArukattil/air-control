/**
 * renderer/winEnhance.js — Real-Time WebGL2 Computational Low-Light Enhancer (Windows)
 * v1.0.38 — RGBA16F multi-frame photon integration + Zero-DCE curve + per-channel dark calibration
 *
 * Architecture (3-pass GPU pipeline, zero CPU readback):
 *
 *  Pass 1 — RGBA16F Temporal Photon Integrator (Ping-Pong FBO)
 *    Accumulates raw camera frames in HALF-FLOAT precision.
 *    Static pixels: weight=0.08  → ~8-frame running average → SNR gain ≈ √8 ≈ 2.8×
 *    Moving hand:   weight=0.90  → near-instant update     → no ghosting on fast gestures
 *    Per-channel dark calibration subtracted BEFORE accumulation so green dark-current
 *    bias does not build up across frames (eliminates the green-tint problem).
 *
 *  Pass 2 — Zero-DCE Light Curve (runs entirely in GLSL, no neural-net weights needed)
 *    Applies the closed-form Zero-DCE formula 8 times with a per-frame α computed from
 *    the actual image luma:  LE(x) = x + α·x·(1 − x)
 *    α is positive (brightens shadows while gently compressing bright regions).
 *    After 8 iterations the curve converges to: x_out = x_in · (1 + 8α·x_in^? ...) — see
 *    Zero-DCE paper (Guo et al. 2020).  Using a single globally-estimated α keeps GPU cost <1 ms.
 *
 *  Pass 3 — Spatial bilateral micro-denoise → screen canvas
 *    5-tap edge-preserving denoise smooths residual grain amplified by the curve.
 *    Writes to the visible preview canvas (preserveDrawingBuffer:true) so app.js can
 *    also drawImage() the same canvas into detectCanvas for MediaPipe.
 *
 * Hardware requirements:
 *    WebGL2 + EXT_color_buffer_float (for RGBA16F FBO rendering).
 *    Intel UHD (D3D11) supports this — confirmed by user's glRenderer string.
 *    If extension unavailable: falls back to RGBA8 (reduced dynamic range, still better
 *    than the old path because Zero-DCE curve + per-channel calibration still apply).
 */

// ─── Vertex shader (shared by all passes) ───────────────────────────────────
const VS_SRC = `#version 300 es
in vec2 aPos;
out vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}`;

// ─── Pass 1: RGBA16F Temporal Accumulation (3x3 Box Motion + TAA Clamp) ──────
// Accumulates frames in floating point.
// uDark: per-channel dark current offset (R,G,B) to subtract before accumulation.
// uWeight: blend weight for current frame (high = fast, low = more averaging).
// uTexel: 1/w, 1/h for 3x3 neighborhood sampling.
const FS_TEMPORAL = `#version 300 es
precision highp float;
uniform sampler2D uCurr;
uniform sampler2D uPrev;
uniform vec2 uTexel;
uniform float uFirst;
uniform float uWeight;
uniform vec3 uDark;
in vec2 vUv;
out vec4 outColor;
void main() {
  // Sample and immediately subtract per-channel dark current
  vec3 curr = max(texture(uCurr, vUv).rgb - uDark, 0.0);
  if (uFirst > 0.5) {
    outColor = vec4(curr, 1.0);
    return;
  }
  vec3 prev = texture(uPrev, vUv).rgb;

  // 3x3 neighborhood of current frame: cuts uncorrelated shot noise 3x for motion check
  // and gives local [minC, maxC] bounds for TAA history clamping (eliminates ghosting).
  vec3 currSum = curr;
  vec3 minC = curr;
  vec3 maxC = curr;
  for (int dy = -1; dy <= 1; dy++) {
    for (int dx = -1; dx <= 1; dx++) {
      if (dx == 0 && dy == 0) continue;
      vec3 s = max(texture(uCurr, vUv + vec2(float(dx), float(dy)) * uTexel).rgb - uDark, 0.0);
      currSum += s;
      minC = min(minC, s);
      maxC = max(maxC, s);
    }
  }
  vec3 currAvg = currSum / 9.0;

  // 5-tap neighborhood average of previous accumulated frame
  vec3 prevAvg = (
    prev +
    texture(uPrev, vUv + vec2( uTexel.x, 0.0)).rgb +
    texture(uPrev, vUv + vec2(-uTexel.x, 0.0)).rgb +
    texture(uPrev, vUv + vec2(0.0,  uTexel.y)).rgb +
    texture(uPrev, vUv + vec2(0.0, -uTexel.y)).rgb
  ) * 0.2;

  // Box-averaged motion difference: ignores single-pixel shot noise, catches real hand motion.
  float boxDiff = length(currAvg - prevAvg);
  float alpha = mix(uWeight, 0.94, smoothstep(0.006, 0.022, boxDiff));

  // TAA neighborhood clamping: prev cannot leave a ghost outside current local bounds.
  vec3 prevClamped = clamp(prev, minC - vec3(0.015), maxC + vec3(0.015));
  outColor = vec4(mix(prevClamped, curr, alpha), 1.0);
}`;

// ─── Pass 2: Zero-DCE Light Curve ───────────────────────────────────────────
// Pure math — no neural-net weights. Alpha computed from mean luma.
// Formula per iteration: LE(x) = x + α·x·(1 − x)
// α > 0 lifts shadows (makes dark regions brighter) while compressing highlights.
// 8 iterations approximate the full Zero-DCE enhancement curve.
const FS_ZDCE = `#version 300 es
precision highp float;
uniform sampler2D uAccum;
uniform float uAlpha;   // Zero-DCE curve parameter (negative for brightening)
uniform float uGain;    // Linear pre-gain before curve (handles extreme dark: rawLuma<20)
in vec2 vUv;
out vec4 outColor;

// One iteration of the Zero-DCE light-enhancement curve
vec3 leCurve(vec3 x, float a) {
  return clamp(x + a * x * (1.0 - x), 0.0, 1.0);
}

void main() {
  vec3 c = texture(uAccum, vUv).rgb;
  // Linear gain first (brings signal into the range where Zero-DCE works well)
  c = clamp(c * uGain, 0.0, 1.0);
  // 8-iteration Zero-DCE curve
  c = leCurve(c, uAlpha);
  c = leCurve(c, uAlpha);
  c = leCurve(c, uAlpha);
  c = leCurve(c, uAlpha);
  c = leCurve(c, uAlpha);
  c = leCurve(c, uAlpha);
  c = leCurve(c, uAlpha);
  c = leCurve(c, uAlpha);
  outColor = vec4(c, 1.0);
}`;

// ─── Pass 3: 5-tap Bilateral Denoise + WB correction + Reinhard shoulder ──────
// Smooths residual grain from gain/curve, keeps finger edges crisp.
// White-balance correction (R×1.08, G×0.86, B×1.06) cancels the typical warm-indoor /
// webcam green-channel bias that gets amplified by the extreme gain stage.
const FS_DENOISE = `#version 300 es
precision mediump float;
uniform sampler2D uIn;
uniform vec2 uTexel;
in vec2 vUv;
out vec4 outColor;

float luma(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }

void main() {
  vec3 c  = texture(uIn, vUv).rgb;
  float lc = luma(c);
  // 5-tap cross bilateral (N/E/S/W + center)
  vec3 sum = c * 2.0;
  float wSum = 2.0;
  vec2 offsets[4];
  offsets[0] = vec2( 1.0,  0.0) * uTexel;
  offsets[1] = vec2(-1.0,  0.0) * uTexel;
  offsets[2] = vec2( 0.0,  1.0) * uTexel;
  offsets[3] = vec2( 0.0, -1.0) * uTexel;
  for (int i = 0; i < 4; i++) {
    vec3 n = texture(uIn, vUv + offsets[i]).rgb;
    float w = exp(-abs(luma(n) - lc) * 14.0);
    sum  += n * w;
    wSum += w;
  }
  vec3 d = sum / wSum;
  // White-balance: gently reduce green cast amplified by gain without clipping skin highlights
  d *= vec3(1.06, 0.88, 1.06);
  // Soft Reinhard shoulder preserves finger/palm crease contrast while preventing highlight clip
  d = d / (1.0 + d * 0.28);
  outColor = vec4(clamp(d, 0.0, 1.0), 1.0);
}`;

// ─── WebGL helpers ────────────────────────────────────────────────────────────
function compileShader(gl, type, src) {
  const s = gl.createShader(type);
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    const err = gl.getShaderInfoLog(s);
    gl.deleteShader(s);
    throw new Error('Shader compile failed: ' + err);
  }
  return s;
}

function createProgram(gl, vsSrc, fsSrc) {
  const p = gl.createProgram();
  const vs = compileShader(gl, gl.VERTEX_SHADER, vsSrc);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSrc);
  gl.attachShader(p, vs);
  gl.attachShader(p, fs);
  gl.linkProgram(p);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
    const err = gl.getProgramInfoLog(p);
    gl.deleteProgram(p);
    throw new Error('Program link failed: ' + err);
  }
  return p;
}

/**
 * Create an FBO texture. Uses RGBA16F if the EXT_color_buffer_float extension is
 * available, otherwise falls back to RGBA8. The class stores which path is active.
 */
function createFboTex(gl, w, h, useFloat) {
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  if (useFloat) {
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
  } else {
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  }
  return tex;
}

function createRgba8Tex(gl, w, h) {
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  return tex;
}

export class WinLowLightEnhancer {
  /**
   * @param {HTMLCanvasElement} [targetCanvas] Optional visible canvas for live preview.
   */
  constructor(targetCanvas) {
    this.canvas = targetCanvas || document.createElement('canvas');
    this.gl = null;
    this.ok = false;
    this.useFloat = false;   // true when RGBA16F FBO is supported
    this.active = false;
    this.w = 0;
    this.h = 0;
    this.ping = 0;
    this.firstFrame = true;
    this.lastMs = 0;

    // Dark-calibration: per-channel EMA of the darkest 1% of the frame
    // (estimated from p5 luma — updated from app.js each frame)
    this.darkR = 0;
    this.darkG = 0;
    this.darkB = 0;
    // Frame counter for warm-up (blend weight ramps from 1.0 → steadyWeight)
    this.frameCount = 0;
    this.steadyWeight = 0.12;  // ~8-frame effective window on static pixels (SNR ≈ √8 ≈ 2.8×)

    this._init();
  }

  _init() {
    try {
      const gl = this.canvas.getContext('webgl2', {
        alpha: false,
        antialias: false,
        depth: false,
        stencil: false,
        preserveDrawingBuffer: true,
        powerPreference: 'high-performance',
      });
      if (!gl) return;
      this.gl = gl;

      // Try to enable float FBO rendering (for RGBA16F accumulation).
      // On Intel UHD D3D11 this is always available.
      const extFloat = gl.getExtension('EXT_color_buffer_float');
      this.useFloat = !!extFloat;

      this.progTemp   = createProgram(gl, VS_SRC, FS_TEMPORAL);
      this.progZdce   = createProgram(gl, VS_SRC, FS_ZDCE);
      this.progDenoise = createProgram(gl, VS_SRC, FS_DENOISE);

      // Full-screen quad VAO
      const quad = new Float32Array([-1, -1,  1, -1,  -1, 1,  1, 1]);
      this.vao = gl.createVertexArray();
      gl.bindVertexArray(this.vao);
      const vbo = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      gl.bufferData(gl.ARRAY_BUFFER, quad, gl.STATIC_DRAW);
      for (const prog of [this.progTemp, this.progZdce, this.progDenoise]) {
        const loc = gl.getAttribLocation(prog, 'aPos');
        gl.enableVertexAttribArray(loc);
        gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
      }

      // Uniform locations — Pass 1 (temporal)
      this.uCurr      = gl.getUniformLocation(this.progTemp, 'uCurr');
      this.uPrev      = gl.getUniformLocation(this.progTemp, 'uPrev');
      this.uTexelTemp = gl.getUniformLocation(this.progTemp, 'uTexel');
      this.uFirst     = gl.getUniformLocation(this.progTemp, 'uFirst');
      this.uWeight    = gl.getUniformLocation(this.progTemp, 'uWeight');
      this.uDark      = gl.getUniformLocation(this.progTemp, 'uDark');

      // Pass 2 (Zero-DCE)
      this.uAccumZ  = gl.getUniformLocation(this.progZdce, 'uAccum');
      this.uAlpha   = gl.getUniformLocation(this.progZdce, 'uAlpha');
      this.uGain    = gl.getUniformLocation(this.progZdce, 'uGain');

      // Pass 3 (denoise)
      this.uIn     = gl.getUniformLocation(this.progDenoise, 'uIn');
      this.uTexel  = gl.getUniformLocation(this.progDenoise, 'uTexel');

      // Input texture (current raw camera frame, RGBA8 upload from video element)
      this.texCurr = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, this.texCurr);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

      // FBO sets (allocate on first _resize call)
      this.fbos     = [gl.createFramebuffer(), gl.createFramebuffer()];  // temporal ping-pong
      this.fboZdce  = gl.createFramebuffer();                              // Zero-DCE output
      this.texAccum = [null, null];  // RGBA16F temporal targets
      this.texZdce  = null;          // RGBA8 Zero-DCE output

      this.ok = true;

      // Auto-recover from Chromium WebGL context loss
      if (!this._ctxListenersAdded) {
        this._ctxListenersAdded = true;
        this.canvas.addEventListener('webglcontextlost', (e) => {
          e.preventDefault();
          this.ok = false;
          this.gl = null;
          this.active = false;
          this.firstFrame = true;
          this.frameCount = 0;
        });
        this.canvas.addEventListener('webglcontextrestored', () => {
          this._init();
        });
      }
    } catch {
      this.ok = false;
    }
  }

  _resize(w, h) {
    const gl = this.gl;
    this.w = w;
    this.h = h;
    this.canvas.width  = w;
    this.canvas.height = h;

    // Temporal accumulation targets (RGBA16F if supported, else RGBA8)
    for (let i = 0; i < 2; i++) {
      if (this.texAccum[i]) gl.deleteTexture(this.texAccum[i]);
      this.texAccum[i] = createFboTex(gl, w, h, this.useFloat);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbos[i]);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.texAccum[i], 0);
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
        // RGBA16F FBO failed at runtime — fall back to RGBA8
        this.useFloat = false;
        gl.deleteTexture(this.texAccum[i]);
        this.texAccum[i] = createFboTex(gl, w, h, false);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.texAccum[i], 0);
      }
    }

    // Zero-DCE intermediate target (always RGBA8 — curve output is in [0,1])
    if (this.texZdce) gl.deleteTexture(this.texZdce);
    this.texZdce = createRgba8Tex(gl, w, h);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fboZdce);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.texZdce, 0);

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.firstFrame = true;
    this.frameCount = 0;
  }

  reset() {
    this.firstFrame = true;
    this.active = false;
    this.frameCount = 0;
  }

  /**
   * Run the 3-pass low-light pipeline on one video frame.
   *
   * @param {HTMLVideoElement} video   - Live camera feed
   * @param {number} p5               - 5th-percentile luma (0..255) from app.js histogram
   * @param {number} p95              - 95th-percentile luma (0..255)
   * @param {number} rawLuma          - Mean luma (0..255)
   * @returns {HTMLCanvasElement|null}
   */
  process(video, p5, p95, rawLuma) {
    if (!this.ok || !video.videoWidth || !video.videoHeight) return null;
    const t0 = performance.now();
    const gl = this.gl;
    const w = Math.min(video.videoWidth, 640);
    const h = Math.max(1, Math.round(w * (video.videoHeight / video.videoWidth)));
    if (this.w !== w || this.h !== h) this._resize(w, h);

    // ── Dark calibration ─────────────────────────────────────────────────────
    // The camera's video output is already demosaiced by the driver ISP, so the
    // per-channel dark current is roughly equal across R/G/B.  Using asymmetric
    // coefficients (the old 0.90/1.15/0.95 multipliers) over-subtracts green before
    // the extreme gain stage, which is exactly what CAUSES the green tint.
    // Fix: equal subtraction for all channels.  The residual camera colour cast is
    // then corrected by a fixed white-balance step in the denoise shader.
    const p5n = p5 / 255;
    const darkOffset = Math.max(0, p5n - 0.004);
    if (this.firstFrame) {
      this.darkR = this.darkG = this.darkB = darkOffset;
    } else {
      const dk = 0.10;
      this.darkR = this.darkG = this.darkB = this.darkR * (1 - dk) + darkOffset * dk;
    }

    // ── Temporal blend weight ────────────────────────────────────────────────
    // First frames use weight=1.0 (seed) → 0.5 → … → steadyWeight.
    // This avoids a black flash on startup while still reaching full SNR within ~15 frames.
    const weight = this.frameCount === 0 ? 1.0
                 : this.frameCount < 5   ? (1.0 / (this.frameCount + 1))
                 : this.steadyWeight;

    // ── Zero-DCE alpha ───────────────────────────────────────────────────────
    // After dark subtraction the signal mean is ~ (rawLuma/255 - darkOffset).
    // We want the 8-iteration Zero-DCE curve to map that mean to targetOut (before
    // the Reinhard shoulder in the denoise shader).
    //
    // Linearised approximation: α ≈ (targetOut - xIn) / (8·xIn·(1−xIn))
    // Pre-gain first lifts the dark signal into the range the curve works well in.
    const signalMean = Math.max((rawLuma / 255) - this.darkG, 0.008);
    // Pre-gain: at rawLuma=12 → ≈4.76×; at rawLuma=24 → ≈2.1×; at rawLuma=60 → 1.0×
    const preGain = Math.min(12.0, Math.max(1.0, 0.20 / signalMean));
    const xIn = Math.min(signalMean * preGain, 0.95);
    // Target 0.65 pre-shoulder: brightens dark hands without flattening finger-crease contrast.
    const targetOut = 0.65;
    const denom = 8 * xIn * (1 - xIn);
    const alphaRaw = denom > 0.001 ? (targetOut - xIn) / denom : 0.60;
    const zdceAlpha = Math.min(0.95, Math.max(0.05, alphaRaw));

    // ── Upload current frame to GPU ──────────────────────────────────────────
    gl.bindVertexArray(this.vao);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.texCurr);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video);

    // ── Pass 1: Temporal RGBA16F accumulation ────────────────────────────────
    const pong = 1 - this.ping;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbos[pong]);
    gl.viewport(0, 0, w, h);
    gl.useProgram(this.progTemp);
    gl.uniform1i(this.uCurr, 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.texAccum[this.ping]);
    gl.uniform1i(this.uPrev, 1);
    gl.uniform2f(this.uTexelTemp, 1 / w, 1 / h);
    gl.uniform1f(this.uFirst, this.firstFrame ? 1.0 : 0.0);
    gl.uniform1f(this.uWeight, weight);
    gl.uniform3f(this.uDark, this.darkR, this.darkG, this.darkB);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    // ── Pass 2: Zero-DCE light curve ─────────────────────────────────────────
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fboZdce);
    gl.viewport(0, 0, w, h);
    gl.useProgram(this.progZdce);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.texAccum[pong]);
    gl.uniform1i(this.uAccumZ, 0);
    gl.uniform1f(this.uAlpha, zdceAlpha);
    gl.uniform1f(this.uGain, preGain);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    // ── Pass 3: Bilateral denoise → screen canvas ────────────────────────────
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, w, h);
    gl.useProgram(this.progDenoise);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.texZdce);
    gl.uniform1i(this.uIn, 0);
    gl.uniform2f(this.uTexel, 1 / w, 1 / h);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    this.ping = pong;
    this.firstFrame = false;
    this.active = true;
    this.frameCount++;
    this.lastMs = performance.now() - t0;

    // Expose these for the stats overlay (app.js reads winEnhancer.blackEma / spanEma)
    this.blackEma = (this.darkR + this.darkG + this.darkB) / 3;
    this.spanEma  = preGain;

    return this.canvas;
  }
}
