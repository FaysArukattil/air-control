// Lightweight UI interaction helper:
// - Zero-rAF, zero-polling pointer sheen on hovered element only
// - Virtual cursor click ripple
// - #sensitivity slider filled track + floating value bubble

(() => {
  const reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  let reducedMotion = reducedMotionQuery.matches;
  reducedMotionQuery.addEventListener?.('change', (e) => { reducedMotion = e.matches; });

  let virtualActive = false;
  let lastSheenEl = null;

  function applySheen(el, x, y) {
    if (reducedMotion || !el) return;
    const rect = el.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    el.style.setProperty('--mx', (x - rect.left).toFixed(0) + 'px');
    el.style.setProperty('--my', (y - rect.top).toFixed(0) + 'px');
  }

  window.glassPointer = (x, y, virtual = true) => {
    virtualActive = !!virtual;
    if (reducedMotion || !virtualActive || x < -9000 || y < -9000) return;
    const hovered = document.querySelector('.glass-interactive.is-hovered, .glass-interactive.sim-hover');
    if (hovered) applySheen(hovered, x, y);
  };

  window.glassRipple = () => {
    if (reducedMotion) return;
    const vc = document.getElementById('v-cursor');
    const r = vc && vc.querySelector('.v-cursor-ripple');
    if (!r) return;
    r.classList.remove('active');
    void r.offsetWidth;
    r.classList.add('active');
  };

  window.glassRefresh = () => {};

  window.addEventListener('mousemove', (e) => {
    if (virtualActive || reducedMotion) return;
    const el = e.target && e.target.closest ? e.target.closest('.glass-interactive') : null;
    if (el) {
      lastSheenEl = el;
      applySheen(el, e.clientX, e.clientY);
    } else {
      lastSheenEl = null;
    }
  }, { passive: true });

  function syncSliderUI() {
    const input = document.getElementById('sensitivity');
    if (!input) return;
    const wrap = input.closest('.ctrl-slider-wrap');
    const bubble = document.getElementById('sensitivity-bubble');
    const min = parseFloat(input.min || '0');
    const max = parseFloat(input.max || '1');
    const val = parseFloat(input.value || '0');
    const pct = max > min ? ((val - min) / (max - min)) * 100 : 0;
    input.style.setProperty('--slider-pct', pct.toFixed(1) + '%');
    if (wrap) wrap.style.setProperty('--slider-pct', pct.toFixed(1) + '%');
    if (bubble) {
      bubble.textContent = Number(val).toFixed(2).replace(/\.?0+$/, '') + '×';
      const ir = input.getBoundingClientRect();
      const wr = wrap ? wrap.getBoundingClientRect() : ir;
      if (ir.width > 0) {
        const thumbHalf = 10;
        const xInInput = thumbHalf + (pct / 100) * (ir.width - thumbHalf * 2);
        bubble.style.left = (ir.left - wr.left + xInInput).toFixed(1) + 'px';
      }
    }
  }

  window.glassSyncSlider = syncSliderUI;

  const sens = document.getElementById('sensitivity');
  if (sens) {
    const wrap = sens.closest('.ctrl-slider-wrap');
    sens.addEventListener('input', syncSliderUI);
    sens.addEventListener('pointerdown', () => {
      wrap?.classList.add('dragging');
      syncSliderUI();
    });
    window.addEventListener('pointerup', () => wrap?.classList.remove('dragging'));
    window.addEventListener('resize', syncSliderUI, { passive: true });
    requestAnimationFrame(syncSliderUI);
  }
})();
