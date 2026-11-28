// 60Hz Real-Hand Image-Sequence Animation Compositor.
// Loads lightweight cleaned JPEG frame sequences and runs a GPU WebGL2 dual-texture
// sub-frame interpolator + chroma-luma matte shader at full 60Hz+ with minimal VRAM.

export const GESTURES = [
  {
    id: 'move',
    name: 'Move Cursor',
    badge: 'Open Palm',
    short: 'Glide your open palm to steer the pointer smoothly.',
    detail: 'Hold your open palm naturally toward the camera. Tracking anchors to your palm center so finger movements never jitter the cursor.',
    tip: 'Close into a fist anytime to pause the cursor and comfortably reposition your arm.',
    clips: ['cursor'],
  },
  {
    id: 'clutch',
    name: 'Pause & Reposition',
    badge: 'Closed Fist',
    short: 'Make a fist to lift the mouse and rest your arm.',
    detail: 'Curl all four fingers with your thumb tucked against your palm. The cursor stays locked while you move your hand back to center.',
    tip: 'Works just like lifting a physical mouse off a desk.',
    clips: ['paused'],
  },
  {
    id: 'click',
    name: 'Left Click & Drag',
    badge: 'Thumb + Index',
    short: 'Tap thumb and index to click; hold and move to drag.',
    detail: 'Bring your thumb and index fingertips together cleanly. Release quickly for a left click, or keep pinched and move to drag.',
    tip: 'The cursor locks automatically as your fingers approach so clicks never slip.',
    clips: ['tap'],
  },
  {
    id: 'rclick',
    name: 'Right Click',
    badge: 'Thumb + Pinky',
    short: 'Tap thumb and pinky together for context menus.',
    detail: 'Touch your thumb tip to your pinky tip and release quickly to open right-click options anywhere on screen.',
    tip: 'Keep index, middle, and ring relaxed so the pinky pinch registers cleanly.',
    clips: ['secondarytap'],
  },
  {
    id: 'volume',
    name: 'Volume',
    badge: 'Fist + Thumb',
    short: 'Fist with thumb out: tilt up or down to adjust volume.',
    detail: 'Curl all four fingers and extend your thumb. Point your thumb up to raise volume, or down to lower it.',
    tip: 'Hold the tilt continuously for smooth step-by-step adjustment.',
    clips: ['volume'],
  },
  {
    id: 'brightness',
    name: 'Brightness',
    badge: 'Shaka (Thumb + Pinky)',
    short: 'Extend thumb and pinky: tilt up or down to adjust brightness.',
    detail: 'Extend your thumb and pinky while curling the middle three fingers. Tilt your thumb up to brighten or down to dim.',
    tip: 'Keep the middle three fingers curled so it stays distinct from open palm.',
    clips: ['brightness'],
  },
  {
    id: 'reels',
    name: 'Reels & Scroll',
    badge: 'V-Sign · Rock-Sign',
    short: 'V-sign scrolls forward / next reel; Rock-sign scrolls back.',
    detail: 'Hold a V-sign (index + middle) for next reel, or a Rock-sign (index + pinky) for previous. On normal web pages, keep holding to scroll continuously.',
    tip: 'Briefly relax your fingers between steps when browsing Reels or Shorts.',
    clips: ['reelforward', 'reelbackward'],
  },
];

export const GESTURE_BY_ID = Object.fromEntries(GESTURES.map((g) => [g.id, g]));

// ---------- Lightweight Lazy Frame Sequence Loader ----------
let manifest = null;
let manifestPromise = null;
const sequences = new Map();
const rIdle = typeof requestIdleCallback === 'function'
  ? (cb) => requestIdleCallback(cb, { timeout: 600 })
  : (cb) => setTimeout(() => cb({ timeRemaining: () => 8 }), 16);

