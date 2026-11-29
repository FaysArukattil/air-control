/**
 * renderer/winEnhance.js — Real-Time WebGL2 Computational Low-Light Enhancer (Windows)
 *
 * Replaces slow CPU getImageData()/putImageData() LUT loops with a zero-readback GPU pipeline:
 *   Pass 1 (Ping-Pong FBO): Motion-adaptive temporal 3DNR accumulation across ~3–5 frames.
 *     - Static/slow regions blend with alpha=0.22 (cuts shot noise ~2x & recovers sub-8-bit levels).
 *     - Moving hand/fingers blend with alpha=0.88 (no motion ghosting).
 *   Pass 2 (Output Canvas):
 *     - Edge-preserving 5-tap spatial micro-denoise (smooths amplified shadow grain, keeps edges crisp).
 *     - Adaptive black-level pedestal subtraction + contrast stretch + Filmic shadow lift.
 *       Specifically fixes UVC manual-shutter cameras that output compressed pedestals (e.g. L65/67/69).
 */

const VS_SRC = `#version 300 es
in vec2 aPos;
out vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}`;

const FS_TEMPORAL = `#version 300 es
precision mediump float;
uniform sampler2D uCurr;
uniform sampler2D uPrev;
uniform float uFirst;
in vec2 vUv;
out vec4 outColor;
void main() {
  vec3 curr = texture(uCurr, vUv).rgb;
  if (uFirst > 0.5) {
    outColor = vec4(curr, 1.0);
    return;
  }
  vec3 prev = texture(uPrev, vUv).rgb;
  float diff = length(curr - prev);
  // Motion gate: static pixels accumulate (low alpha), moving hand updates immediately (high alpha)
  float alpha = mix(0.22, 0.88, smoothstep(0.025, 0.14, diff));
  outColor = vec4(mix(prev, curr, alpha), 1.0);
}`;

const FS_ENHANCE = `#version 300 es
precision mediump float;
uniform sampler2D uAccum;
uniform vec2 uTexel;
uniform float uBlack;
uniform float uSpan;
uniform float uGamma;
in vec2 vUv;
out vec4 outColor;

float luma(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }

void main() {
  vec3 c = texture(uAccum, vUv).rgb;
  float lc = luma(c);

  // Edge-preserving 5-tap spatial micro-denoise to suppress amplified 8-bit quantization noise
  vec3 n0 = texture(uAccum, vUv + vec2( uTexel.x, 0.0)).rgb;
  vec3 n1 = texture(uAccum, vUv + vec2(-uTexel.x, 0.0)).rgb;
  vec3 n2 = texture(uAccum, vUv + vec2(0.0,  uTexel.y)).rgb;
  vec3 n3 = texture(uAccum, vUv + vec2(0.0, -uTexel.y)).rgb;

  float w0 = exp(-abs(luma(n0) - lc) * 28.0);
  float w1 = exp(-abs(luma(n1) - lc) * 28.0);
  float w2 = exp(-abs(luma(n2) - lc) * 28.0);
  float w3 = exp(-abs(luma(n3) - lc) * 28.0);
  vec3 denoised = (c + n0 * w0 + n1 * w1 + n2 * w2 + n3 * w3) / (1.0 + w0 + w1 + w2 + w3);

  // Luma-preserving black-level subtraction + contrast stretch + shadow lift.
  // Subtracting a scalar black level from RGB directly amplifies dark-current color bias (turning dim frames blue/purple).
  // Instead, stretch luma cleanly and scale RGB proportionally while suppressing extreme chroma noise when signal span is tiny.
  float y = max(luma(denoised), 0.004);

  // When the sensor span is tiny (<= ~12/255) we have almost pure quantization noise.
  // Stretching that span would just amplify noise to full grey. Instead, skip black-subtract
  // and apply pure aggressive gamma lift so the hand is still visible without grey mush.
  float spanOk = smoothstep(0.02, 0.07, uSpan);   // 0 when span<~5, 1 when span>~18 out of 255
  float gammaActual = mix(0.35, uGamma, spanOk);   // stronger lift (0.35) when span is too small

  float yStretch = clamp((y - uBlack * spanOk) / max(uSpan, 0.035), 0.0, 1.0);
  float yNorm = mix(y / 0.3, yStretch, spanOk);    // pure rescale (no black sub) when noise floor
  yNorm = clamp(yNorm, 0.0, 1.0);

  float yLift = pow(yNorm, gammaActual);
  yLift = clamp(mix(yLift, yLift * yLift * (3.0 - 2.0 * yLift), 0.25), 0.0, 1.0);

  vec3 colorScaled = clamp(denoised * (yLift / y), 0.0, 1.0);
  // When raw dynamic range is tiny (< ~20 levels), suppress heavy color noise so the hand stays clean & trackable
  float chromaKeep = smoothstep(0.02, 0.12, uSpan);
  vec3 finalRgb = mix(vec3(yLift), colorScaled, mix(0.35, 1.0, chromaKeep));
  outColor = vec4(finalRgb, 1.0);
}`;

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

