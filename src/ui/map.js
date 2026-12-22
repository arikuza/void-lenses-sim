'use strict';
// Canvas map: camera, hit testing and drawing. Reads the world, never changes it.
(() => {
  const VS = (globalThis.VoidSim ??= {});
  VS.ui ??= {};

  const TAU = Math.PI * 2;
  const R3 = Math.sqrt(3);
  const INK = [9, 14, 34];
  const FONT = 'system-ui, "Segoe UI", Roboto, "Noto Sans", sans-serif';
  const SERIF = 'Georgia, "Times New Roman", "DejaVu Serif", serif';
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const lerp = (a, b, t) => a + (b - a) * t;

  const rgbCache = new Map();
  function rgb(color) {
    let c = rgbCache.get(color);
    if (!c) {
      const m = /^#([0-9a-f]{6})$/i.exec(color);
      const n = m ? parseInt(m[1], 16) : 0x8890a8;
      c = [n >> 16, (n >> 8) & 255, n & 255];
      rgbCache.set(color, c);
    }
    return c;
  }
  const css = (c, a = 1) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;
  const mix = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];

  // One-hue ramps, dark to light, so the value reads without relying on hue.
  const RAMPS = {
    stability: ['#241a2a', '#e2ab3d'],
    development: ['#14222f', '#3fae9b'],
    void: ['#151b35', '#9a6bff'],
  };
  const ROLE_COLORS = { city: '#d9a336', suburb: '#94683a', free: '#3f7f74', wild: '#46527f' };
  const ROLE_NAMES = {
    city: 'город', suburb: 'пригород', free: 'вольная земля', wild: 'дикая земля', ruins: 'руины', void: 'Пустота',
  };
  const MAP_ROLES = { ...ROLE_NAMES, free: 'вольная', wild: 'дикая' }; // short forms fit into a hex
  Object.assign(VS.ui, { RAMPS, ROLE_COLORS, ROLE_NAMES });

  // Pointy-top layout, in units of the hex radius.
  function center(key) {
    const { q, r } = VS.parse(key);
    return { x: R3 * (q + r / 2), y: 1.5 * r };
  }
  const alive = (hex) => !!hex && hex.status !== 'ruins';
  VS.ui.center = center;
  VS.ui.alive = alive;

  function hexPath(ctx, x, y, s) {
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = Math.PI / 6 + (i * Math.PI) / 3;
      ctx.lineTo(x + s * Math.cos(a), y + s * Math.sin(a));
    }
    ctx.closePath();
  }

  class MapView {
    constructor(canvas, stage) {
      this.canvas = canvas;
      this.stage = stage;
      this.ctx = canvas.getContext('2d');
      this.cx = 0; this.cy = 0; this.s = 60;
      this.follow = true;
      this.hover = null;
      this.prev = new Map();
      this.cur = new Map();
      this.calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
      this.resize();
    }

    resize() {
      const dpr = Math.min(devicePixelRatio || 1, 2);
      this.w = innerWidth; this.h = innerHeight; this.dpr = dpr;
      const w = Math.round(this.w * dpr), h = Math.round(this.h * dpr);
      if (this.canvas.width !== w || this.canvas.height !== h) {
        this.canvas.width = w; this.canvas.height = h;
      }
      const b = this.stage.getBoundingClientRect();
      // The world is fitted into what the overlays leave free.
      let top = b.top + 46, bottom = b.bottom - 8;
      for (const el of this.stage.querySelectorAll('#legend, #hint')) {
        const r = el.getBoundingClientRect();
        if (r.height) bottom = Math.min(bottom, r.top - 6);
      }
      bottom = Math.max(top + 60, bottom);
      this.safe = { x: b.left, y: top, w: b.width, h: bottom - top, mx: b.left + b.width / 2, my: (top + bottom) / 2 };
      this.clip = b;
    }

    screen(p) {
      return { x: this.safe.mx + (p.x - this.cx) * this.s, y: this.safe.my + (p.y - this.cy) * this.s };
    }
    keyAt(px, py) {
      const x = (px - this.safe.mx) / this.s + this.cx;
      const y = (py - this.safe.my) / this.s + this.cy;
      const r = y / 1.5, q = x / R3 - r / 2;
      let rq = Math.round(q), rr = Math.round(r);
      const rs = Math.round(-q - r);
      const dq = Math.abs(rq - q), dr = Math.abs(rr - r), ds = Math.abs(rs + q + r);
      if (dq > dr && dq > ds) rq = -rr - rs;
      else if (dr > ds) rr = -rq - rs;
      return VS.key(rq, rr);
    }
    pan(dx, dy) {
      this.follow = false;
      this.cx -= dx / this.s; this.cy -= dy / this.s;
    }
    zoom(factor, px = this.safe.mx, py = this.safe.my) {
      this.follow = false;
      const s = clamp(this.s * factor, 9, 150);
      this.cx += (px - this.safe.mx) * (1 / this.s - 1 / s);
      this.cy += (py - this.safe.my) * (1 / this.s - 1 / s);
      this.s = s;
    }
    fitTarget(world, preview) {
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      for (const key in world.hexes) {
        // Living land plus the ruins right next to it.
        if (!alive(world.hexes[key]) && !VS.DIRS.some((_, d) => alive(world.hexes[VS.neighbor(key, d)]))) continue;
        const c = center(key);
        x0 = Math.min(x0, c.x); x1 = Math.max(x1, c.x); y0 = Math.min(y0, c.y); y1 = Math.max(y1, c.y);
      }
      if (preview) { // room for the two rings of a future city
        const c = center(preview);
        x0 = Math.min(x0, c.x - 2 * R3); x1 = Math.max(x1, c.x + 2 * R3); y0 = Math.min(y0, c.y - 3); y1 = Math.max(y1, c.y + 3);
      }
      if (x0 === Infinity) return { x: 0, y: 0, s: 60 };
      const s = Math.min(this.safe.w / (x1 - x0 + 2.6), this.safe.h / (y1 - y0 + 2.7));
      return { x: (x0 + x1) / 2, y: (y0 + y1) / 2, s: clamp(s, 9, 78) };
    }
    fit(world, instant) {
      this.follow = true;
      if (instant) { const t = this.fitTarget(world); this.cx = t.x; this.cy = t.y; this.s = t.s; }
    }
    // Bring a hex into view, keeping the zoom.
    reveal(key) {
      const p = this.screen(center(key)), m = this.s, z = this.safe;
      if (p.x > z.x + m && p.x < z.x + z.w - m && p.y > z.y + m && p.y < z.y + z.h - m) return;
      const c = center(key);
      this.follow = false; this.cx = c.x; this.cy = c.y; this.s = Math.max(this.s, 30);
    }

    // Bot positions of the two latest ticks, for interpolation between them.
    resetBots(world) { this.cur = this.botPositions(world); this.prev = this.cur; }
    afterTick(world) { this.prev = this.cur; this.cur = this.botPositions(world); }
    // Bots and invasions added between ticks appear at once, even on pause.
    addMissing(world) {
      for (const [id, p] of this.botPositions(world)) if (!this.cur.has(id)) this.cur.set(id, p);
    }
    botPositions(world) {
      const out = new Map();
      const put = (id, e, ox, oy) => {
        const a = center(e.at);
        const t = e.to ? clamp(e.progress || 0, 0, 1) : 0;
        const b = e.to ? center(e.to) : a;
        const spread = 1 - Math.sin(Math.PI * t); // gather at the portal, spread inside a hex
        out.set(id, { x: lerp(a.x, b.x, t) + ox * spread, y: lerp(a.y, b.y, t) + oy * spread });
      };
      for (const bot of world.bots) {
        const n = Number(String(bot.id).replace(/\D/g, '')) || 0;
        const r = Math.sqrt((n * 0.754878) % 1), a = n * 2.39996;
        put('b' + bot.id, bot, Math.cos(a) * r * 0.5, 0.54 + Math.sin(a) * r * 0.2);
      }
      for (const inv of world.invasions) {
        const edge = world.edges[inv.from];
        if (inv.phase === 'omen' && edge) {
          const a = center(edge.a), b = center(edge.b);
          out.set('i' + inv.id, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
        } else put('i' + inv.id, inv, 0, 0);
      }
      return out;
    }
    pos(id, alpha) {
      const b = this.cur.get(id);
      if (!b) return null;
      const a = this.prev.get(id) || b;
      return this.screen({ x: lerp(a.x, b.x, alpha), y: lerp(a.y, b.y, alpha) });
    }

    visible(p, m) {
      const c = this.clip;
      return p.x > c.left - m && p.x < c.right + m && p.y > c.top - m && p.y < c.bottom + m;
    }

    draw(world, ui, alpha, now) {
      const { ctx } = this;
      if (this.follow) {
        const t = this.fitTarget(world, ui.preview), k = this.calm ? 1 : 0.09;
        this.cx = lerp(this.cx, t.x, k); this.cy = lerp(this.cy, t.y, k); this.s = lerp(this.s, t.s, k);
      }
      const s = this.s;
      const pulse = this.calm ? 0.6 : 0.5 + 0.5 * Math.sin(now / 320);
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      const bg = ctx.createRadialGradient(this.safe.mx, this.safe.my, 40, this.safe.mx, this.safe.my, this.w * 0.6);
      bg.addColorStop(0, '#0e1732'); bg.addColorStop(1, '#050918');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, this.w, this.h);
      ctx.lineJoin = 'round';

      const tiles = [];
      const frontier = new Set();
      for (const key in world.hexes) {
        const hex = world.hexes[key];
        const p = this.screen(center(key));
        if (alive(hex)) {
          for (let d = 0; d < 6; d++) {
            const n = VS.neighbor(key, d);
            if (!world.hexes[n]) frontier.add(n);
          }
        }
        if (this.visible(p, s * 1.2)) tiles.push({ key, hex, p, role: VS.landRole(world, key) });
      }

      // Void cells that can be opened: barely visible, clearer under the cursor.
      ctx.setLineDash([]);
      for (const key of frontier) {
        const p = this.screen(center(key));
        if (!this.visible(p, s)) continue;
        const hot = key === this.hover;
        hexPath(ctx, p.x, p.y, s * 0.9);
        ctx.strokeStyle = hot ? 'rgba(242,193,78,.75)' : 'rgba(110,128,190,.17)';
        ctx.lineWidth = hot ? 1.5 : 1;
        ctx.stroke();
        if (hot) {
          const a = s * 0.18;
          ctx.beginPath();
          ctx.moveTo(p.x - a, p.y); ctx.lineTo(p.x + a, p.y); ctx.moveTo(p.x, p.y - a); ctx.lineTo(p.x, p.y + a);
          ctx.strokeStyle = '#f2c14e'; ctx.lineWidth = 2; ctx.stroke();
        }
      }

      for (const t of tiles) if (!alive(t.hex)) this.drawRuins(t, s);
      for (const t of tiles) if (alive(t.hex)) this.drawTile(t, s, ui.layer, pulse);
      this.drawGlow(tiles, s);
      if (ui.preview) this.drawPreview(world, ui.preview, s);
      this.drawEdges(world, s);
      for (const t of tiles) this.drawGlyphs(t, s);
      this.drawSelection(world, ui, s);
      for (const inv of world.invasions) this.drawPath(world, inv, s, alpha, now);
      this.drawBots(world, s, alpha);
      for (const t of tiles) this.drawLabels(t, s, ui.layer);
      for (const inv of world.invasions) this.drawInvasion(inv, s, alpha, pulse);
      if (s < 33) { // names do not fit into small hexes, so show them on demand
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        for (const key of new Set([ui.selected, this.hover])) {
          const hex = key && world.hexes[key];
          if (!hex) continue;
          const p = this.screen(center(key));
          this.text(`${hex.name}, ${ROLE_NAMES[VS.landRole(world, key)]}`, p.x, p.y - s - 9, 13, '#fff7e2');
        }
      }
    }

    drawRuins({ hex, p }, s) {
      const { ctx } = this;
      hexPath(ctx, p.x, p.y, s * 0.88);
      ctx.fillStyle = css(mix(rgb(VS.BIOMES[hex.biome]?.color), INK, 0.88), 0.75);
      ctx.fill();
      ctx.setLineDash([s * 0.12, s * 0.1]);
      ctx.strokeStyle = 'rgba(150,160,200,.5)';
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.setLineDash([]);
    }

    drawTile({ hex, p, role }, s, layer, pulse) {
      const { ctx } = this;
      const st = clamp(hex.stability / 100, 0, 1);
      const vi = clamp(hex.voidInfluence / 100, 0, 1);
      let fill;
      if (layer === 'roles') fill = rgb(ROLE_COLORS[role] || '#46527f');
      else if (RAMPS[layer]) {
        const v = layer === 'stability' ? st : layer === 'void' ? vi : clamp(hex.development / 100, 0, 1);
        fill = mix(rgb(RAMPS[layer][0]), rgb(RAMPS[layer][1]), v);
      } else fill = mix(INK, rgb(VS.BIOMES[hex.biome]?.color), 0.2 + 0.6 * st);
      hexPath(ctx, p.x, p.y, s * 0.94);
      ctx.fillStyle = css(fill);
      ctx.fill();
      if (layer === 'normal' && vi > 0.02) {
        const g = ctx.createRadialGradient(p.x, p.y, s * 0.25, p.x, p.y, s);
        g.addColorStop(0, 'rgba(120,70,220,0)');
        g.addColorStop(1, `rgba(128,72,235,${(0.8 * vi).toFixed(3)})`);
        ctx.fillStyle = g;
        ctx.fill();
      }
      // Stability ring: the share of the outline that is lit.
      const weak = hex.status === 'weakened';
      if (s > 16) {
        const r = s * 0.83;
        hexPath(ctx, p.x, p.y, r);
        ctx.strokeStyle = 'rgba(6,10,26,.55)';
        ctx.lineWidth = Math.max(1.5, s * 0.05);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(p.x, p.y - r);
        const sides = st * 6;
        for (let i = 0; i < sides; i++) {
          const f = Math.min(1, sides - i);
          const a = -Math.PI / 2 + (i * Math.PI) / 3, b = a + Math.PI / 3;
          ctx.lineTo(p.x + r * lerp(Math.cos(a), Math.cos(b), f), p.y + r * lerp(Math.sin(a), Math.sin(b), f));
        }
        ctx.strokeStyle = weak ? `rgba(255,122,89,${0.55 + 0.45 * pulse})` : 'rgba(250,232,184,.8)';
        ctx.stroke();
      } else if (weak) {
        hexPath(ctx, p.x, p.y, s * 0.8);
        ctx.strokeStyle = '#ff7a59'; ctx.lineWidth = 1.5; ctx.stroke();
      }
    }

    drawGlow(tiles, s) {
      const { ctx } = this;
      ctx.globalCompositeOperation = 'lighter';
      for (const { hex, p } of tiles) {
        if (!alive(hex) || !hex.beacon) continue;
        const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, s * 2.3);
        g.addColorStop(0, 'rgba(255,190,80,.30)');
        g.addColorStop(0.45, 'rgba(255,170,60,.11)');
        g.addColorStop(1, 'rgba(255,160,50,0)');
        ctx.fillStyle = g;
        ctx.fillRect(p.x - s * 2.3, p.y - s * 2.3, s * 4.6, s * 4.6);
      }
      ctx.globalCompositeOperation = 'source-over';
    }

    drawEdges(world, s) {
      const { ctx } = this;
      const k = clamp(s / 60, 0.45, 1.6);
      ctx.lineCap = 'round';
      for (const id in world.edges) {
        const e = world.edges[id];
        const a = this.screen(center(e.a)), b = this.screen(center(e.b));
        const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
        if (!this.visible({ x: mx, y: my }, s)) continue;
        const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
        const half = s * (e.active ? 0.24 : 0.43);
        const ux = (-(b.y - a.y) / len) * half, uy = ((b.x - a.x) / len) * half;
        ctx.beginPath();
        ctx.moveTo(mx - ux, my - uy); ctx.lineTo(mx + ux, my + uy);
        if (e.active) {
          ctx.strokeStyle = 'rgba(255,196,84,.28)'; ctx.lineWidth = 11 * k; ctx.stroke();
          ctx.strokeStyle = '#ffdf94'; ctx.lineWidth = 3.4 * k; ctx.stroke();
        } else {
          const pr = clamp((e.pressure || 0) / 100, 0, 1);
          ctx.strokeStyle = css(mix([104, 32, 46], [240, 66, 62], pr));
          ctx.lineWidth = (1.6 + 5.5 * pr) * k;
          ctx.stroke();
        }
      }
      ctx.lineCap = 'butt';
    }

    text(str, x, y, size, color, max, font = FONT, weight = 600) {
      const { ctx } = this;
      ctx.font = `${weight} ${size}px ${font}`;
      let out = str;
      if (max && ctx.measureText(out).width > max) {
        while (out.length > 2 && ctx.measureText(out + '…').width > max) out = out.slice(0, -1);
        out = out.trimEnd() + '…';
      }
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(6,10,26,.85)';
      ctx.strokeText(out, x, y);
      ctx.fillStyle = color;
      ctx.fillText(out, x, y);
    }

    drawGlyphs({ hex, p, role }, s) {
      if (!alive(hex) || s <= 15) return;
      this.drawBuildings(p.x, p.y + s * (hex.stage === 3 ? 0.27 : 0.2), s, hex.stage, role === 'city');
      if (hex.beacon) this.drawLantern(p.x, p.y - s * 0.65, s);
    }
    drawLabels({ hex, p, role }, s, layer) {
      const { ctx } = this;
      const living = alive(hex);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      if (living && s > 15) {
        if (!hex.beacon && hex.status === 'weakened' && s > 24) this.text('!', p.x, p.y - s * 0.6, clamp(s * 0.26, 11, 22), '#ff9c80');
      }
      if (s < 33) {
        if (layer !== 'normal' && layer !== 'roles' && living && s > 17) this.text(this.value(hex, layer), p.x, p.y - s * 0.3, 11, '#fff');
        return;
      }
      const max = s * 1.42;
      this.text(hex.name, p.x, p.y - s * 0.4, clamp(s * 0.2, 11, 17), living ? '#fff7e2' : '#a9b1cd', max, SERIF);
      const sub = living && layer !== 'normal' && layer !== 'roles' ? this.value(hex, layer) : MAP_ROLES[role];
      if (s >= 40 || sub !== MAP_ROLES[role]) {
        this.text(sub, p.x, p.y - s * 0.14, clamp(s * 0.16, 10.5, 13), living ? '#dfe3f2' : '#98a1c0', max, FONT, 500);
      }
    }
    value(hex, layer) {
      return String(Math.round(layer === 'stability' ? hex.stability : layer === 'void' ? hex.voidInfluence : hex.development));
    }

    // Stage glyphs: tent, three houses, town with a tower.
    drawBuildings(x, y, s, stage, city) {
      if (!stage) return;
      const { ctx } = this;
      const u = s * 0.1;
      ctx.fillStyle = city ? '#ffe2a0' : '#efe6cf';
      ctx.strokeStyle = 'rgba(6,10,26,.8)';
      ctx.lineWidth = Math.max(0.8, s * 0.018);
      const poly = (...pts) => {
        ctx.beginPath();
        for (let i = 0; i < pts.length; i += 2) ctx.lineTo(x + pts[i] * u, y + pts[i + 1] * u);
        ctx.closePath(); ctx.fill(); ctx.stroke();
      };
      const house = (cx, w, h) => poly(cx - w, 1, cx - w, 1 - h, cx, 0 - h, cx + w, 1 - h, cx + w, 1);
      if (stage === 1) { poly(-1.3, 1, 0, -1, 1.3, 1); return; }
      if (stage === 3) {
        house(-3.4, 0.8, 0.9); house(3.4, 0.8, 0.9);
        poly(-0.75, 1, -0.75, -1.4, -1, -1.4, 0, -2.5, 1, -1.4, 0.75, -1.4, 0.75, 1);
      } else house(0, 0.9, 1.3);
      house(-1.75, 0.8, 0.9); house(1.75, 0.8, 0.9);
    }
    drawLantern(x, y, s) {
      const { ctx } = this;
      const r = clamp(s * 0.09, 2, 9);
      const g = ctx.createRadialGradient(x, y, 0, x, y, r * 3);
      g.addColorStop(0, 'rgba(255,225,140,.95)'); g.addColorStop(1, 'rgba(255,180,60,0)');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(x, y, r * 3, 0, TAU); ctx.fill();
      ctx.fillStyle = '#fff3c9';
      ctx.beginPath(); ctx.moveTo(x, y - r * 1.4); ctx.lineTo(x + r, y); ctx.lineTo(x, y + r * 1.4); ctx.lineTo(x - r, y);
      ctx.closePath(); ctx.fill();
    }

    drawPreview(world, key, s) {
      const { ctx } = this;
      const { q, r } = VS.parse(key);
      for (let dq = -2; dq <= 2; dq++) {
        for (let dr = -2; dr <= 2; dr++) {
          const k = VS.key(q + dq, r + dr), d = VS.distance(key, k);
          if (d > 2) continue;
          // Land that another city already holds as closely keeps its role.
          if (d > 0 && ['city', 'suburb', 'free'].slice(0, d + 1).includes(VS.landRole(world, k))) continue;
          const p = this.screen(center(k));
          const c = rgb(ROLE_COLORS[d === 0 ? 'city' : d === 1 ? 'suburb' : 'free']);
          hexPath(ctx, p.x, p.y, s * 0.92);
          ctx.fillStyle = css(mix(c, [255, 255, 255], 0.15), 0.5); ctx.fill();
          ctx.strokeStyle = css(mix(c, [255, 255, 255], 0.45)); ctx.lineWidth = 2; ctx.stroke();
          if (s > 26 && d > 0) {
            ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
            this.text(d === 1 ? 'пригород' : 'вольная', p.x, p.y + s * 0.62, clamp(s * 0.16, 10, 13), '#fff', s * 1.4);
          }
        }
      }
    }

    drawSelection(world, ui, s) {
      const { ctx } = this;
      if (this.hover && this.hover !== ui.selected && world.hexes[this.hover]) {
        const p = this.screen(center(this.hover));
        hexPath(ctx, p.x, p.y, s * 0.94);
        ctx.strokeStyle = 'rgba(255,255,255,.45)'; ctx.lineWidth = 1.5; ctx.stroke();
      }
      if (!ui.selected) return;
      const p = this.screen(center(ui.selected));
      hexPath(ctx, p.x, p.y, s * 0.98);
      ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 2.5; ctx.stroke();
      if (ui.source) { // where the new portal would lead from
        const a = this.screen(center(ui.source));
        ctx.setLineDash([5, 5]);
        ctx.beginPath(); ctx.moveTo(lerp(a.x, p.x, 0.25), lerp(a.y, p.y, 0.25)); ctx.lineTo(lerp(a.x, p.x, 0.85), lerp(a.y, p.y, 0.85));
        ctx.strokeStyle = '#ffdf94'; ctx.lineWidth = 2.5; ctx.stroke();
        ctx.setLineDash([]);
      }
    }

    drawBots(world, s, alpha) {
      const { ctx } = this;
      const r = clamp(s * 0.048, 1.5, 5);
      for (const role in VS.ROLES) {
        ctx.beginPath();
        for (const bot of world.bots) {
          if (bot.role !== role) continue;
          const p = this.pos('b' + bot.id, alpha);
          if (!p || !this.visible(p, 5)) continue;
          ctx.moveTo(p.x + r, p.y);
          ctx.arc(p.x, p.y, r, 0, TAU);
        }
        ctx.fillStyle = VS.ROLES[role].color;
        ctx.strokeStyle = 'rgba(6,10,26,.9)';
        ctx.lineWidth = 1.6;
        ctx.stroke(); ctx.fill();
      }
    }

    drawPath(world, inv, s, alpha, now) {
      const p = this.pos('i' + inv.id, alpha);
      if (!p) return;
      const { ctx } = this;
      const path = inv.path || [];
      const at = path.indexOf(inv.at);
      const rest = path.slice(at + 1);
      if (inv.phase === 'omen') rest.unshift(inv.at);
      if (inv.to && rest[0] !== inv.to && inv.phase !== 'omen') rest.unshift(inv.to);
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      for (const key of rest) { const c = this.screen(center(key)); ctx.lineTo(c.x, c.y); }
      ctx.setLineDash([7, 6]);
      ctx.lineDashOffset = this.calm ? 0 : -now / 50;
      ctx.strokeStyle = 'rgba(6,10,26,.8)'; ctx.lineWidth = 5; ctx.stroke();
      ctx.strokeStyle = '#ff6d78'; ctx.lineWidth = 2.4; ctx.stroke();
      ctx.setLineDash([]);
      if (inv.target && inv.target !== inv.at) {
        const t = this.screen(center(inv.target)), r = clamp(s * 0.22, 6, 18);
        ctx.beginPath(); ctx.arc(t.x, t.y, r, 0, TAU);
        ctx.moveTo(t.x - r * 1.5, t.y); ctx.lineTo(t.x - r * 0.5, t.y); ctx.moveTo(t.x + r * 0.5, t.y); ctx.lineTo(t.x + r * 1.5, t.y);
        ctx.strokeStyle = '#ff6d78'; ctx.lineWidth = 2; ctx.stroke();
      }
    }
    drawInvasion(inv, s, alpha, pulse) {
      const p = this.pos('i' + inv.id, alpha);
      if (!p || !this.visible(p, 40)) return;
      const { ctx } = this;
      const r = clamp(s * 0.25, 10, 22);
      if (inv.phase !== 'march') {
        ctx.beginPath(); ctx.arc(p.x, p.y, r * (1.35 + 0.5 * pulse), 0, TAU);
        ctx.strokeStyle = `rgba(255,109,120,${0.9 - 0.6 * pulse})`; ctx.lineWidth = 2.5; ctx.stroke();
      }
      ctx.beginPath();
      for (let i = 0; i < 16; i++) {
        const a = (i / 16) * TAU, k = i % 2 ? r * 0.8 : r * 1.12;
        ctx.lineTo(p.x + k * Math.cos(a), p.y + k * Math.sin(a));
      }
      ctx.closePath();
      ctx.fillStyle = '#5a0f2b'; ctx.fill();
      ctx.strokeStyle = '#ff8790'; ctx.lineWidth = 2; ctx.stroke();
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.font = `700 ${clamp(r * 0.8, 10, 15)}px ${FONT}`;
      ctx.fillStyle = '#fff';
      ctx.fillText(String(Math.max(0, Math.round(inv.strength))), p.x, p.y + 0.5);
    }
  }
  VS.ui.MapView = MapView;
})();