async function ensureManifest() {
  if (manifest) return manifest;
  if (!manifestPromise) {
    manifestPromise = fetch('/renderer/assets/frames/manifest.json')
      .then((res) => res.json())
      .catch(() => ({}))
      .then((m) => { manifest = m; return manifest; });
  }
  return manifestPromise;
}

function loadSingleFrame(seq, idx) {
  if (seq.requested[idx]) return Promise.resolve();
  seq.requested[idx] = true;
  return new Promise((resolve) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = async () => {
      try { if (img.decode) await img.decode(); } catch { }
      seq.frames[idx] = img;
      seq.loaded++;
      resolve();
    };
    img.onerror = () => resolve();
    img.src = `/renderer/assets/frames/${seq.id}/${String(idx).padStart(3, '0')}.webp`;
  });
}

function pumpSequence(seq, maxConc = 3) {
  if (seq.loading || seq.nextIdx >= seq.count) return;
  seq.loading = true;
  let active = 0;
  const pump = () => {
    if (seq.paused) { seq.loading = false; return; }
    while (active < maxConc && seq.nextIdx < seq.count) {
      const idx = seq.nextIdx++;
      if (seq.requested[idx]) continue;
      active++;
      loadSingleFrame(seq, idx).then(() => {
        active--;
        if (seq.nextIdx < seq.count && !seq.paused) {
          rIdle(pump);
        } else if (active === 0) {
          seq.loading = false;
        }
      });
    }
    if (seq.nextIdx >= seq.count && active === 0) seq.loading = false;
  };
  rIdle(pump);
}

function getSequence(clipId, loadFull = true) {
  if (sequences.has(clipId)) {
    const existing = sequences.get(clipId);
    if (loadFull && existing.nextIdx < existing.count) pumpSequence(existing, 3);
    return existing;
  }
  if (!manifest || !manifest[clipId]) return null;

  const { count, dur } = manifest[clipId];
  const frames = new Array(count).fill(null);
  const requested = new Array(count).fill(false);
  const seq = { id: clipId, count, dur, frames, requested, loaded: 0, nextIdx: 1, loading: false, paused: false };
  sequences.set(clipId, seq);

  // Immediately decode frame 0 so the first paint never waits on the full sequence
  loadSingleFrame(seq, 0);
  if (loadFull && count > 1) pumpSequence(seq, 3);
  return seq;
}

export async function preloadClip(gestureId, { full = true } = {}) {
  await ensureManifest();
  const g = GESTURE_BY_ID[gestureId];
  if (!g) return;
  for (const cid of g.clips) getSequence(cid, full);
}

let bgPreloadScheduled = false;
export function scheduleIdlePreload() {
  if (bgPreloadScheduled) return;
  bgPreloadScheduled = true;
  const ids = GESTURES.map((g) => g.id);
  let i = 0;
  const step = async () => {
    if (i >= ids.length) return;
    await ensureManifest();
    const g = GESTURE_BY_ID[ids[i++]];
    if (g) {
      for (const cid of g.clips) {
        const seq = getSequence(cid, false);
        if (seq && seq.nextIdx < seq.count && !seq.loading) pumpSequence(seq, 2);
      }
    }
    if (i < ids.length) rIdle(step);
  };
  rIdle(step);
}

function sampleClipAt(gestureId, timeMs) {
  const g = GESTURE_BY_ID[gestureId];
  if (!g || !manifest) return null;

  // Multi-clip gestures (like Reels: V-Sign -> Rock-Sign) play back-to-back seamlessly
  if (g.clips.length === 1) {
    const seq = getSequence(g.clips[0]);
    if (!seq || !seq.count) return null;
    const u = ((timeMs / 1000) % seq.dur) / seq.dur;
    const f = u * seq.count;
    const i0 = Math.floor(f) % seq.count;
    const i1 = (i0 + 1) % seq.count;
    const frac = f - Math.floor(f);
    return { gestureId, seq0: seq, i0, seq1: seq, i1, frac, framePos: u * 180 };
  }

  const seqA = getSequence(g.clips[0]);
  const seqB = getSequence(g.clips[1]);
  if (!seqA || !seqB) return null;
  const totalDur = seqA.dur + seqB.dur;
  const t = (timeMs / 1000) % totalDur;
  const active = t < seqA.dur ? seqA : seqB;
  const localT = t < seqA.dur ? t : t - seqA.dur;
  const f = (localT / active.dur) * active.count;
  const i0 = Math.min(active.count - 1, Math.floor(f));
  const i1 = Math.min(active.count - 1, i0 + 1);
  const frac = f - Math.floor(f);
  return { gestureId, seq0: active, i0, seq1: active, i1, frac, framePos: f };
}

