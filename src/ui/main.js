'use strict';
// Application state, main loop and input. The world changes only through
// VS.tick and VS.actions.
(() => {
  const VS = globalThis.VoidSim ?? {};
  const $ = (id) => document.getElementById(id);
  if (!VS.tick || !VS.actions || !VS.SCENARIOS || !VS.ui?.MapView) {
    $('app').replaceChildren(Object.assign(document.createElement('p'), {
      textContent: 'Не удалось загрузить движок симулятора. Проверьте, что папка src скопирована целиком.', style: 'padding:24px;font-size:16px',
    }));
    return;
  }

  const TPS = { 1: 2, 5: 10, 20: 40 };   // speed button -> ticks per second
  const MAX_TICKS = 40, BUDGET_MS = 12;  // per frame
  const REFRESH_MS = 200;
  const DRAG_PX = 5;

  const canvas = $('map');
  const map = new VS.ui.MapView(canvas, $('stage'));
  let world, accumulator = 0, lastFrame = 0, lastRefresh = 0, toastTimer = 0, invasionIndex = 0;

  const app = {
    get world() { return world; },
    map, paused: false, speed: 1, layer: 'normal',
    selected: null, source: null, preview: null, lenses: ['red', 'blue'],
    scenario: VS.SCENARIOS[0], generation: 0,

    select(key, reveal) {
      app.selected = key || null;
      if (key && reveal) map.reveal(key);
      app.refresh();
    },
    act(name, ...args) {
      const res = VS.actions[name](world, ...args);
      if (res.ok) map.addMissing(world); else toast(res.reason);
      app.refresh();
      return res;
    },
    // The fraction of a tick is kept, so bots freeze and continue where they are drawn.
    setPaused(v) { app.paused = v; app.refresh(); },
    setSpeed(x) { app.speed = x; app.paused = false; app.refresh(); },
    setLayer(id) { app.layer = id; tools.sync(); map.resize(); },
    step() { app.paused = true; advance(); accumulator = 1; app.refresh(); },
    nextInvasion() {
      const inv = world.invasions[invasionIndex++ % world.invasions.length];
      if (inv) app.select(inv.at, true);
    },
    restart(id = app.scenario.id) {
      app.scenario = VS.SCENARIOS.find((s) => s.id === id) || VS.SCENARIOS[0];
      const text = top.seed.value.trim();
      const seed = /^\d{1,9}$/.test(text) ? Number(text) : 1;
      top.seed.value = seed;
      if (!/^\d{1,9}$/.test(text)) {
        toast('Зерно должно быть числом до девяти цифр. Взято зерно 1.');
      }
      world = app.scenario.create(seed);
      app.initialParams = { ...world.params };
      top.scenario.value = app.scenario.id;
      app.generation++;
      app.selected = app.source = app.preview = null;
      accumulator = 0;
      map.resetBots(world);
      map.fit(world, true);
      app.refresh();
    },
    layout() { map.resize(); app.refresh(); },
    refresh() { lastRefresh = performance.now(); for (const p of panels) p.update(); },
  };

  function toast(text) {
    const el = $('toast');
    el.textContent = text;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 4000);
  }

  function advance() { VS.tick(world); map.afterTick(world); }

  function frame(now) {
    requestAnimationFrame(frame);
    // Clamped, so returning to a background tab does not replay missed time.
    const dt = Math.min(100, Math.max(0, now - lastFrame));
    lastFrame = now;
    if (!app.paused) {
      accumulator += (dt / 1000) * TPS[app.speed];
      const start = performance.now();
      let n = Math.min(MAX_TICKS, Math.floor(accumulator));
      while (n-- > 0) {
        advance();
        accumulator -= 1;
        if (performance.now() - start > BUDGET_MS) break;
      }
      accumulator = Math.min(accumulator, 1); // drop what did not fit in the budget
    }
    map.draw(world, app, Math.min(1, accumulator), now);
    if (!app.paused && now - lastRefresh > REFRESH_MS) app.refresh();
  }

  // ---------- input ----------
  let drag = null;
  canvas.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    drag = { x: e.clientX, y: e.clientY, moved: false };
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (drag) {
      if (!drag.moved && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < DRAG_PX) return;
      drag.moved = true;
      canvas.classList.add('dragging');
      map.pan(e.clientX - drag.x, e.clientY - drag.y);
      drag.x = e.clientX; drag.y = e.clientY;
      return;
    }
    const key = map.keyAt(e.clientX, e.clientY);
    map.hover = selectable(key) ? key : null;
    canvas.classList.toggle('pointing', !!map.hover);
  });
  const endDrag = () => { drag = null; canvas.classList.remove('dragging'); };
  canvas.addEventListener('pointerup', (e) => {
    if (drag && !drag.moved) {
      const key = map.keyAt(e.clientX, e.clientY);
      app.select(selectable(key) ? key : null);
    }
    endDrag();
  });
  canvas.addEventListener('pointercancel', endDrag);
  canvas.addEventListener('pointerleave', () => { map.hover = null; });
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    const px = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY;
    map.zoom(Math.exp(-Math.max(-240, Math.min(240, px)) * 0.0015), e.clientX, e.clientY);
  }, { passive: false });
  function selectable(key) {
    if (world.hexes[key]) return true;
    for (let d = 0; d < 6; d++) if (VS.ui.alive(world.hexes[VS.neighbor(key, d)])) return true;
    return false;
  }

  addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const el = document.activeElement;
    if (e.key === 'Escape') { app.select(null); return; }
    if (e.code === 'Space') {
      // Space keeps its native meaning on focused controls.
      if (el?.matches('button, select, input[type=text], input[type=checkbox]')) return;
      e.preventDefault();
      if (!e.repeat) app.setPaused(!app.paused);
      return;
    }
    if (el !== canvas && el !== document.body) return;
    const move = { ArrowLeft: [60, 0], ArrowRight: [-60, 0], ArrowUp: [0, 60], ArrowDown: [0, -60] }[e.key];
    if (move) map.pan(...move);
    else if (e.key === '+' || e.key === '=') map.zoom(1.25);
    else if (e.key === '-') map.zoom(1 / 1.25);
    else if (e.key === '0') map.fit(world);
    else return;
    e.preventDefault();
  });
  // After a mouse click the button gives focus back, so Space stays "pause".
  addEventListener('click', (e) => {
    const b = e.target.closest?.('button, input[type=checkbox]');
    if (b && e.detail > 0) b.blur();
  });
  addEventListener('resize', () => app.layout());
  new ResizeObserver(() => map.resize()).observe($('stage'));

  // ---------- start ----------
  const top = VS.ui.topBar(app, $('top'));
  const panels = [top, VS.ui.leftPanel(app, $('left')), VS.ui.rightPanel(app, $('right')), VS.ui.bottomPanel(app, $('bottom'))];
  const tools = VS.ui.stageTools(app);
  if (innerWidth <= 1060) document.body.classList.add('no-left');
  if (innerWidth <= 760) document.body.classList.add('no-bottom');
  top.seed.value = '7';
  tools.sync();

  const hint = $('hint');
  hint.append(
    VS.ui.h('p.grow', null, 'Мир растёт сам. Уберите половину ботов, нажмите на землю и вызовите вторжение или откройте портал в пустую клетку. Пробел ставит паузу.'),
    VS.ui.h('button.compact', { id: 'hint-close', type: 'button', onclick: () => { hint.hidden = true; map.resize(); } }, 'Понятно'));
  hint.hidden = false;
  map.resize();

  window.app = app;
  app.restart('growth');
  requestAnimationFrame((t) => { lastFrame = t; frame(t); });
})();
