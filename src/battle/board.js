'use strict';
// Battle board: canvas drawing only. It shows a view prepared by ui.js and
// knows nothing about turns or input.
(() => {
  const VS = (globalThis.VoidSim ??= {});
  const { center, hexAt, hexPath, FONT } = VS.battleUi;
  const TAU = Math.PI * 2;

  // Stroke icons on a 24x24 grid, shared by the canvas and the panels.
  const ICONS = {
    step: 'M4 12h14M12 6l6 6-6 6',
    run: 'M4 6l6 6-6 6M12 6l6 6-6 6',
    rush: 'M2 8h6M1 12h8M2 16h6M12 5l8 7-8 7',
    retreat: 'M20 12H6M12 6l-6 6 6 6M21 5v14',
    melee: 'M4 20l3-3M5 14l5 5M8 16L19 5v-1h-1L7 15',
    ranged: 'M7 3c9 3 9 15 0 18M7 3v18M3 12h17M17 9l3 3-3 3',
    spear: 'M3 21L16 8M14 4l6 0 0 6-4-2z',
    skill: 'M12 2l2.7 7.3L22 12l-7.3 2.7L12 22l-2.7-7.3L2 12l7.3-2.7z',
    jacket: 'M8 3l4 3 4-3 5 4-3 5v9H6v-9L3 7z',
    guard: 'M12 3l8 3v6c0 5-4 8-8 9c-4-1-8-4-8-9V6z',
    heal: 'M12 4v16M4 12h16',
    wait: 'M5 12h.01M12 12h.01M19 12h.01',
    stun: 'M13 2L6 13h6l-1 9 8-12h-6z',
    slow: 'M12 2v20M3.5 7l17 10M20.5 7l-17 10',
    rage: 'M12 3c1 5 6 6 6 11a6 6 0 0 1-12 0c0-3 2-4 3-7 2 1 3 2 3 4',
    hound: 'M3 9l4-5 3 4h4l3-4 4 5-3 7-6 5-6-5zM9 12h.01M15 12h.01',
    spitter: 'M12 3c5 6 7 9 7 12a7 7 0 0 1-14 0c0-3 2-6 7-12zM9 15h.01M15 15h.01',
    brute: 'M5 4h14l2 9-4 8H7l-4-8zM8 11h3M13 11h3M9 17h6',
  };
  ICONS.blade = ICONS.melee; ICONS.bow = ICONS.ranged; ICONS.attack = ICONS.melee; ICONS.move = ICONS.step;
  ICONS.armor = ICONS.steadfast = ICONS.guard;
  const paths = {};
  const iconPath = (id) => (paths[id] ??= new Path2D(ICONS[id] || ICONS.wait));
  const iconOf = (unit) => (unit.loadout ? unit.loadout.weapon : unit.kind);

  const TEAM = { you: '#f2c14e', ally: '#86b7ff', void: '#ff7f7a' };

  class BattleBoard {
    constructor(canvas) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
      this.w = this.h = 0;
    }
    // `bottom` is the height taken by an overlay at the lower edge.
    resize(keys, bottom = 0) {
      const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
      if (!w || !h) return;
      const dpr = Math.min(devicePixelRatio || 1, 2);
      this.w = w; this.h = h; this.dpr = dpr;
      if (this.canvas.width !== Math.round(w * dpr) || this.canvas.height !== Math.round(h * dpr)) {
        this.canvas.width = Math.round(w * dpr); this.canvas.height = Math.round(h * dpr);
      }
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      for (const key of keys) {
        const c = center(key);
        x0 = Math.min(x0, c.x); x1 = Math.max(x1, c.x); y0 = Math.min(y0, c.y); y1 = Math.max(y1, c.y);
      }
      this.cx = (x0 + x1) / 2; this.cy = (y0 + y1) / 2;
      this.s = Math.max(8, Math.min((w - 16) / (x1 - x0 + Math.sqrt(3)), (h - bottom - 16) / (y1 - y0 + 2)));
      this.mx = w / 2; this.my = (h - bottom) / 2;
    }
    at(key) { const c = center(key); return this.point(c); }
    point(c) { return { x: this.mx + (c.x - this.cx) * this.s, y: this.my + (c.y - this.cy) * this.s }; }
    keyAt(px, py) { return hexAt((px - this.mx) / this.s + this.cx, (py - this.my) / this.s + this.cy); }

    icon(id, x, y, size, color, width = 2.2) {
      const { ctx } = this;
      ctx.save();
      ctx.translate(x - size / 2, y - size / 2);
      ctx.scale(size / 24, size / 24);
      ctx.lineCap = ctx.lineJoin = 'round';
      ctx.strokeStyle = color;
      ctx.lineWidth = id === 'wait' ? 5 : width;
      ctx.stroke(iconPath(id));
      ctx.restore();
    }
    text(str, x, y, size, color, weight = 600) {
      const { ctx } = this;
      ctx.font = `${weight} ${size}px ${FONT}`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round';
      ctx.lineWidth = 3.5; ctx.strokeStyle = 'rgba(5,8,22,.92)';
      ctx.strokeText(str, x, y);
      ctx.fillStyle = color;
      ctx.fillText(str, x, y);
    }
    fillHex(key, color, scale = 0.93) {
      const p = this.at(key);
      hexPath(this.ctx, p.x, p.y, this.s * scale);
      this.ctx.fillStyle = color; this.ctx.fill();
    }
    lineHex(key, color, width, scale = 0.9) {
      const p = this.at(key);
      hexPath(this.ctx, p.x, p.y, this.s * scale);
      this.ctx.strokeStyle = color; this.ctx.lineWidth = width; this.ctx.stroke();
    }

    /* view: { tiles, units:[{unit, x?, y?, role}], beacon, reach:Set, targets:Set, area:[key], hoverPath:[key], order:{from, to, problem}|null,
               plans:[{own, from, steps, moves, chase}], hoverRush:[key], chase:[{to}], strikes:[{keys, from, to, color, missed}], floats, hover, focus, intents, now } */
    draw(view) {
      const { ctx, s } = this;
      if (!this.w) return;
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      const bg = ctx.createRadialGradient(this.mx, this.my, 30, this.mx, this.my, this.w * 0.7);
      bg.addColorStop(0, '#101a38'); bg.addColorStop(1, '#060a1a');
      ctx.fillStyle = bg; ctx.fillRect(0, 0, this.w, this.h);
      ctx.setLineDash([]);
      const pulse = this.calm ? 0.6 : 0.5 + 0.5 * Math.sin(view.now / 300);

      for (const key in view.tiles) this.drawTile(key, view.tiles[key], pulse);
      for (const key of view.reach) { this.fillHex(key, 'rgba(122,164,255,.20)'); this.lineHex(key, 'rgba(150,186,255,.5)', 1); }
      for (const key of view.targets) { this.fillHex(key, 'rgba(255,120,104,.10)'); this.lineHex(key, 'rgba(255,140,122,.45)', 1.2); }
      if (view.beacon) this.drawBeacon(view.beacon);

      for (const plan of view.plans) if (!plan.own) this.drawPlan(plan);
      for (const plan of view.plans) if (plan.own) this.drawPlan(plan);
      if (view.hoverRush.length > 1) this.drawRush(view.hoverRush, true);
      if (view.hoverPath.length > 1) this.drawRoute(view.hoverPath, 'rgba(255,232,170,.9)', 3, [3, 6]);
      for (const key of view.area) { this.fillHex(key, 'rgba(255,112,92,.42)'); this.lineHex(key, '#ffab98', 2.5); }
      if (view.order) this.drawOrder(view.order, 'rgba(255,232,170,.95)', 2.5);
      for (const hit of view.strikes) this.drawStrike(hit);
      if (view.hover && view.tiles[view.hover]) this.lineHex(view.hover, 'rgba(255,255,255,.6)', 1.5, 0.94);

      const order = [...view.units].sort((a, b) => a.y - b.y);
      for (const u of order) this.drawUnit(u, view, pulse);
      for (const plan of view.plans) if (plan.own) this.drawPlanMarks(plan);
      for (const c of view.chase) this.drawAlert(c.to);
      this.drawFloats(view.floats, view.units, view.now);
    }

    drawTile(key, type, pulse) {
      const { ctx, s } = this;
      const p = this.at(key);
      hexPath(ctx, p.x, p.y, s * 0.95);
      ctx.fillStyle = type === 'wall' ? '#0a0f22' : '#1a2547'; ctx.fill();
      if (type === 'floor') return;
      if (type === 'wall') { // a raised block: nothing passes, nothing is seen through
        hexPath(ctx, p.x, p.y, s * 0.88); ctx.fillStyle = '#39456f'; ctx.fill();
        hexPath(ctx, p.x, p.y - s * 0.14, s * 0.74); ctx.fillStyle = '#6a78a8'; ctx.fill();
        ctx.strokeStyle = '#8f9cc8'; ctx.lineWidth = 1; ctx.stroke();
      } else if (type === 'cover') { // a low barricade: blocks steps, not shots
        ctx.strokeStyle = '#0a0f22'; ctx.fillStyle = '#a07a4a'; ctx.lineWidth = 1.2;
        for (const [dx, dy, w] of [[-0.02, 0.26, 1.02], [0.04, 0.02, 0.8]]) {
          ctx.beginPath(); ctx.rect(p.x + (dx - w / 2) * s, p.y + (dy - 0.11) * s, w * s, 0.22 * s); ctx.fill(); ctx.stroke();
        }
      } else if (type === 'portal') {
        const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, s * 0.95);
        g.addColorStop(0, '#e2c6ff'); g.addColorStop(0.35, '#8b4fe8'); g.addColorStop(1, 'rgba(60,26,120,.35)');
        hexPath(ctx, p.x, p.y, s * 0.92); ctx.fillStyle = g; ctx.fill();
        ctx.beginPath(); ctx.arc(p.x, p.y, s * (0.45 + 0.12 * pulse), 0, TAU);
        ctx.strokeStyle = 'rgba(232,212,255,.75)'; ctx.lineWidth = 1.5; ctx.stroke();
      }
    }

    drawBeacon({ key, hp, maxHp }) {
      const { ctx, s } = this;
      const p = this.at(key);
      const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, s * 2.6);
      g.addColorStop(0, 'rgba(255,196,84,.42)'); g.addColorStop(1, 'rgba(255,180,60,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(p.x, p.y, s * 2.6, 0, TAU); ctx.fill();
      ctx.beginPath();
      ctx.moveTo(p.x, p.y - s * 0.7); ctx.lineTo(p.x + s * 0.34, p.y - s * 0.12); ctx.lineTo(p.x, p.y + s * 0.42); ctx.lineTo(p.x - s * 0.34, p.y - s * 0.12);
      ctx.closePath(); ctx.fillStyle = hp > 0 ? '#ffe9a8' : '#4a4a5c'; ctx.fill();
      ctx.strokeStyle = '#b98a2c'; ctx.lineWidth = 1.5; ctx.stroke();
      this.bar(p.x, p.y + s * 0.62, s * 1.2, hp / maxHp, '#f2c14e', hp);
    }
    bar(x, y, w, part, color, value) {
      const { ctx, s } = this;
      const h = Math.max(4, s * 0.14);
      ctx.fillStyle = 'rgba(5,8,22,.9)'; ctx.fillRect(x - w / 2 - 1, y - h / 2 - 1, w + 2, h + 2);
      ctx.fillStyle = color; ctx.fillRect(x - w / 2, y - h / 2, w * Math.max(0, Math.min(1, part)), h);
      this.text(String(value), x, y + 0.5, Math.max(10, s * 0.31), '#fff', 700);
    }

    route(points, color, width, dash = []) {
      const { ctx } = this;
      ctx.beginPath();
      for (const p of points) ctx.lineTo(p.x, p.y);
      ctx.lineCap = ctx.lineJoin = 'round';
      ctx.setLineDash([]);
      if (!dash.length) { ctx.strokeStyle = 'rgba(5,8,22,.8)'; ctx.lineWidth = width + 2.5; ctx.stroke(); }
      ctx.setLineDash(dash); ctx.strokeStyle = color; ctx.lineWidth = width; ctx.stroke();
      ctx.setLineDash([]); ctx.lineCap = 'butt';
    }
    drawRoute(keys, color, width, dash) { this.route(keys.map((k) => this.at(k)), color, width, dash); }

    // An attack order: from the planned position to the enemy, up to its ring. Dashed: out of reach for now.
    drawOrder({ from, to, problem }, color, width) {
      const a = this.at(from), b = this.at(to), d = Math.hypot(b.x - a.x, b.y - a.y);
      if (d < 1) return;
      const k = 1 - (this.s * 0.6) / d;
      this.route([a, { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k }], color, width, problem ? [6, 7] : []);
    }

    // Rush hexes: a chain of chevrons, unlike the solid line of ordinary steps.
    drawRush(keys, own) {
      const { ctx, s } = this, color = own ? '#ff9f43' : 'rgba(255,176,102,.65)';
      this.drawRoute(keys, own ? 'rgba(255,159,67,.45)' : 'rgba(255,176,102,.25)', s * (own ? 0.3 : 0.14), [0.1, s * 0.4]);
      ctx.lineCap = ctx.lineJoin = 'round';
      for (let i = 1; i < keys.length; i++) {
        const a = this.at(keys[i - 1]), b = this.at(keys[i]), an = Math.atan2(b.y - a.y, b.x - a.x), r = s * (own ? 0.24 : 0.15);
        for (const k of [0.38, 0.62]) {
          const x = a.x + (b.x - a.x) * k, y = a.y + (b.y - a.y) * k;
          ctx.beginPath();
          ctx.moveTo(x + r * Math.cos(an + 2.3), y + r * Math.sin(an + 2.3)); ctx.lineTo(x + r * 0.5 * Math.cos(an), y + r * 0.5 * Math.sin(an)); ctx.lineTo(x + r * Math.cos(an - 2.3), y + r * Math.sin(an - 2.3));
          ctx.strokeStyle = color; ctx.lineWidth = own ? 3 : 1.6; ctx.stroke();
        }
      }
      ctx.lineCap = 'butt';
      if (own && keys.length > 1) this.lineHex(keys.at(-1), color, 2, 0.8);
    }
    // Leaving melee contact here brings a blow from behind.
    drawAlert(key) {
      const { ctx, s } = this, p = this.at(key), x = p.x + s * 0.5, y = p.y - s * 0.45, r = Math.max(8, s * 0.25);
      ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fillStyle = '#ffb35c'; ctx.fill(); ctx.strokeStyle = '#070c1d'; ctx.lineWidth = 1.5; ctx.stroke();
      ctx.font = `800 ${r * 1.4}px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#2a1500'; ctx.fillText('!', x, y + 0.5);
    }

    drawPlan({ own, steps, moves }) {
      const runs = []; // neighboring moves of one kind form one line
      for (const m of moves) {
        const rush = m.kind === 'rush', last = runs.at(-1);
        if (last && last.rush === rush) last.keys.push(m.to); else runs.push({ rush, keys: [m.from, m.to] });
      }
      const color = own ? TEAM.you : 'rgba(134,183,255,.75)';
      for (const st of steps) {
        if (!['attack', 'skill'].includes(st.action.type)) continue;
        if (own && !st.problem) for (const key of st.area) { this.fillHex(key, 'rgba(255,104,84,.2)'); this.lineHex(key, '#ff9a84', 1.5, 0.88); }
        if (st.to) this.drawOrder({ ...st, from: st.at }, own ? '#ff9a84' : 'rgba(134,183,255,.5)', own ? 2.5 : 1.2);
      }
      for (const { rush, keys } of runs) {
        if (rush) { this.drawRush(keys, own); continue; }
        this.drawRoute(keys, color, own ? 4 : 1.8);
        const a = this.at(keys.at(-2)), b = this.at(keys.at(-1)), an = Math.atan2(b.y - a.y, b.x - a.x), r = this.s * (own ? 0.36 : 0.22);
        const { ctx } = this;
        ctx.beginPath();
        ctx.moveTo(b.x + r * Math.cos(an), b.y + r * Math.sin(an));
        ctx.lineTo(b.x + r * Math.cos(an + 2.4), b.y + r * Math.sin(an + 2.4));
        ctx.lineTo(b.x + r * Math.cos(an - 2.4), b.y + r * Math.sin(an - 2.4));
        ctx.closePath(); ctx.fillStyle = color; ctx.fill();
      }
    }
    // Slot numbers: the slot in which each step lands and each blow strikes.
    drawPlanMarks({ steps, chase }) {
      const { ctx, s } = this;
      const badge = (x, y, text, fill, ink) => {
        const r = Math.max(8, s * 0.27);
        ctx.beginPath(); ctx.arc(x, y, r, 0, TAU);
        ctx.fillStyle = fill; ctx.fill(); ctx.strokeStyle = '#070c1d'; ctx.lineWidth = 1.5; ctx.stroke();
        ctx.font = `700 ${Math.max(10, s * 0.33)}px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillStyle = ink; ctx.fillText(text, x, y + 0.5);
      };
      const seen = {};
      const spot = (key) => { const p = this.at(key), i = (seen[key] = (seen[key] ?? -1) + 1); return { x: p.x - s * 0.62, y: p.y - s * 0.42 + i * s * 0.46 }; };
      for (const st of steps) {
        const { type } = st.action;
        if (['step', 'run', 'retreat'].includes(type) || (type === 'jacket' && st.action.to)) { const p = spot(st.at); badge(p.x, p.y, st.endSlot, TEAM.you, '#1a1405'); }
        if (['attack', 'skill'].includes(type)) { const p = spot(st.to ?? st.at); badge(p.x, p.y, st.endSlot, st.problem ? '#6d4a55' : '#d9442f', '#fff'); }
      }
      for (const c of chase) this.drawAlert(c.to);
    }

    drawStrike({ keys, from, to, color, missed, fade }) {
      const { ctx } = this;
      ctx.globalAlpha = fade;
      for (const key of keys) { this.fillHex(key, color); this.lineHex(key, '#fff', 1.5); }
      if (to) this.drawOrder({ from, to, problem: missed }, '#fff', 2.5);
      ctx.globalAlpha = 1;
    }

    drawUnit({ unit, x, y, role, dying = 0, trail, angle, act, lean = 0, arrow }, view, pulse) {
      const { ctx, s } = this;
      const color = TEAM[role];
      const r = s * 0.5;
      const [dq, dr] = VS.DIRS[unit.facing];
      const an = angle ?? Math.atan2(1.5 * dr, Math.sqrt(3) * (dq + dr / 2));
      x += lean * s * Math.cos(an); y += lean * s * Math.sin(an); // drawn back while winding up, forward on the blow
      if (trail) for (const [k, w, alpha] of trail.rush ? [[0, 0.5, 0.25], [0.45, 0.8, 0.45]] : [[0, 0.45, 0.16]]) this.route([{ x: trail.x + (x - trail.x) * k, y: trail.y + (y - trail.y) * k }, { x, y }], `rgba(${trail.rush ? '255,190,110' : '190,205,255'},${alpha})`, s * w, [0.1, 0.1]);
      ctx.globalAlpha = 1 - dying;
      if (role === 'you') {
        ctx.beginPath(); ctx.arc(x, y, r + 4 + 2 * pulse, 0, TAU);
        ctx.strokeStyle = 'rgba(242,193,78,.55)'; ctx.lineWidth = 3; ctx.stroke();
      }
      if (view.focus === unit.id) {
        ctx.beginPath(); ctx.arc(x, y, r + 7, 0, TAU); ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.stroke();
      }
      // Facing: a beak on the ring. Hits from the opposite half count as "в спину".
      ctx.beginPath();
      ctx.moveTo(x + r * 1.5 * Math.cos(an), y + r * 1.5 * Math.sin(an));
      ctx.lineTo(x + r * Math.cos(an + 0.5), y + r * Math.sin(an + 0.5));
      ctx.lineTo(x + r * Math.cos(an - 0.5), y + r * Math.sin(an - 0.5));
      ctx.closePath(); ctx.fillStyle = color; ctx.fill();
      ctx.beginPath(); ctx.arc(x, y, r, 0, TAU);
      ctx.fillStyle = role === 'void' ? '#3a1220' : role === 'you' ? '#3a2c0c' : '#14264a'; ctx.fill();
      ctx.strokeStyle = color; ctx.lineWidth = 2.5; ctx.stroke();
      if (unit.shield > 0) { ctx.beginPath(); ctx.arc(x, y, r + 3, 0, TAU); ctx.strokeStyle = '#9adcff'; ctx.lineWidth = 2.5; ctx.stroke(); }
      this.icon(iconOf(unit), x, y - s * 0.03, s * 0.62, '#fff', 2);
      if (act) this.drawAct(act, x, y, r);
      this.bar(x, y + s * 0.58, s * 1.15, unit.hp / unit.maxHp, role === 'void' ? '#d9473f' : '#3f9e63', unit.hp);
      if (arrow) this.drawArrow(arrow);
      // Status badges on the right, intent on top.
      unit.effects.slice(0, 3).forEach((e, i) => {
        const bx = x + s * 0.62, by = y - s * 0.32 + i * s * 0.42;
        ctx.beginPath(); ctx.arc(bx, by, s * 0.21, 0, TAU);
        ctx.fillStyle = e.type === 'stun' || e.type === 'slow' || e.type === 'run' ? '#6a3a9c' : '#22604f'; ctx.fill();
        this.icon(e.type, bx, by, s * 0.32, '#fff', 3);
      });
      if (view.intents && role === 'void') {
        const w = s * 0.5, iy = y - s * 0.78;
        ctx.beginPath(); ctx.arc(x, iy, w * 0.62, 0, TAU);
        ctx.fillStyle = '#fff1ee'; ctx.fill(); ctx.strokeStyle = '#7a1f2b'; ctx.lineWidth = 1.5; ctx.stroke();
        this.icon(unit.intent, x, iy, w * 0.86, '#7a1f2b', 2.8);
      }
      ctx.globalAlpha = 1;
    }

    // What the unit is busy with: a ring that fills until the action takes effect, and its icon.
    drawAct({ type, k, color }, x, y, r) {
      const { ctx, s } = this;
      const c = color ?? { attack: '#ff7f6a', guard: '#7fe0c4', heal: '#8fe0a6', stun: '#c79bff' }[type] ?? '#9aa6cf';
      const R = r + s * 0.17;
      if (type !== 'stun') {
        ctx.beginPath(); ctx.arc(x, y, R, 0, TAU); ctx.strokeStyle = 'rgba(5,8,22,.7)'; ctx.lineWidth = s * 0.13; ctx.stroke();
        ctx.beginPath(); ctx.arc(x, y, R, -TAU / 4, -TAU / 4 + TAU * Math.max(0.03, k)); ctx.strokeStyle = c; ctx.lineWidth = s * 0.1; ctx.stroke();
      }
      const bx = x - s * 0.6, by = y - s * 0.42, br = Math.max(8, s * 0.25);
      ctx.beginPath(); ctx.arc(bx, by, br, 0, TAU); ctx.fillStyle = '#0b1126'; ctx.fill(); ctx.strokeStyle = c; ctx.lineWidth = 1.5; ctx.stroke();
      this.icon(type, bx, by, br * 1.35, c, 2.8);
    }
    drawArrow({ x, y, to, k }) {
      const { ctx, s } = this, an = Math.atan2(to.y - y, to.x - x), px = x + (to.x - x) * k, py = y + (to.y - y) * k, l = s * 0.55;
      const at = (d, a) => [px - d * Math.cos(an + a), py - d * Math.sin(an + a)];
      ctx.lineCap = 'round';
      for (const [w, c] of [[5, 'rgba(5,8,22,.8)'], [2.5, '#fff3c4']]) {
        ctx.beginPath(); ctx.moveTo(...at(l, 0)); ctx.lineTo(px, py); ctx.moveTo(...at(l * 0.35, 0.5)); ctx.lineTo(px, py); ctx.lineTo(...at(l * 0.35, -0.5));
        ctx.strokeStyle = c; ctx.lineWidth = w; ctx.stroke();
      }
      ctx.lineCap = 'butt';
    }

    // Floating numbers: one column per unit, at most three newest lines. A column that would
    // cover another one moves up, or goes under the unit when there is no room above.
    drawFloats(floats, units, now) {
      const { ctx, s } = this, size = Math.max(15, s * 0.48), columns = new Map();
      for (const f of floats) if (now - f.born < f.life) columns.set(f.id, [...(columns.get(f.id) ?? []), f].slice(-3));
      this.labels = [];
      for (const [id, lines] of columns) {
        const p = units.find((u) => u.unit.id === id) ?? this.at(lines[0].key);
        const rows = lines.map((f) => {
          const text = f.text + (f.count > 1 ? ` ×${f.count}` : '');
          ctx.font = `800 ${size}px ${FONT}`;
          const w = ctx.measureText(text).width;
          ctx.font = `600 11px ${FONT}`;
          return { f, text, w: Math.max(w, f.note ? ctx.measureText(f.note).width : 0) + 6, h: size + (f.note ? 13 : 0) + 2 };
        });
        const w = Math.max(...rows.map((r) => r.w)), h = rows.reduce((sum, r) => sum + r.h, 0);
        const x = Math.min(this.w - w / 2, Math.max(w / 2, p.x));
        const clash = (top) => this.labels.find((b) => Math.abs(b.x - x) < (b.w + w) / 2 && top < b.top + b.h && b.top < top + h);
        let top = p.y - s * 0.72 - h, hit;
        while (top >= 2 && (hit = clash(top))) top = hit.top - h - 1;
        if (top < 2) { top = Math.max(2, p.y + s * 0.8); while ((hit = clash(top))) top = hit.top + hit.h + 1; }
        this.labels.push({ id, x, w, top, h });
        for (const { f, text, h: rh } of rows) {
          const t = (now - f.born) / f.life;
          ctx.globalAlpha = t > 0.75 ? (1 - t) * 4 : 1;
          this.text(text, x, top + size / 2 + 1, size, f.color, 800);
          if (f.note) this.text(f.note, x, top + size + 6, 11, '#ffe9c4');
          top += rh;
        }
      }
      ctx.globalAlpha = 1;
    }
  }
  Object.assign(VS.battleUi, { BattleBoard, ICONS, TEAM });
})();