// Measured palm centroids in 60fps cursor/000..179.jpg
const CURSOR_TRACK = [
  [0, 0.5084, 0.5732], [6, 0.5082, 0.5708], [12, 0.4996, 0.5720], [18, 0.4764, 0.5682],
  [24, 0.4588, 0.5708], [30, 0.4524, 0.5733], [36, 0.4649, 0.5687], [42, 0.4824, 0.5705],
  [48, 0.4892, 0.5692], [54, 0.4892, 0.5692], [60, 0.4924, 0.5710], [66, 0.4956, 0.5712],
  [72, 0.5036, 0.5691], [78, 0.5084, 0.5703], [84, 0.5102, 0.5656], [90, 0.5076, 0.5577],
  [96, 0.5085, 0.5481], [102, 0.5074, 0.5477], [108, 0.5080, 0.5494], [114, 0.5066, 0.5524],
  [120, 0.5066, 0.5687], [126, 0.5065, 0.5993], [132, 0.5079, 0.6346], [138, 0.5082, 0.6592],
  [144, 0.5080, 0.6702], [150, 0.5079, 0.6508], [156, 0.5087, 0.6171], [162, 0.5068, 0.5812],
  [168, 0.5073, 0.5690], [174, 0.5090, 0.5691], [179, 0.5069, 0.5695],
];

function sampleCursorPos(framePos) {
  for (let i = 0; i < CURSOR_TRACK.length - 1; i++) {
    const a = CURSOR_TRACK[i], b = CURSOR_TRACK[i + 1];
    if (framePos <= b[0] || i === CURSOR_TRACK.length - 2) {
      const t = Math.max(0, Math.min(1, (framePos - a[0]) / Math.max(1, b[0] - a[0])));
      const s = t * t * (3 - 2 * t);
      return [a[1] + (b[1] - a[1]) * s, a[2] + (b[2] - a[2]) * s];
    }
  }
  return [0.509, 0.571];
}

const IS_MAC = typeof navigator !== 'undefined' && /mac/i.test(navigator.platform || navigator.userAgent || '');

function updateMoveCursorOverlay(canvas, sample, sx, sy) {
  const wrap = canvas.parentElement;
  if (!wrap) return;
  let el = wrap.querySelector(':scope > .anim-cursor');
  if (sample.gestureId !== 'move') {
    if (el) el.style.display = 'none';
    return;
  }
  if (!el) {
    el = document.createElement('div');
    el.className = 'anim-cursor';
    const fill = IS_MAC ? '#111216' : '#ffffff';
    const stroke = IS_MAC ? '#ffffff' : '#111216';
    el.innerHTML = `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M5.2 2.6L18.4 13.8l-5.7.8 2.9 5.9-2.2 1.1-2.9-5.9-5.3 4.3V2.6z" fill="${fill}" stroke="${stroke}" stroke-width="1.55" stroke-linejoin="round"/></svg>`;
    wrap.appendChild(el);
  }
  const [hx, hy] = sampleCursorPos(sample.framePos || 0);
  const dx = hx - 0.509;
  const dy = hy - 0.570;
  // Smooth macOS cursor motion synced 1:1 with the open palm's left/up/down sweep
  const ix = 0.69 + dx * 4.5;
  const iy = 0.34 + (dy < 0 ? dy * 6.5 : dy * 2.2);
  const px = 50 + ((ix - 0.5) / sx) * 100;
  // Bottom-aligned when container is taller than 16:10 (sy > 1.0)
  const py = sy > 1.0 ? (100 + ((iy - 1.0) / sy) * 100) : (50 + ((iy - 0.5) / sy) * 100);
  el.style.display = 'block';
  el.style.left = px.toFixed(2) + '%';
  el.style.top = py.toFixed(2) + '%';
}

