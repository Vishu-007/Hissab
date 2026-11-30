(() => {
  'use strict';
  /*
   * Lets the user drag the floating mic button anywhere on the screen.
   * A tap still starts/stops listening; a press that moves more than a few
   * pixels becomes a drag and its click is swallowed. The position is kept
   * per device, as a fraction of the screen, so it survives reloads and
   * rotation, and is always clamped inside the visible screen.
   */
  const mic = document.getElementById('mic');
  if (!mic) return;

  const KEY = 'hisaab.micPosition';
  const DRAG_PX = 8;
  const EDGE = 8;
  let press = null;
  let swallowClick = false;

  function clampTo(x, y) {
    const r = mic.getBoundingClientRect();
    const maxX = Math.max(EDGE, window.innerWidth - r.width - EDGE);
    const maxY = Math.max(EDGE, window.innerHeight - r.height - EDGE);
    return [Math.min(Math.max(x, EDGE), maxX), Math.min(Math.max(y, EDGE), maxY)];
  }

  function place(x, y) {
    const [cx, cy] = clampTo(x, y);
    Object.assign(mic.style, { left: cx + 'px', top: cy + 'px', right: 'auto', bottom: 'auto', margin: '0' });
    return [cx, cy];
  }

  function restore() {
    let saved;
    try { saved = JSON.parse(localStorage.getItem(KEY)); } catch (_) { saved = null; }
    if (!saved || !Number.isFinite(saved.fx) || !Number.isFinite(saved.fy)) return;
    place(saved.fx * window.innerWidth, saved.fy * window.innerHeight);
  }

  function save(x, y) {
    try { localStorage.setItem(KEY, JSON.stringify({ fx: x / window.innerWidth, fy: y / window.innerHeight })); } catch (_) {}
  }

  mic.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    const r = mic.getBoundingClientRect();
    press = { id: e.pointerId, startX: e.clientX, startY: e.clientY, dx: e.clientX - r.left, dy: e.clientY - r.top, dragging: false };
    // Capture now so even a fast first move that leaves the button still reaches us.
    try { mic.setPointerCapture(e.pointerId); } catch (_) {}
  });

  mic.addEventListener('pointermove', (e) => {
    if (!press || e.pointerId !== press.id) return;
    if (!press.dragging) {
      if (Math.hypot(e.clientX - press.startX, e.clientY - press.startY) < DRAG_PX) return;
      press.dragging = true;
      mic.dataset.dragging = '';
    }
    e.preventDefault();
    place(e.clientX - press.dx, e.clientY - press.dy);
  });

  function endPress(e) {
    if (!press || e.pointerId !== press.id) return;
    if (press.dragging) {
      const r = mic.getBoundingClientRect();
      save(r.left, r.top);
      delete mic.dataset.dragging;
      swallowClick = e.type === 'pointerup';
      // If no click follows the drag, don't swallow the user's next real tap.
      setTimeout(() => { swallowClick = false; }, 300);
    }
    press = null;
  }
  mic.addEventListener('pointerup', endPress);
  mic.addEventListener('pointercancel', endPress);

  // Capture listeners on the target run before app.js's click handler.
  mic.addEventListener('click', (e) => {
    if (!swallowClick) return;
    swallowClick = false;
    e.preventDefault();
    e.stopImmediatePropagation();
  }, true);

  // Keep the button on screen when the window resizes or its label changes width.
  const keepInside = () => {
    if (!mic.style.top) return;
    const r = mic.getBoundingClientRect();
    place(r.left, r.top);
  };
  window.addEventListener('resize', () => { restore(); keepInside(); });
  if ('ResizeObserver' in window) new ResizeObserver(keepInside).observe(mic);

  restore();
})();
