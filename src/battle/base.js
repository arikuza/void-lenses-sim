'use strict';
// Helpers of the battle page: hex drawing math and a small DOM builder.
(() => {
  const VS = (globalThis.VoidSim ??= {});

  const R3 = Math.sqrt(3);
  const FONT = 'system-ui, "Segoe UI", Roboto, "Noto Sans", sans-serif';

  // Pointy-top layout, in units of the hex radius.
  function center(key) {
    const { q, r } = VS.parse(key);
    return { x: R3 * (q + r / 2), y: 1.5 * r };
  }
  // Inverse of center(): the hex that contains a point.
  function hexAt(x, y) {
    const r = y / 1.5, q = x / R3 - r / 2;
    let rq = Math.round(q), rr = Math.round(r);
    const rs = Math.round(-q - r);
    const dq = Math.abs(rq - q), dr = Math.abs(rr - r), ds = Math.abs(rs + q + r);
    if (dq > dr && dq > ds) rq = -rr - rs;
    else if (dr > ds) rr = -rq - rs;
    return VS.key(rq, rr);
  }
  function hexPath(ctx, x, y, s) {
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = Math.PI / 6 + (i * Math.PI) / 3;
      ctx.lineTo(x + s * Math.cos(a), y + s * Math.sin(a));
    }
    ctx.closePath();
  }

  // h('button.primary', { onclick }, 'text', child). Missing props and children are skipped.
  function h(spec, props, ...children) {
    const [tag, ...classes] = spec.split('.');
    const el = document.createElement(tag);
    if (classes.length) el.className = classes.join(' ');
    for (const k in props) {
      if (props[k] == null) continue;
      if (k === 'style') el.style.cssText = props.style;
      else if (k in el) el[k] = props[k];
      else el.setAttribute(k, props[k]);
    }
    el.append(...children.flat(Infinity).filter((c) => c != null && c !== false));
    return el;
  }
  const setText = (el, text) => { text = String(text); if (el.textContent !== text) el.textContent = text; };
  const dot = (color) => h('span.dot', { style: `background:${color}` });

  VS.battleUi = { center, hexAt, hexPath, FONT, h, setText, dot };
})();