function nearestLoaded(seq, idx) {
  if (seq.frames[idx]) return { img: seq.frames[idx], key: `${seq.id}:${idx}` };
  // Search outward briefly if still preloading first pass
  for (let d = 1; d < seq.count; d++) {
    const lo = (idx - d + seq.count) % seq.count;
    if (seq.frames[lo]) return { img: seq.frames[lo], key: `${seq.id}:${lo}` };
  }
  return null;
}

// ---------- GPU Dual-Texture Interpolator & Matte Key Shader ----------
const VS_SRC = `
  attribute vec2 aPos;
  varying vec2 vUv;
  void main() {
    vUv = vec2(aPos.x * 0.5 + 0.5, 0.5 - aPos.y * 0.5);
    gl_Position = vec4(aPos, 0.0, 1.0);
  }
`;

const FS_SRC = `
  precision mediump float;
  varying vec2 vUv;
  uniform sampler2D uTex0;
  uniform sampler2D uTex1;
  uniform float uFrac;
  uniform vec2 uScale;
  uniform vec2 uAnchor;
  void main() {
    vec2 uv = (vUv - uAnchor) * uScale + uAnchor;
    if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) {
      gl_FragColor = vec4(0.0);
      return;
    }
    vec4 c0 = texture2D(uTex0, uv);
    vec4 c1 = texture2D(uTex1, uv);
    vec4 c = mix(c0, c1, uFrac);

    float maxC = max(c.r, max(c.g, c.b));
    float minC = min(c.r, min(c.g, c.b));
    float sat = maxC - minC;
    float luma = dot(c.rgb, vec3(0.299, 0.587, 0.114));
    float warm = max(0.0, c.r - c.b);

    // Key out cool neutral slate studio background completely (zero grey/blue halo)
    float fgScore = warm * 3.2 + sat * 1.6 + max(0.0, luma - 0.22) * 2.4;
    float mask = smoothstep(0.14, 0.30, fgScore);

    // Gently feather left/right frame edges and bottom wrist cut (uv.y = 1.0 is bottom)
    float edgeFade = smoothstep(0.0, 0.04, uv.x) * smoothstep(1.0, 0.96, uv.x)
                   * smoothstep(1.0, 0.92, uv.y);
    float alpha = clamp(mask * edgeFade, 0.0, 1.0);

    // De-spill slate background on anti-aliased skin edges for crisp cutout
    vec3 bgCol = vec3(0.15, 0.17, 0.173);
    vec3 deSpill = clamp((c.rgb - bgCol * (1.0 - alpha)) / max(alpha, 0.25), 0.0, 1.0);
    vec3 fg = mix(c.rgb, deSpill, 1.0 - alpha);
    gl_FragColor = vec4(fg * alpha, alpha);
  }
`;

const glContexts = new WeakMap();

function makeTexture(gl) {
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  return tex;
}