function createTex(gl, w, h) {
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
   * @param {HTMLCanvasElement} [targetCanvas] Optional visible canvas for Live preview
   */
  constructor(targetCanvas) {
    this.canvas = targetCanvas || document.createElement('canvas');
    this.gl = null;
    this.ok = false;
    this.active = false;
    this.w = 0;
    this.h = 0;
    this.ping = 0;
    this.firstFrame = true;
    this.blackEma = 0;
    this.spanEma = 1;
    this.lastMs = 0;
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

      this.progTemp = createProgram(gl, VS_SRC, FS_TEMPORAL);
      this.progEnh = createProgram(gl, VS_SRC, FS_ENHANCE);

      const quad = new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]);
      this.vao = gl.createVertexArray();
      gl.bindVertexArray(this.vao);
      const vbo = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      gl.bufferData(gl.ARRAY_BUFFER, quad, gl.STATIC_DRAW);

      for (const prog of [this.progTemp, this.progEnh]) {
        const loc = gl.getAttribLocation(prog, 'aPos');
        gl.enableVertexAttribArray(loc);
        gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
      }

      this.uCurr = gl.getUniformLocation(this.progTemp, 'uCurr');
      this.uPrev = gl.getUniformLocation(this.progTemp, 'uPrev');
      this.uFirst = gl.getUniformLocation(this.progTemp, 'uFirst');

      this.uAccum = gl.getUniformLocation(this.progEnh, 'uAccum');
      this.uTexel = gl.getUniformLocation(this.progEnh, 'uTexel');
      this.uBlack = gl.getUniformLocation(this.progEnh, 'uBlack');
      this.uSpan = gl.getUniformLocation(this.progEnh, 'uSpan');
      this.uGamma = gl.getUniformLocation(this.progEnh, 'uGamma');

      this.texCurr = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, this.texCurr);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

      this.fbos = [gl.createFramebuffer(), gl.createFramebuffer()];
      this.texAccum = [null, null];
      this.ok = true;

      // Chromium can silently reclaim WebGL contexts under memory pressure. Recover automatically
      // so the pipeline resumes on the next frame rather than staying dark forever.
      if (!this._ctxListenersAdded) {
        this._ctxListenersAdded = true;
        this.canvas.addEventListener('webglcontextlost', (e) => {
          e.preventDefault();          // allow restoration
          this.ok = false;
          this.gl = null;
          this.active = false;
          this.firstFrame = true;
        });
        this.canvas.addEventListener('webglcontextrestored', () => {
          this._init();                // rebuild programs, VAO, FBOs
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
    this.canvas.width = w;
    this.canvas.height = h;
    for (let i = 0; i < 2; i++) {
      if (this.texAccum[i]) gl.deleteTexture(this.texAccum[i]);
      this.texAccum[i] = createTex(gl, w, h);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbos[i]);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.texAccum[i], 0);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.firstFrame = true;
  }

  reset() {
    this.firstFrame = true;
    this.active = false;
  }

  /**
   * Run temporal 3DNR + adaptive tone stretch on one video frame.
   * @param {HTMLVideoElement} video
   * @param {number} p5 5th-percentile luma (0..255)
   * @param {number} p95 95th-percentile luma (0..255)
   * @param {number} rawLuma Mean luma (0..255)
   * @returns {HTMLCanvasElement|null}
   */
  process(video, p5, p95, rawLuma) {
    if (!this.ok || !video.videoWidth || !video.videoHeight) return null;
    const t0 = performance.now();
    const gl = this.gl;
    const w = Math.min(video.videoWidth, 640);
    const h = Math.max(1, Math.round(w * (video.videoHeight / video.videoWidth)));
    if (this.w !== w || this.h !== h) this._resize(w, h);

    // Smooth black-level pedestal & contrast span so exposure never pumps/flickers.
    // E.g. for L65/67/69: blackTarget ≈ 62/255, spanTarget ≈ max(4*1.4, 12)/255 = 12/255.
    const blackTarget = Math.max(0, (p5 - 3) / 255);
    const rawSpan = Math.max(p95 - p5, 1);
    const spanTarget = Math.max(rawSpan * 1.25, 12) / 255;
    if (this.firstFrame) {
      this.blackEma = blackTarget;
      this.spanEma = spanTarget;
    } else {
      this.blackEma = this.blackEma * 0.85 + blackTarget * 0.15;
      this.spanEma = this.spanEma * 0.85 + spanTarget * 0.15;
    }
    // Stronger gamma lift when overall scene is dark, or when sensor span is tiny (quantization noise)
    const gamma = rawSpan < 10 ? 0.35 : rawLuma < 85 ? 0.58 : rawLuma < 120 ? 0.72 : 0.88;

    gl.bindVertexArray(this.vao);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.texCurr);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video);

    // Pass 1: Temporal 3DNR into fbos[pong]
    const pong = 1 - this.ping;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbos[pong]);
    gl.viewport(0, 0, w, h);
    gl.useProgram(this.progTemp);
    gl.uniform1i(this.uCurr, 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.texAccum[this.ping]);
    gl.uniform1i(this.uPrev, 1);
    gl.uniform1f(this.uFirst, this.firstFrame ? 1.0 : 0.0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    // Pass 2: Spatial edge-preserving denoise + black-level/contrast stretch to output canvas
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, w, h);
    gl.useProgram(this.progEnh);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.texAccum[pong]);
    gl.uniform1i(this.uAccum, 0);
    gl.uniform2f(this.uTexel, 1 / w, 1 / h);
    gl.uniform1f(this.uBlack, this.blackEma);
    gl.uniform1f(this.uSpan, this.spanEma);
    gl.uniform1f(this.uGamma, gamma);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    this.ping = pong;
    this.firstFrame = false;
    this.active = true;
    this.lastMs = performance.now() - t0;
    return this.canvas;
  }
}