function initWebGL(canvas) {
  const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: true })
    || canvas.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: true });
  if (!gl) return null;

  const compile = (type, src) => {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    return s;
  };
  const prog = gl.createProgram();
  gl.attachShader(prog, compile(gl.VERTEX_SHADER, VS_SRC));
  gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, FS_SRC));
  gl.linkProgram(prog);
  gl.useProgram(prog);

  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(prog, 'aPos');
  gl.enableVertexAttribArray(loc);
  gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

  const tex0 = makeTexture(gl);
  const tex1 = makeTexture(gl);
  gl.uniform1i(gl.getUniformLocation(prog, 'uTex0'), 0);
  gl.uniform1i(gl.getUniformLocation(prog, 'uTex1'), 1);

  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

  const ctxObj = {
    gl, tex0, tex1,
    uFrac: gl.getUniformLocation(prog, 'uFrac'),
    uScale: gl.getUniformLocation(prog, 'uScale'),
    uAnchor: gl.getUniformLocation(prog, 'uAnchor'),
    key0: '', key1: '',
  };
  glContexts.set(canvas, ctxObj);
  return ctxObj;
}

function drawSequenceToCanvas(canvas, sample) {
  if (!sample) return;
  const cssW = canvas.clientWidth;
  const cssH = canvas.clientHeight;
  if (!cssW || !cssH) return;
  const f0 = nearestLoaded(sample.seq0, sample.i0);
  const f1 = nearestLoaded(sample.seq1, sample.i1) || f0;
  if (!f0) return;

  const dpr = window.devicePixelRatio || 1;
  const targetW = Math.round(cssW * dpr);
  const targetH = Math.round(cssH * dpr);
  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }

  let glCtx = glContexts.get(canvas);
  if (glCtx === undefined) glCtx = initWebGL(canvas);

  if (glCtx) {
    const { gl, tex0, tex1, uFrac, uScale, uAnchor } = glCtx;
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);

    if (glCtx.key0 !== f0.key) {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, tex0);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, f0.img);
      glCtx.key0 = f0.key;
    }
    if (glCtx.key1 !== f1.key) {
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, tex1);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, f1.img);
      glCtx.key1 = f1.key;
    }

    const cAsp = canvas.width / canvas.height;
    // Source 560x350 JPEGs are ~18% horizontally compressed relative to natural hand proportions
    const iAsp = (f0.img.naturalWidth / f0.img.naturalHeight) * 1.18;
    const sx = cAsp > iAsp ? cAsp / iAsp : 1.0;
    const sy = cAsp < iAsp ? iAsp / cAsp : 1.0;
    gl.uniform2f(uScale, sx, sy);
    gl.uniform2f(uAnchor, 0.5, sy > 1.0 ? 1.0 : 0.5);
    gl.uniform1f(uFrac, sample.frac);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    updateMoveCursorOverlay(canvas, sample, sx, sy);
  } else {
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const scale = Math.min(canvas.width / f0.img.naturalWidth, canvas.height / f0.img.naturalHeight);
    const dw = f0.img.naturalWidth * scale, dh = f0.img.naturalHeight * scale;
    ctx.drawImage(f0.img, (canvas.width - dw) / 2, (canvas.height - dh) / 2, dw, dh);
    updateMoveCursorOverlay(canvas, sample, 1.0, 1.0);
  }
}

let animStarted = false;
let animRafId = 0;
let cachedCanvases = null;

function runAnimTick(now) {
  animRafId = 0;
  if (document.hidden) return;
  if (!cachedCanvases) cachedCanvases = [...document.querySelectorAll('canvas[data-hand-gesture]')];
  let anyVisible = false;
  for (const c of cachedCanvases) {
    const gid = c.dataset.handGesture;
    if (!gid || c.offsetParent === null) continue;
    anyVisible = true;
    const sample = sampleClipAt(gid, now);
    drawSequenceToCanvas(c, sample);
  }
  if (anyVisible) animRafId = requestAnimationFrame(runAnimTick);
}

export function wakeHandAnimations() {
  cachedCanvases = null;
  if (animStarted && manifest && !animRafId && !document.hidden) {
    animRafId = requestAnimationFrame(runAnimTick);
  }
}

export async function startHandAnimationLoop() {
  if (animStarted) { wakeHandAnimations(); return; }
  animStarted = true;
  await ensureManifest();
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) wakeHandAnimations();
  });
  wakeHandAnimations();
}
