'use strict';
// Battle page: setup, planning, playback, results. The battle changes only
// through VS.battle.setPlan, control and resolve.
(() => {
  const VS = (globalThis.VoidSim ??= {});
  const B = VS.battle;
  const { h, setText, dot, ICONS, TEAM, BattleBoard } = VS.battleUi;

  const SLOT_MS = 420, TAIL_MS = 700, FLOAT_MS = 1500, TIMER_S = 30, RUNS = 100;
  const INTENTS = {
    move: ['идёт', 'Собирается двигаться. Куда, неизвестно.'],
    melee: ['удар', 'Собирается бить вблизи. Кого, неизвестно: держитесь дальше.'],
    ranged: ['выстрел', 'Собирается стрелять. Кого, неизвестно: отойдите подальше или за стену.'],
    skill: ['линза', 'Готовит линзу оружия: оглушение, замедление или удар по площади.'],
    guard: ['защита', 'Собирается защищаться: обычный удар снимет меньше.'],
    heal: ['лечение', 'Собирается лечиться.'],
    wait: ['ждёт', 'Ничего не делает в этом ходу.'],
  };
  const NAMES = { step: 'Шаг', run: 'Бег', rush: 'Рывок', retreat: 'Осторожный отход', attack: 'Удар', skill: 'Линза оружия', jacket: 'Линза куртки', guard: 'Укрыться', heal: 'Лечение', wait: 'Ждать' };
  const COLOR_NAME = (c) => VS.LENSES[c].name.toLowerCase();
  const COLOR_HE = (c) => COLOR_NAME(c).replace(/ая$/, 'ый').replace(/яя$/, 'ий');
  const chaseText = (names) => `Уйдёте из ближнего боя: ${names.join(', ')} ${names.length > 1 ? 'ударят' : 'ударит'} вдогонку.`;
  const lower = (s) => s.slice(0, 1).toLowerCase() + s.slice(1);
  const maybe = (problem, slot) => `Сейчас не достать: ${lower(problem)}. Попадёт, если цель ${/стен/.test(problem) ? 'выйдет' : 'подойдёт'} к слоту ${slot}.`;
  const fmt = (x) => `×${String(x).replace('.', ',')}`;
  const SLOTS = B.RULES.slots;
  const plural = (n, one, few, many) => { const a = n % 10, b = n % 100; return a === 1 && b !== 11 ? one : a > 1 && a < 5 && (b < 12 || b > 14) ? few : many; };

  function icon(id, size = 18) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', width: size, height: size, fill: 'none', stroke: 'currentColor', 'stroke-width': id === 'wait' ? 5 : 2.2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' })) svg.setAttribute(k, v);
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p.setAttribute('d', ICONS[id] || ICONS.wait);
    svg.append(p);
    return svg;
  }
  const lensDot = (color, title) => h('span.lens.mini', { style: `background:${VS.LENSES[color].color}`, title });
  // Replaces children but keeps keyboard focus on the control with the same data-k.
  function fill(box, ...nodes) {
    const k = box.contains(document.activeElement) ? document.activeElement.dataset.k : null;
    box.replaceChildren(...nodes.flat(3).filter((n) => n != null && n !== false));
    if (k) box.querySelector(`[data-k="${k}"]:not(:disabled)`)?.focus();
  }
  const store = { // storage may be unavailable, for example from file://
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch { /* the hint will show again */ } },
  };

  VS.battleUi.createPage = (root, toast) => {
    // ---------- state ----------
    let last = 0, clock = 0; // clock stands still while the browser tab is hidden
    let phase = 'setup';           // setup | plan | play | end
    let battle = null, shownPlans = []; // plans of finished turns, by index in battle.log
    let play = null, floats = [], strikes = [];
    let mode = 'step', hover = null, focus = null, hoverAction = null, shift = false;
    let speed = 1, auto = false, timerOn = false, timeLeft = TIMER_S;
    let dwell = null, dwellTimer = 0;
    let hintStep = store.get('void-lenses-battle-hint') ? -1 : 0;
    let sim = null;                // the 100-battle run
    const setup = { scenario: B.SCENARIOS[0].id, seed: '1', loadout: { ...B.SCENARIOS[0].loadout } };
    const scenarioOf = (id) => B.SCENARIOS.find((s) => s.id === id);
    const unitOf = (id) => battle.units.find((u) => u.id === id);
    const me = () => unitOf(battle.controlled);

    // ---------- skeleton ----------
    const topEl = h('header.b-top'), left = h('aside.b-left', { 'aria-label': 'Бойцы' }), right = h('aside.b-right', { 'aria-label': 'Действия и события' });
    const canvas = h('canvas.b-board', { role: 'img', 'aria-label': 'Поле боя. Нажмите на гекс, чтобы идти, или на любого врага, чтобы ударить.' });
    const tip = h('div.b-tip', { hidden: true }), hint = h('div.b-hint', { hidden: true }), endBox = h('div.b-end', { hidden: true }), banner = h('div.b-banner', { hidden: true });
    const turnName = h('b'), clockFill = h('div.b-clockfill'), clockText = h('span.num'), together = h('div.b-together', { hidden: true }, 'Все ходят одновременно');
    const clockBar = h('div.b-clock', { hidden: true }, turnName, h('div.b-clockbar', null, clockFill, Array.from({ length: SLOTS - 1 }, (_, i) => h('i', { style: `left:${(100 * (i + 1)) / SLOTS}%` }))), clockText);
    const stage = h('main.b-stage', null, canvas, banner, clockBar, together, tip, hint, endBox);
    const bottom = h('section.b-bottom', { 'aria-label': 'План хода' });
    const setupEl = h('div.b-setup');
    root.append(topEl, left, stage, right, bottom, setupEl);
    const board = new BattleBoard(canvas);

    // ---------- planning ----------
    const plan = () => me().plan;
    const tailKey = () => B.preview(battle, battle.controlled, plan()).steps.at(-1)?.at ?? me().key;
    const occupied = () => new Set(battle.units.filter((u) => u.alive && u.id !== battle.controlled).map((u) => u.key));

    function commit(next) {
      hoverAction = null; // the hovered button is about to be replaced and will not report a leave
      const res = B.setPlan(battle, battle.controlled, next);
      if (!res.ok) toast(res.reason);
      renderBattle();
      return res.ok;
    }
    function add(action) {
      if (phase !== 'plan') return false;
      return commit([...plan(), action]);
    }
    // Later actions may depend on the removed one; keep those that still work.
    function removeAt(index) {
      if (phase !== 'plan') return;
      const kept = [];
      let dropped = 0;
      plan().forEach((a, i) => {
        if (i === index) return;
        if (B.preview(battle, battle.controlled, [...kept, a]).valid) kept.push(a); else dropped++;
      });
      if (commit(kept) && dropped) toast(`Без этого действия не получаются и следующие, убрано ещё: ${dropped}`);
    }

    // Shortest way over free hexes from the end of the plan.
    function findPath(target) {
      const start = tailKey(), busy = occupied();
      const open = (k) => battle.tiles[k] && battle.tiles[k] !== 'wall' && battle.tiles[k] !== 'cover' && k !== battle.beacon?.key;
      if (!open(target) || target === start) return null;
      const from = new Map([[start, null]]);
      for (const k of from.keys()) {
        if (k === target) break;
        for (let d = 0; d < 6; d++) {
          const n = VS.neighbor(k, d);
          // The last hex may be held by an ally who is about to leave it.
          if (from.has(n) || !open(n) || (busy.has(n) && n !== target)) continue;
          from.set(n, k);
        }
      }
      if (!from.has(target)) return null;
      const path = [];
      for (let k = target; k; k = from.get(k)) path.unshift(k);
      return path;
    }
    const moveType = () => ((shift ? mode !== 'run' : mode === 'run') ? 'run' : 'step');
    function stepsLeft(options) {
      const type = moveType(), { cost } = options.actions[type];
      return Math.floor(B.preview(battle, battle.controlled, plan()).left / cost);
    }
    function walk(target) {
      const path = findPath(target);
      if (!path) { toast(battle.tiles[target] === 'wall' ? 'Там стена' : battle.tiles[target] === 'cover' ? 'Там низкое укрытие, на него нельзя встать' : 'Туда нет пути'); return; }
      const type = moveType(), max = stepsLeft(B.options(battle, battle.controlled, plan()));
      const part = path.slice(1, 1 + max);
      if (!part.length) { toast(B.options(battle, battle.controlled, plan()).actions[type].reason || 'Не хватает слотов'); return; }
      if (commit([...plan(), ...part.map((to) => ({ type, to }))]) && part.length < path.length - 1) toast(`В этом ходу хватает слотов только на ${part.length} из ${path.length - 1} гексов пути`);
    }

    // Attacks are ordered against an enemy, wherever it stands. `problem` only warns.
    const isFoe = (u) => u?.alive && u.team === 'void';
    const foeAt = (key) => battle.units.find((u) => isFoe(u) && u.key === key);
    const kindNow = () => (mode === 'skill' || mode === 'rush' ? mode : 'attack');
    const targetsOf = (options, kind) => (kind === 'rush' ? options.rush : options[kind + 's']);
    function orderOn(foe, options) {
      const kind = kindNow(), o = targetsOf(options, kind).find((x) => x.target === foe.id);
      return o && { ...o, action: { type: kind, target: foe.id } };
    }
    function strike(foe) {
      if (phase !== 'plan' || !me().alive || !foe?.alive) return;
      const options = B.options(battle, battle.controlled, plan()), kind = kindNow(), o = orderOn(foe, options);
      if (!o) { toast(options.actions[kind].reason || 'Сейчас ударить нельзя'); return; }
      mode = 'step';
      add(o.action);
    }
    const retreats = (options) => { const busy = occupied(); return options.retreats.filter((k) => !busy.has(k)); };
    const isMove = () => mode === 'step' || mode === 'run';

    function clickHex(key) {
      if (phase !== 'plan' || !me().alive || !battle.tiles[key]) return;
      const options = B.options(battle, battle.controlled, plan());
      if (mode === 'jacket') {
        if (!options.dashes.includes(key)) { toast(options.actions.jacket.reason ?? `Прыжок не дальше ${B.RULES.dash} гексов и не на преграду`); return; }
        mode = 'step';
        add({ type: 'jacket', to: key });
        return;
      }
      if (mode === 'retreat') {
        if (!retreats(options).includes(key)) { toast(options.actions.retreat.reason ?? 'Отойти можно только на свободный соседний гекс'); return; }
        mode = 'step';
        add({ type: 'retreat', to: key });
        return;
      }
      const foe = foeAt(key);
      if (foe) { strike(foe); return; }
      if (!isMove()) { toast('Нажмите на врага: на поле или в списке слева'); return; }
      walk(key);
    }

    function pickAction(type) {
      if (phase !== 'plan') return;
      hoverAction = null;
      const unit = me();
      const sweep = type === 'skill' && B.options(battle, unit.id, plan()).skills[0]?.target === undefined; // hits all around, needs no enemy
      const dash = type === 'jacket' && unit.loadout.jacket === 'violet';
      if (type === 'step' || type === 'run' || type === 'rush' || type === 'retreat' || type === 'attack' || (type === 'skill' && !sweep) || dash) mode = mode === type && !['step', 'run'].includes(type) ? 'step' : type;
      else { mode = 'step'; add({ type }); return; }
      renderBattle();
    }

    function takeControl(id) {
      if (phase !== 'plan') { toast('Сменить бойца можно, когда ход доиграет до конца.'); return; }
      const res = B.control(battle, id);
      if (!res.ok) { toast(res.reason); return; }
      mode = 'step'; auto = false;
      renderBattle();
    }

    // ---------- turn playback ----------
    function go() {
      if (phase !== 'plan') return;
      if (hintStep >= 0) { hintStep = -1; store.set('void-lenses-battle-hint', '1'); } // whoever sends a turn has got the idea
      shownPlans[battle.log.length] = planViews();
      const result = B.resolve(battle);
      mode = 'step'; hoverAction = null;
      startPlay(result, shownPlans.at(-1), false);
    }
    function review(i) {
      if (phase !== 'plan' && phase !== 'end') return;
      startPlay(battle.log[i], shownPlans[i], true);
    }
    function startPlay(result, plans, isReview) {
      const units = new Map(result.before.map((u) => [u.id, { ...u, effects: u.effects.map((e) => ({ ...e })) }]));
      // Everything of a slot takes effect at one instant, the end of that slot.
      const queue = result.events.map((e) => ({ e, at: (e.slot - 0.02) * SLOT_MS }));
      const ended = result === battle.log.at(-1) && battle.status !== 'planning';
      const lastSlot = ended ? Math.max(1, ...result.events.map((e) => e.slot)) : SLOTS;
      play = { result, plans, review: isReview, back: phase === 'end' ? 'end' : null, units, queue, next: 0, t: 0, slots: lastSlot, end: lastSlot * SLOT_MS + TAIL_MS, tracks: tracksOf(result), beacon: result.beaconBefore, shown: [] };
      phase = 'play'; floats = []; strikes = [];
      renderBattle();
    }
    function finishPlay() {
      const done = play;
      play = null; floats = []; strikes = [];
      phase = battle.status !== 'planning' ? 'end' : 'plan';
      if (!done.review) timeLeft = TIMER_S;
      renderBattle();
      if (phase === 'plan' && auto && !me().alive && !done.review) go();
    }
    function skip() {
      if (!play) return;
      play.t = play.end;
      while (play.next < play.queue.length) apply(play.queue[play.next++].e, true);
      finishPlay();
    }

    // What every unit does in every slot, for smooth playback. Time is measured in slots:
    // slot 1 lasts from 0 to 1. `moves` are glides between hexes, `acts` everything else.
    function tracksOf(result) {
      const tracks = new Map(result.before.map((u) => [u.id, { start: u.key, moves: [], acts: [] }]));
      const used = new Set();
      const MOVES = ['step', 'run', 'retreat', 'dash', 'bounce'];
      for (const e of result.events) {
        const track = tracks.get(e.unit);
        if (!track || !MOVES.includes(e.type)) continue;
        const act = e.rush ? null : result.actions.find((a) => a.unit === e.unit && a.end === e.slot && a.to === e.to);
        if (act) used.add(act);
        track.moves.push({ from: e.from, to: e.to, t0: (act?.start ?? e.slot) - 1, t1: e.slot, paused: act?.paused, rush: e.rush, jump: e.type === 'dash', back: e.type === 'bounce' });
      }
      for (const a of result.actions) if (!used.has(a) && a.type !== 'rush') tracks.get(a.unit)?.acts.push({ ...a, t0: a.start - 1, t1: a.end });
      for (const track of tracks.values()) track.moves.sort((a, b) => a.t0 - b.t0);
      return tracks;
    }
    // Share of a move or action done at the moment T; slots lost to a stun do not count.
    function progress({ t0, t1, paused = [] }, T) {
      let done = 0;
      for (let slot = t0 + 1; slot <= t1; slot++) if (!paused.includes(slot)) done += Math.max(0, Math.min(1, T - slot + 1));
      return Math.min(1, done / Math.max(1, t1 - t0 - paused.length));
    }
    // Where the unit is at the moment T, in board pixels.
    function placeOf(id, T) {
      const track = play.tracks.get(id);
      let p = board.at(track.start), move = null;
      for (const m of track.moves) {
        if (T <= m.t0) break;
        const a = board.at(m.from), b = board.at(m.to);
        if (T >= m.t1) { p = m.back ? a : b; move = null; continue; }
        const k = progress(m, T), f = m.back ? 0.4 * Math.sin(Math.PI * k) : k;
        p = { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f - (m.jump ? board.s * 0.9 * Math.sin(Math.PI * k) : 0) };
        move = m;
      }
      return { x: p.x, y: p.y, move };
    }
    function unitView(u, T, dying) {
      const { x, y, move } = placeOf(u.id, T), out = { unit: u, x, y, role: roleOf(u), dying };
      const ranged = B.core.weaponOf(u).ranged;
      if (move) {
        const a = board.at(move.from), b = board.at(move.to);
        out.angle = Math.atan2(b.y - a.y, b.x - a.x);
        out.trail = { ...placeOf(u.id, Math.max(0, T - (move.rush ? 0.8 : 0.45))), rush: move.rush };
      }
      const act = u.alive && play.tracks.get(u.id).acts.find((a) => T >= a.t0 && T < a.t1);
      if (u.alive && u.effects.some((e) => e.type === 'stun') && !move && (!act || act.paused?.includes(Math.floor(T) + 1))) out.act = { type: 'stun', k: 0 };
      else if (act) {
        const k = progress(act, T), color = act.type === 'skill' ? u.loadout.skill : act.type === 'jacket' ? u.loadout.jacket : null;
        out.act = { type: act.type, k, color: color ? VS.LENSES[color].color : null };
        if (act.type === 'attack' || act.type === 'skill') {
          const goal = act.target === 'beacon' ? board.at(battle.beacon.key) : act.target && play.units.has(act.target) ? placeOf(act.target, T) : null;
          if (goal && Math.hypot(goal.x - x, goal.y - y) > 1) {
            out.angle = Math.atan2(goal.y - y, goal.x - x);
            const left = act.t1 - T; // the arrow lands together with all other blows of the slot
            if (act.done && ranged && left < 0.6) out.arrow = { x, y, to: goal, k: 1 - left / 0.6 };
          }
          out.lean = -0.16 * k;
        }
      }
      const hit = !ranged && strikes.find((q) => q.unit === u.id && clock - q.born < 200); // the lunge of a melee blow
      if (hit) {
        const goal = hit.to && board.at(hit.to);
        out.lean = 0.4 * (1 - (clock - hit.born) / 200);
        if (goal) out.angle = Math.atan2(goal.y - y, goal.x - x);
      }
      return out;
    }

    const dirOf = (a, b) => { const { index, dir, n } = B.geo; return a === b ? null : dir[index.get(a) * n + index.get(b)]; };
    // Where the target of an attack event is at this moment of the playback.
    const targetKey = (e) => (e.target === 'beacon' ? battle.beacon.key : play.units.get(e.target)?.key);
    // Only damage, healing and misses float over the board; everything else is in the log
    // and in the status icons. Equal misses at one unit are counted in one line.
    function float(id, key, text, note, color) {
      const twin = text === 'мимо' && floats.find((f) => f.id === id && f.text === text && f.note === note);
      const life = FLOAT_MS / Math.sqrt(speed);
      if (twin) { twin.count++; twin.born = clock; } else floats.push({ id, key, text, note, color, count: 1, born: clock, life });
    }
    const shortMods = (mods) => (mods || []).filter((m) => !m.startsWith('лишних')).map((m) => m.replace('панцирь поглотил ', 'панцирь −')).slice(0, 2).join(', ');
    function hurt(t, e) {
      t.hp = e.hp;
      const soaked = Number(e.mods?.find((m) => m.startsWith('панцирь'))?.match(/\d+/)?.[0] ?? 0);
      if (soaked && (t.shield -= soaked) <= 0) t.effects = t.effects.filter((x) => x.type !== 'armor');
    }
    function apply(e, quiet) {
      const u = play.units.get(e.unit), t = e.target === 'beacon' ? null : play.units.get(e.target);
      const show = (unit, text, note, color) => { if (!quiet && unit) float(unit.id, unit.key, text, note, color); };
      const effect = (unit, type) => { if (unit && !unit.effects.some((x) => x.type === type)) unit.effects.push({ type }); };
      play.shown.push(e);
      switch (e.type) {
        case 'step': case 'run': case 'retreat': case 'dash': case 'bounce':
          if (!(e.rush && e.type === 'bounce')) u.facing = dirOf(e.from, e.to) ?? u.facing;
          u.effects = u.effects.filter((x) => x.type !== 'guard' && x.type !== 'run');
          if (e.type === 'run') effect(u, 'run');
          if (e.type !== 'bounce') u.key = e.to;
          break;
        case 'attack': case 'skill': {
          u.effects = u.effects.filter((x) => x.type !== 'guard' && x.type !== 'run');
          const to = targetKey(e), color = e.color ? VS.LENSES[e.color].color : '#ff7f7a';
          u.facing = e.facing;
          if (!quiet) strikes.push({ unit: u.id, keys: e.area, from: u.key, to, color, missed: Boolean(e.reason), born: clock });
          break;
        }
        case 'miss': { // next to the place where the target really was
          const key = targetKey(e) ?? u.key, note = (e.reason ?? '').replace(/^цель (уже )?/, '').replace(/^дальше.*/, 'далеко'); // the log has the full reason
          if (!quiet) float(e.target ?? u.id, key, 'мимо', note, '#b9c1dc');
          break;
        }
        case 'opportunity':
          hurt(t, e);
          if (!quiet) strikes.push({ unit: u.id, keys: [], from: u.key, to: t.key, color: '#fff', born: clock });
          show(t, `вдогонку −${e.amount}`, shortMods(e.mods), t.team === 'hero' ? '#ff8d86' : '#ffd66b');
          break;
        case 'hit':
          hurt(t, e);
          show(t, e.amount ? `−${e.amount}` : e.mods?.some((m) => m.startsWith('панцирь')) ? 'поглощено' : 'лишний удар', shortMods(e.mods), t.team === 'hero' ? '#ff8d86' : '#ffd66b');
          break;
        case 'beacon': play.beacon = e.hp; if (!quiet) float('beacon', battle.beacon.key, `−${e.amount}`, 'маяк', '#ff8d86'); break;
        case 'heal': u.hp = e.hp; show(u, `+${e.amount}`, 'лечение', '#8fe0a6'); break;
        case 'guard': effect(u, 'guard'); break;
        case 'jacket': {
          const type = { red: 'rage', yellow: 'steadfast', blue: 'armor' }[e.color];
          if (type) effect(u, type);
          if (type === 'armor') u.shield = B.RULES.shield;
          break;
        }
        case 'stun': effect(t, 'stun'); break;
        case 'slow': effect(t, 'slow'); break;
        case 'death': t.hp = 0; t.died = clock; t.alive = false; break;
        default: break;
      }
    }

    // ---------- views for the board ----------
    // A plan as single moves {from, to, kind, slot}. Rush hexes are walked beside other actions,
    // so they show up between the ordinary moves; the rest comes after the last action.
    function movesOf(unit, preview) {
      const out = [], rush = [...(preview.steps.find((x) => x.action.type === 'rush')?.path ?? [])];
      let at = unit.key;
      const go = (to, kind, slot) => { out.push({ from: at, to, kind, slot }); at = to; };
      const follow = (goal) => { while (at !== goal && rush.length) go(rush.shift(), 'rush'); };
      for (const st of preview.steps) {
        const { type, to } = st.action;
        if (to) go(st.at, type, st.endSlot); else if (type !== 'rush') follow(st.at);
      }
      follow(preview.end);
      return out;
    }
    // Moves that break melee contact with an enemy standing where it is now: [{from, to, names}].
    function chaseOf(moves, done = new Set()) {
      const out = [];
      for (const m of moves) {
        if (m.kind === 'retreat') continue;
        const foes = battle.units.filter((u) => isFoe(u) && !done.has(u.id) && !B.core.weaponOf(u).ranged && VS.distance(m.from, u.key) === 1 && VS.distance(m.to, u.key) > 1);
        if (foes.length) out.push({ ...m, names: foes.map((u) => { done.add(u.id); return u.name; }) });
      }
      return out;
    }
    const chaseNames = (chase) => chase.flatMap((c) => c.names);

    let viewsSig = '', viewsCache = [];
    function planViews() { // asked for on every frame
      const heroes = battle.units.filter((u) => u.team === 'hero' && u.alive);
      const sig = JSON.stringify([battle.seed, battle.scenario, battle.turn, battle.controlled, heroes.map((u) => [u.id, u.plan])]);
      if (sig === viewsSig) return viewsCache;
      viewsSig = sig;
      return (viewsCache = heroes.map((u) => {
        const p = B.preview(battle, u.id, u.plan), moves = movesOf(u, p);
        return {
        id: u.id, moves, chase: chaseOf(moves), own: u.id === battle.controlled, from: u.key, lost: u.effects.find((e) => e.type === 'stun')?.slots ?? 0,
        steps: p.steps.map((st, i) => {
          const { type, target } = st.action;
          if (!target) return st;
          const o = type === 'rush' ? null : B.options(battle, u.id, u.plan.slice(0, i))[type + 's'].find((x) => x.target === target);
          return { ...st, to: unitOf(target).key, foe: unitOf(target).name, problem: o?.problem };
        }),
        };
      }));
    }
    const youId = () => (play ? play.result.controlled : battle.controlled); // a replay shows the hero of that turn
    const roleOf = (u) => (u.team === 'void' ? 'void' : u.id === youId() ? 'you' : 'ally');
    const EMPTY = new Set();

    function boardView() {
      const view = { tiles: battle.tiles, beacon: battle.beacon, units: [], reach: EMPTY, targets: EMPTY, area: [], hoverPath: [], hoverRush: [], order: null, chase: [], plans: [], strikes: [], floats, hover, focus, intents: false, now: clock };
      if (play) {
        if (view.beacon) view.beacon = { ...battle.beacon, hp: play.beacon };
        for (const u of play.units.values()) {
          const dying = u.alive ? 0 : u.died ? Math.min(1, (clock - u.died) / 700) : 1;
          if (dying >= 1) continue;
          view.units.push(unitView(u, play.t / SLOT_MS, dying));
        }
        strikes = strikes.filter((x) => clock - x.born < 420);
        view.strikes = strikes.map((x) => ({ ...x, fade: 0.65 * (1 - (clock - x.born) / 420) }));
        view.hover = null;
        return view;
      }
      for (const u of battle.units) if (u.alive) view.units.push({ unit: u, ...board.at(u.key), role: roleOf(u) });
      if (phase !== 'plan') return view;
      view.intents = true;
      view.plans = planViews();
      if (!me().alive) return view;
      Object.assign(view, overlay());
      return view;
    }

    // Highlights depend on the plan, mode and hover only, so they are cached between frames.
    let cached = null, cachedSig = '';
    function overlay() {
      const sig = [battle.turn, battle.controlled, JSON.stringify(plan()), mode, hover, focus, hoverAction, shift].join('|');
      if (sig === cachedSig) return cached;
      cachedSig = sig;
      const out = { reach: EMPTY, targets: EMPTY, area: [], hoverPath: [], hoverRush: [], order: null, chase: [] };
      const options = B.options(battle, battle.controlled, plan());
      const kind = hoverAction && hoverAction !== mode ? hoverAction : mode;
      if (['attack', 'skill', 'rush'].includes(kind)) out.targets = new Set(targetsOf(options, kind).filter((o) => o.target).map((o) => unitOf(o.target).key));
      else if (kind === 'jacket') out.reach = new Set(options.dashes);
      else if (kind === 'retreat') out.reach = new Set(retreats(options));
      else if (options.actions[moveType()].ok) {
        const busy = occupied(), max = stepsLeft(options), dist = new Map([[tailKey(), 0]]);
        for (const [k, d] of dist) {
          if (d >= max) continue;
          for (let i = 0; i < 6; i++) {
            const n = VS.neighbor(k, i), t = battle.tiles[n];
            if (!t || t === 'wall' || t === 'cover' || n === battle.beacon?.key || dist.has(n) || busy.has(n)) continue;
            dist.set(n, d + 1);
          }
        }
        dist.delete(tailKey());
        out.reach = new Set(dist.keys());
      }
      const foe = hover ? foeAt(hover) : battle.units.find((u) => isFoe(u) && u.id === focus); // on the board or in the list
      const known = chaseOf(movesOf(me(), B.preview(battle, battle.controlled, plan())));
      // What one more action adds to the warnings of the plan.
      const extra = (action) => { const p = B.preview(battle, battle.controlled, [...plan(), action]); const moves = movesOf(me(), p); return { p, moves, chase: chaseOf(moves).slice(known.length) }; };
      if (hover && mode === 'jacket') { if (options.dashes.includes(hover)) { out.hoverPath = [tailKey(), hover]; out.chase = extra({ type: 'jacket', to: hover }).chase; } }
      else if (hover && mode === 'retreat') { if (out.reach.has(hover)) out.hoverPath = [tailKey(), hover]; }
      else if (foe) {
        const o = orderOn(foe, options);
        if (o) {
          const { p, moves, chase } = extra(o.action);
          out.chase = chase;
          if (mode === 'rush') out.hoverRush = [p.steps.at(-1).at, ...moves.filter((m) => m.kind === 'rush').map((m) => m.to)];
          else { out.area = o.problem ? [] : o.area; out.order = { from: p.steps.at(-1).at, to: foe.key, problem: o.problem }; }
        }
      } else if (hover && isMove()) {
        const path = findPath(hover);
        if (path) {
          out.hoverPath = path.slice(0, 1 + stepsLeft(options));
          const type = moveType(), p = B.preview(battle, battle.controlled, [...plan(), ...out.hoverPath.slice(1).map((to) => ({ type, to }))]);
          if (p.valid) out.chase = chaseOf(movesOf(me(), p)).slice(known.length);
        }
      } else if (hoverAction === 'skill' && options.skills[0] && !options.skills[0].target) out.area = options.skills[0].area;
      return (cached = out);
    }

    // ---------- tooltip ----------
    function profile(u) {
      if (!u.weak && !u.resist) return 'Слабостей и сопротивлений нет';
      return h('span', null, 'Слабость ', dot(VS.LENSES[u.weak].color), ` ${COLOR_NAME(u.weak)} ${fmt(B.RULES.weak)}; сопротивление `, dot(VS.LENSES[u.resist].color), ` ${COLOR_NAME(u.resist)} ${fmt(B.RULES.resist)}`);
    }
    function forecast(target) {
      const options = B.options(battle, battle.controlled, plan());
      const o = mode === 'jacket' || mode === 'retreat' ? null : orderOn(target, options);
      if (!o) return null;
      if (mode === 'rush') {
        const after = B.options(battle, battle.controlled, [...plan(), o.action]).attacks.find((x) => x.target === target.id);
        if (!after) return h('div.muted', null, `Рывок до ${B.RULES.rushHexes} гексов. На удар после него слотов не хватит.`);
        return after.problem ? h('div.muted', null, `Одного рывка не хватит, если цель останется на месте: ${lower(after.problem)}.`)
          : h('div.good', null, 'После рывка удар достанет, если цель останется на месте.');
      }
      if (o.problem) return h('div.muted', null, maybe(o.problem, B.preview(battle, battle.controlled, [...plan(), o.action]).steps.at(-1).endSlot));
      const f = B.forecast(battle, battle.controlled, plan(), o.action).find((x) => x.target === target.id);
      if (f?.problem) return h('div.muted', null, 'К этому слоту цель уже будет повержена, если останется на месте.');
      return f && h('div.good', null, `Если останется на месте: −${f.amount}${f.mods.length ? ` (${f.mods.join(', ')})` : ''}`);
    }
    function updateTip() {
      const u = hover && phase === 'plan' && battle.units.find((x) => x.alive && x.key === hover);
      const tile = hover && phase === 'plan' && !u && isMove() && dwell === hover && { wall: 'Стена: не пройти и не прострелить. Только «Пронзание» бьёт сквозь неё.', cover: 'Низкое укрытие: встаньте рядом и укройтесь, тогда выстрелы с той стороны снимут вдвое меньше.', portal: 'Портал: отсюда выходят волны.' }[battle.tiles[hover]];
      const beacon = hover && phase === 'plan' && hover === battle.beacon?.key;
      const chase = hover && phase === 'plan' && me().alive && overlay().chase.length ? h('div.b-chase', null, chaseText(chaseNames(overlay().chase))) : null;
      tip.hidden = !(u || tile || beacon || chase);
      if (tip.hidden) return;
      if (beacon) fill(tip, h('b', null, `Маяк, ${battle.beacon.hp} из ${battle.beacon.maxHp}`), h('div', null, 'Погаснет, и бой проигран. Не лечится.'));
      else if (!u) fill(tip, tile, chase);
      else {
        const seen = me().alive && u.team === 'void' ? forecast(u) : null;
        const weapon = u.loadout ? B.WEAPONS[u.loadout.weapon] : B.KINDS[u.kind].weapon;
        fill(tip, h('b', null, `${u.name}, ${u.hp} из ${u.maxHp}`),
          u.team === 'void' && h('div', null, INTENTS[u.intent][1]),
          h('div.muted', null, u.loadout ? weapon.text : B.KINDS[u.kind].text), u.loadout && h('div.muted', null, lensText(u.loadout)),
          u.team === 'void' && h('div', null, profile(u)),
          u.effects.length > 0 && h('div', null, u.effects.map((e) => B.EFFECTS[e.type]?.name ?? e.type).join(', ')),
          seen, chase,
          u.team === 'hero' && u.id !== battle.controlled && h('div.muted', null, 'Чтобы играть за него, нажмите на портрет слева.'));
      }
      const p = board.at(hover), w = tip.offsetWidth, ht = tip.offsetHeight, gap = board.s * 1.15;
      const x = p.x + gap + w < board.w ? p.x + gap : p.x - gap - w;
      tip.style.left = `${Math.max(4, x)}px`;
      tip.style.top = `${Math.max(4, Math.min(board.h - ht - 4, p.y - ht / 2))}px`;
    }

    // ---------- top bar ----------
    const title = h('b'), turnEl = h('span.num'), waveEl = h('span.num'), foesEl = h('span.num');
    const replaySel = h('select', { 'aria-label': 'Пересмотреть ход', onchange: () => { const v = replaySel.value; replaySel.value = ''; replaySel.blur(); if (v !== '') review(Number(v)); } });
    const speedBtns = [1, 2].map((x) => h('button', { type: 'button', 'data-bspeed': x, onclick: () => { speed = x; renderTop(); } }, `×${x}`));
    const timerBox = h('input', { type: 'checkbox', id: 'b-timer', onchange: () => { timerOn = timerBox.checked; timeLeft = TIMER_S; renderBattle(); } });
    const toSetup = h('button', { type: 'button', id: 'b-tosetup', onclick: () => openSetup() }, 'Новый бой');
    const battleTools = h('div.b-tools', null, h('div.facts', null, title, turnEl, foesEl, waveEl), replaySel,
      h('label', null, timerBox, 'Таймер 30 с'), h('div.group', { role: 'group', 'aria-label': 'Скорость показа' }, speedBtns), toSetup);
    const setupTools = h('div.b-tools', null, h('span.muted.facts', null, 'Планируйте 10 слотов вперёд. Все ходят одновременно.'));
    topEl.append(h('h1', null, 'Линзы Пустоты: бой'), battleTools, setupTools,
      h('a.page-link', { href: 'index.html', target: '_blank', rel: 'noopener', title: 'Симулятор мира, откроется в новой вкладке' }, 'Мир'));

    function renderTop() {
      battleTools.hidden = phase === 'setup'; setupTools.hidden = phase !== 'setup';
      if (phase === 'setup') return;
      setText(title, scenarioOf(battle.scenario).name);
      setText(turnEl, `Ход ${play ? play.result.turn : battle.turn} из ${B.RULES.maxTurns}`);
      setText(foesEl, `Врагов ${(play ? [...play.units.values()] : battle.units).filter((u) => u.alive && u.team === 'void').length}`);
      waveEl.hidden = !battle.beacon; setText(waveEl, `Волн впереди ${(play?.result ?? battle).wavesLeft}`);
      for (const b of speedBtns) { const on = Number(b.dataset.bspeed) === speed; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); }
      if (replaySel.options.length !== battle.log.length + 1) {
        replaySel.replaceChildren(h('option', { value: '' }, 'Пересмотреть ход'), ...battle.log.map((r, i) => h('option', { value: i }, `Ход ${r.turn}`)));
      }
      replaySel.disabled = !battle.log.length || phase === 'play';
      toSetup.disabled = phase === 'play';
    }

    // ---------- left: roster ----------
    const effectsLine = (u) => u.effects.length > 0 && h('div.b-effects', null, u.effects.map((e) => h('span', { title: B.EFFECTS[e.type]?.name }, icon(e.type, 13), B.EFFECTS[e.type]?.name ?? e.type)));
    function hpBar(u, color) {
      return h('div.b-hp', null, h('div', { style: `width:${(100 * u.hp) / u.maxHp}%;background:${color}` }), h('span.num', null, `${u.hp} / ${u.maxHp}`));
    }
    const lensRow = (l) => h('span.b-lenses', null, lensDot(l.skill, `Линза оружия: ${B.SKILLS[l.skill].name}`), lensDot(l.damage, `Урон: ${COLOR_NAME(l.damage)}`), lensDot(l.jacket, `Куртка: ${B.JACKETS[l.jacket].name}`));
    const lensText = (l) => `Линзы: ${B.SKILLS[l.skill].name}, ${B.JACKETS[l.jacket].name}, урон ${COLOR_HE(l.damage)}`;
    function card(u, common) {
      const you = u.id === youId(), hero = u.team === 'hero';
      const body = [
        h('span.b-face', { style: `color:${u.alive ? TEAM[roleOf(u)] : '#7b84a6'}` }, icon(u.loadout ? u.loadout.weapon : u.kind, 22)),
        h('span.b-info', null,
          h('span.row', null, h('b.grow', null, u.name), !u.alive ? h('span.muted', null, 'погиб') : hero ? h('span' + (you ? '.b-you' : '.muted'), null, you ? 'вы' : 'бот')
            : phase === 'plan' && h('span.b-intent', { title: INTENTS[u.intent][1] }, icon(u.intent, 14), INTENTS[u.intent][0])),
          u.alive && hpBar(u, hero ? '#3f9e63' : '#b83f3a'),
          u.alive && u.loadout && h('span.row.small.muted', null, B.WEAPONS[u.loadout.weapon].name, lensRow(u.loadout)),
          u.alive && !hero && u.weak && !common && profileLines(u),
          u.alive && effectsLine(u)),
      ];
      const on = { onmouseenter: () => { focus = u.id; }, onmouseleave: () => { focus = null; }, onfocus: () => { focus = u.id; }, onblur: () => { focus = null; } };
      return hero
        ? h('button.b-card' + (you ? '.you' : '') + (u.alive ? '' : '.dead'), { type: 'button', 'data-k': 'unit-' + u.id, 'data-unit': u.id, disabled: !u.alive || phase !== 'plan', title: you ? 'Вы управляете этим бойцом' : 'Взять под управление', onclick: () => { if (!you) takeControl(u.id); }, ...on }, body)
        : h('button.b-card' + (u.alive ? '' : '.dead'), { type: 'button', 'data-k': 'unit-' + u.id, 'data-unit': u.id, disabled: !u.alive || phase !== 'plan' || !me().alive, title: 'Ударить этого врага', onclick: () => strike(unitOf(u.id)), ...on }, body);
    }
    const profileLines = (u) => h('span.small.muted.b-prof', null, h('span', null, 'слабость ', dot(VS.LENSES[u.weak].color), `${COLOR_NAME(u.weak)} ${fmt(B.RULES.weak)}`), h('br'),
      h('span', null, 'сопротивление ', dot(VS.LENSES[u.resist].color), `${COLOR_NAME(u.resist)} ${fmt(B.RULES.resist)}`));
    function renderLeft() {
      const units = play ? [...play.units.values()] : battle.units;
      const heroes = units.filter((u) => u.team === 'hero'), foes = units.filter((u) => u.team === 'void').sort((a, b) => b.alive - a.alive);
      const [first, ...rest] = foes.filter((u) => u.alive), common = Boolean(first?.weak) && rest.every((u) => u.weak === first.weak && u.resist === first.resist);
      fill(left, h('h3', null, heroes.length > 1 ? 'Ваши бойцы' : 'Ваш боец'), heroes.map((u) => card(u)),
        phase !== 'end' && heroes.some((u) => u.alive && u.id !== battle.controlled) && h('p.small.muted', null, 'Нажмите на портрет союзника, чтобы играть за него.'),
        h('h3', null, 'Враги'), common && h('p', null, profileLines(first)), foes.map((u) => card(u, common)),
        h('p.small.muted', null, 'Сопротивление цвету режет только урон. Оглушение и замедление проходят всегда.'));
    }

    // ---------- right: actions and events ----------
    function actionButton(type, options, unit, full) {
      const o = options.actions[type], l = unit.loadout;
      const text = {
        step: 'Нажмите на гекс. Дальний гекс построит весь путь.', run: `Вдвое быстрее, но +${Math.round((B.RULES.runVulnerable - 1) * 100)}% урона по вам до другого действия или конца плана.`,
        rush: `Догоняет врага, до ${B.RULES.rushHexes} гексов, пока идут следующие действия.`, retreat: 'На соседний гекс, без удара вдогонку.',
        attack: `${B.WEAPONS[l.weapon].name}: ${B.WEAPONS[l.weapon].text}.`,
        skill: B.SKILLS[l.skill].text, jacket: B.JACKETS[l.jacket].text,
        guard: `Урон ${fmt(B.RULES.guard)}, пока не двинетесь и не ударите. Рядом с укрытием выстрелы ${fmt(B.RULES.guardCover)}.`, heal: `+${B.RULES.heal} здоровья. На бой осталось ${unit.healLeft}.`, wait: 'Пропустить один слот, чтобы ударить позже.',
      }[type];
      const name = type === 'skill' ? B.SKILLS[l.skill].name : type === 'jacket' ? B.JACKETS[l.jacket].name : NAMES[type];
      const lens = type === 'skill' ? l.skill : type === 'jacket' ? l.jacket : null;
      const on = mode === type, half = ['step', 'run', 'wait', 'guard'].includes(type);
      return h('button.b-action' + (on ? '.sel' : '') + (half ? '.half' : ''), {
        type: 'button', 'data-k': 'act-' + type, 'data-act': type, disabled: !o.ok, 'aria-pressed': String(on), onclick: () => pickAction(type),
        onmouseenter: () => { hoverAction = ['attack', 'skill', 'jacket', 'rush', 'retreat'].includes(type) ? type : null; }, onmouseleave: () => { hoverAction = null; },
      },
      h('span.b-aname', null, h('span.b-aicon', lens ? { style: `color:${VS.LENSES[lens].color}` } : null, icon(type === 'attack' ? l.weapon : type, half ? 15 : 17)), h('b.grow', null, name), h('span.b-cost', null, `${o.cost} ${half ? 'сл.' : plural(o.cost, 'слот', 'слота', 'слотов')}`)),
      h('span.b-atext', null, on && !isMove() ? h('span.b-now', null, type === 'jacket' ? 'Теперь нажмите, куда прыгнуть.' : type === 'retreat' ? 'Теперь нажмите соседний гекс.' : 'Теперь нажмите на врага, на поле или в списке.') : text),
      !o.ok && !(full && o.reason.startsWith('Не хватает')) && h('span.reason', null, o.reason));
    }
    function eventLine(e) {
      const hot = ['hit', 'opportunity', 'death', 'beacon', 'heal', 'stun', 'slow'].includes(e.type);
      const victim = e.target && e.target !== 'beacon' ? unitOf(e.target) : null;
      const cls = !hot ? '.muted' : e.type === 'beacon' || victim?.team === 'hero' ? (e.type === 'heal' ? '.good' : '.bad') : '.gold';
      const name = e.type === 'miss' && unitOf(e.unit)?.name; // the attack line is folded into the miss
      const by = e.type === 'hit' && unitOf(e.unit)?.name;
      const text = name && !e.text.includes(name) ? `${name}: ${e.text[0].toLowerCase()}${e.text.slice(1)}` : by ? `${by} → ${e.text}` : e.text;
      return h('li.b-event' + cls, null, text);
    }
    // Plain attacks are told by the hit, miss or beacon line that follows them.
    const notable = (e, i, list) => !['step', 'run', 'retreat'].includes(e.type) && e.type !== 'attack' && !(e.type === 'skill' && list[i + 1]?.type === 'miss');
    const logList = h('ul.list.b-log');
    let logCount = -1;
    function renderLog() {
      const events = play ? play.shown : battle.log.at(-1)?.events ?? [];
      if (logCount === events.length && play) return;
      logCount = events.length;
      const lines = [];
      let slot = 0;
      for (const e of events.filter(notable)) { // grouped: everything of a slot happens at once
        if (e.slot !== slot) lines.push(h('li.b-slotname', null, `Слот ${(slot = e.slot)}`));
        lines.push(eventLine(e));
      }
      logList.replaceChildren(...(lines.length ? lines : [h('li.muted', null, play ? 'Пока все только двигаются.' : 'Никто никого не задел.')]));
      if (play) logList.scrollTop = logList.scrollHeight;
    }
    function renderRight() {
      logCount = -1;
      if (play) {
        fill(right, h('h3', null, `Ход ${play.result.turn}: что происходит`), h('p.small.muted', null, 'Всё внутри одного слота случилось одновременно.'), logList);
        renderLog();
        return;
      }
      const unit = me(), nodes = [];
      if (phase === 'plan' && !unit.alive) {
        const alive = battle.units.filter((u) => u.alive && u.team === 'hero');
        nodes.push(h('h3', null, `${unit.name}: боец погиб`), h('p', null, 'Бой продолжается. Возьмите союзника или смотрите, как сражаются боты.'),
          h('div.b-stack', null, alive.map((u) => h('button.primary', { type: 'button', 'data-k': 'take-' + u.id, 'data-take': u.id, onclick: () => takeControl(u.id) }, `Играть за бойца ${u.name}`)),
            h('button', { type: 'button', 'data-k': 'watch', id: 'b-watch', onclick: () => { auto = true; go(); } }, 'Досмотреть бой ботов')));
      } else if (phase === 'plan') {
        const options = B.options(battle, unit.id, plan());
        const full = B.preview(battle, unit.id, plan()).left === 0; // one note instead of the same reason on every button
        nodes.push(h('h3', null, `${unit.name}: что сделать`), full && h('p.b-full', null, 'Все слоты заняты. Нажмите «Готово» или уберите действие в плане внизу.'), h('div.b-actions', null, ['step', 'run', 'rush', 'retreat', 'attack', 'skill', 'jacket', 'heal', 'guard', 'wait'].filter((t) => t !== 'rush' || B.WEAPONS[unit.loadout.weapon].rush).map((t) => actionButton(t, options, unit, full))));
      }
      if (battle.log.length) { nodes.push(h('h3', null, `Что случилось в ходу ${battle.log.at(-1).turn}`), logList); renderLog(); }
      fill(right, nodes);
    }

    // ---------- bottom: timeline ----------
    const marker = h('div.b-marker', { hidden: true });
    const goBtn = h('button.primary', { type: 'button', id: 'b-go', onclick: () => go() }, 'Готово');
    const clearBtn = h('button', { type: 'button', id: 'b-clear', onclick: () => { mode = 'step'; commit([]); } }, 'Сбросить');
    const skipBtn = h('button.primary', { type: 'button', id: 'b-skip', onclick: () => skip() }, 'Пропустить');
    const slotEl = h('div.b-slot.num'), goNote = h('div.small.muted');
    const lines = h('div.b-lines'), controls = h('div.b-controls', null, slotEl, goBtn, skipBtn, clearBtn, goNote);
    bottom.append(lines, controls);

    function planRow(view) {
      const u = unitOf(view.id), live = phase === 'plan' && view.own;
      const cells = view.steps.map((st, i) => {
        const { type } = st.action;
        if (type === 'rush') return view.own ? null : h('span.b-rush.thin', { style: `grid-column:${st.startSlot + 1} / ${SLOTS + 2}`, title: `Рывок, цель: ${st.foe}, со слота ${st.startSlot}` });
        const id = type === 'attack' ? u.loadout.weapon : type;
        const name = type === 'skill' ? B.SKILLS[u.loadout.skill].name : type === 'jacket' ? B.JACKETS[u.loadout.jacket].name : NAMES[type];
        const style = `grid-column:${st.startSlot + 1} / ${st.endSlot + 2}`;
        const cls = `.b-block.${['attack', 'skill'].includes(type) ? 'hit' : ['step', 'run', 'retreat'].includes(type) ? 'go' : 'aid'}`;
        const left = view.chase.find((c) => c.slot === st.endSlot && c.kind === type);
        const label = st.endSlot - st.startSlot >= 2 ? h('span', null, st.foe ?? (type === 'retreat' ? 'Отход' : name)) : null;
        const full = `${name}${st.foe ? `, цель: ${st.foe}` : ''}, ${st.startSlot === st.endSlot ? 'слот ' : `слоты ${st.startSlot}–`}${st.endSlot}`;
        return live
          ? h('button' + cls, { type: 'button', style, 'data-k': 'plan-' + i, 'data-plan': i, title: `${full}. ${st.problem ? maybe(st.problem, st.endSlot) + ' ' : ''}${left ? chaseText(left.names) + ' ' : ''}Нажмите, чтобы убрать`, 'aria-label': `${full}. Убрать`, onclick: () => removeAt(i) }, icon(id, 15), label, left && h('b.b-alert', null, '!'), h('i', null, '×'))
          : h('span' + cls, { style, title: full }, icon(id, 15), label);
      });
      const stun = Math.min(view.lost, SLOTS);
      return h('div.b-line' + (view.own ? '.own' : ''), null, h('span.b-who', null, view.own ? `${u.name} (вы)` : u.name),
        Array.from({ length: SLOTS }, (_, i) => h('span.b-cell', { style: `grid-column:${i + 2}` })),
        stun > 0 && h('span.b-block.lost', { style: `grid-column:2 / ${stun + 2}` }, icon('stun', 14), 'оглушён'), cells);
    }
    // A rush takes no slot, so the own one has a thin lane of its own above the slots.
    function rushLane(view) {
      if (!B.WEAPONS[unitOf(view.id).loadout.weapon].rush) return null;
      const i = view.steps.findIndex((st) => st.action.type === 'rush'), st = view.steps[i];
      const props = st && { style: `grid-column:${st.startSlot + 1} / ${SLOTS + 2}`, title: `Рывок, цель: ${st.foe}. Начнётся в слоте ${st.startSlot}, до ${B.RULES.rushHexes} гексов.` };
      const body = st && [icon('rush', 13), h('span', null, `${phase === 'plan' ? 'Рывок: ' : ''}${st.foe}`)];
      return h('div.b-line.b-lane', null, h('span.b-who.muted', null, 'Рывок'),
        !st ? h('span.b-track', { style: `grid-column:2 / ${SLOTS + 2}` })
          : phase === 'plan' ? h('button.b-rush', { type: 'button', ...props, title: props.title + ' Нажмите, чтобы убрать', 'aria-label': `Рывок, цель: ${st.foe}. Убрать`, 'data-k': 'plan-' + i, 'data-plan': i, onclick: () => removeAt(i) }, body, h('i', null, '×'))
            : h('span.b-rush', props, body));
    }
    function renderBottom() {
      const views = play ? play.plans : phase === 'plan' ? planViews() : [];
      const own = views.find((v) => v.own);
      fill(lines, h('div.b-line.b-nums', null, h('span.b-who.muted', null, 'Слоты'), Array.from({ length: SLOTS }, (_, i) => h('span', { style: `grid-column:${i + 2}` }, i + 1))),
        own && rushLane(own), [...views].sort((a, b) => b.own - a.own).map(planRow),
        phase === 'plan' && own && !own.steps.length && h('p.small.muted.b-empty', null, 'План пуст: нажмите на гекс, на врага или на действие справа. Пустой план тоже можно отправить, боец просто подождёт.'),
        phase === 'end' && h('p.muted.b-empty', null, 'Бой окончен. Любой ход можно пересмотреть через список вверху.'), marker);
      marker.hidden = !play;
      goBtn.hidden = clearBtn.hidden = goNote.hidden = phase !== 'plan';
      skipBtn.hidden = !play; slotEl.hidden = !play && !(timerOn && phase === 'plan');
      if (phase === 'plan') {
        const alive = me().alive, p = alive && B.preview(battle, battle.controlled, plan());
        clearBtn.disabled = !alive || !plan().length;
        setText(goNote, alive ? `Enter. Свободно слотов: ${p.left}` : 'Дальше без вас');
      }
      tick();
    }
    // Cheap per-frame texts.
    function tick() {
      if (play) {
        const slot = Math.min(play.slots, Math.floor(play.t / SLOT_MS) + 1);
        setText(slotEl, `Слот ${slot} из ${SLOTS}`);
        setText(clockText, `Слот ${slot}`);
        clockFill.style.width = `${(100 * Math.min(play.slots, play.t / SLOT_MS)) / SLOTS}%`;
        together.hidden = play.review || play.t > 3 * SLOT_MS;
        marker.style.gridColumn = '';
        marker.style.left = `calc(var(--who) + (100% - var(--who)) * ${(slot - 1) / SLOTS})`;
      } else if (timerOn && phase === 'plan') setText(slotEl, `Осталось ${Math.ceil(timeLeft)} с`);
    }

    // ---------- hint ----------
    const HINTS = [
      'Нажмите на гекс, чтобы идти, или на любого врага, чтобы ударить. Далеко или за стеной тоже можно: попадание решается в момент удара.',
      'План на 10 слотов виден внизу, нажатие убирает действие. «Рывок» сближает с врагом, пока вы замахиваетесь. Кто просто отходит из ближнего боя, получает удар вдогонку, а «Осторожный отход» от него спасает.',
      'Все планируют сразу, чужих приказов никто не видит. Нажмите «Готово»: все походят одновременно. Справа появится разбор хода, а погибшего бойца можно сменить на союзника.',
    ];
    function renderHint() {
      hint.hidden = hintStep < 0 || phase !== 'plan';
      const close = () => { hintStep = -1; store.set('void-lenses-battle-hint', '1'); renderHint(); };
      if (!hint.hidden) {
        fill(hint, h('b.num', null, `${hintStep + 1} из 3`), h('p.grow', null, HINTS[hintStep]),
          hintStep < 2 && h('button.compact', { type: 'button', 'data-k': 'hint-skip', id: 'b-hint-skip', onclick: close }, 'Скрыть'),
          h('button.compact.primary', { type: 'button', 'data-k': 'hint-next', id: 'b-hint-next', onclick: () => { if (hintStep === 2) close(); else { hintStep++; renderHint(); } } }, hintStep < 2 ? 'Дальше' : 'Понятно'));
      }
      layout();
    }

    // ---------- end screen ----------
    function renderEnd() {
      endBox.hidden = phase !== 'end';
      if (endBox.hidden) return;
      const s = B.summary(battle);
      const rows = new Map();
      for (const d of s.damage) { // creatures of one kind share a row
        const u = unitOf(d.unit), id = u.team === 'hero' ? u.id : u.loadout ? u.name : B.KINDS[u.kind].name;
        const r = rows.get(id) ?? { name: u.team === 'hero' ? u.name + (u.id === battle.controlled ? ' (вы)' : '') : id, n: 0, dealt: 0, taken: 0, wasted: 0, overkill: 0, team: u.team };
        r.n++; r.dealt += d.dealt; r.taken += d.taken; r.wasted += d.wasted; r.overkill += d.overkill; rows.set(id, r);
      }
      fill(endBox, h('div.b-endcard', { role: 'dialog', 'aria-label': 'Итог боя' }, h('h2' + (battle.status === 'won' ? '.good' : battle.status === 'lost' ? '.bad' : ''), null, s.headline),
        h('ul', null, s.reasons.map((r) => h('li', null, r))),
        h('table.b-table', null, h('thead', null, h('tr', null, ['Боец', 'Нанёс', 'Получил', 'Мимо', 'Лишний'].map((x) => h('th', null, x)))),
          h('tbody', null, [...rows.values()].map((r) => h('tr', null, h('td', { style: `color:${r.team === 'hero' ? TEAM.ally : TEAM.void}` }, r.n > 1 ? `${r.name} ×${r.n}` : r.name), [r.dealt, r.taken, r.wasted, r.overkill].map((x) => h('td.num', null, x)))))),
        h('div.row.wrap', null, h('button.primary', { type: 'button', 'data-k': 'again', id: 'b-again', onclick: () => begin(battleSpec) }, 'Ещё раз'), h('button', { type: 'button', 'data-k': 'relens', id: 'b-relens', onclick: () => openSetup() }, 'Сменить линзы'),
          h('button', { type: 'button', 'data-k': 'last', id: 'b-last', onclick: () => review(battle.log.length - 1) }, 'Повторить последний ход'))));
    }

    // ---------- setup ----------
    function normalizeSeed() {
      const text = setup.seed.trim(), good = /^\d{1,9}$/.test(text);
      setup.seed = String(good ? Number(text) : 1);
      if (!good) toast('Зерно должно быть числом до девяти цифр. Взято зерно 1.');
      return Number(setup.seed);
    }
    const peekSeed = () => (/^\d{1,9}$/.test(setup.seed.trim()) ? Number(setup.seed) : 1);
    const same = (a, b) => ['weapon', 'skill', 'damage', 'jacket'].every((k) => a[k] === b[k]);
    function openSetup() { phase = 'setup'; play = null; renderAll(); }
    const start = () => begin({ scenario: setup.scenario, seed: normalizeSeed(), loadout: { ...setup.loadout } });
    let battleSpec = null; // what the current battle was made from; the setup may change meanwhile
    function begin(spec) {
      cancelSim();
      battleSpec = spec;
      battle = B.create({ ...spec, loadout: { ...spec.loadout } });
      shownPlans = []; mode = 'step'; hover = focus = hoverAction = null; auto = false; timeLeft = TIMER_S; cachedSig = '';
      replaySel.replaceChildren(); phase = 'plan';
      renderAll();
    }
    function option(group, id, on, onclick, ...body) {
      return h('button.b-opt' + (on ? '.sel' : ''), { type: 'button', role: 'radio', 'aria-checked': String(on), 'data-k': `${group}-${id}`, [`data-${group}`]: id, onclick }, body);
    }
    const setLens = (slot, id) => { setup.loadout = { ...setup.loadout, [slot]: id }; renderSetup(); };
    function foesPreview() {
      const b = B.create({ scenario: setup.scenario, seed: peekSeed(), loadout: setup.loadout });
      const foes = b.units.filter((u) => u.team === 'void'), kinds = new Map();
      for (const u of foes) { const id = u.loadout ? u.id : u.kind; const k = kinds.get(id) ?? { u, n: 0 }; k.n++; kinds.set(id, k); }
      const { weak, resist } = foes[0], mine = setup.loadout.damage;
      const verdict = !weak ? null : mine === weak ? ['good', `Ваш ${COLOR_HE(mine)} урон бьёт в слабость: ${fmt(B.RULES.weak)}.`]
        : mine === resist ? ['bad', `Ваш ${COLOR_HE(mine)} урон режется сопротивлением: ${fmt(B.RULES.resist)}.`] : ['muted', 'Ваш цвет урона обычный: ×1.'];
      return [
        [...kinds.values()].map(({ u, n }) => h('div.b-foe', null, h('span', { style: `color:${TEAM.void}` }, icon(u.loadout ? u.loadout.weapon : u.kind, 22)),
          h('span', null, h('b', null, `${u.loadout ? u.name : B.KINDS[u.kind].name}${n > 1 ? ` ×${n}` : ''}, ${u.maxHp} здоровья`), h('span.small.muted', null, u.loadout ? `${B.WEAPONS[u.loadout.weapon].name}. ${lensText(u.loadout)}` : B.KINDS[u.kind].text)))),
        weak ? h('p', null, profile(foes[0]), '.') : h('p.muted', null, 'У героев нет слабостей к цвету: цвет урона здесь не важен.'),
        verdict && h('p.' + verdict[0], null, verdict[1]),
        b.beacon && h('p.small.muted', null, `Это первая волна, ещё ${b.wavesLeft} впереди. У каждой волны своя слабость.`),
        h('p.small.muted', null, 'Сопротивление режет только урон. Оглушение и замедление проходят всегда.'),
      ];
    }
    function renderSetup() {
      const l = setup.loadout, sc = scenarioOf(setup.scenario);
      const seed = h('input', { type: 'text', inputMode: 'numeric', maxLength: 10, id: 'b-seed', 'data-k': 'seed', value: setup.seed, 'aria-label': 'Зерно', oninput: () => { setup.seed = seed.value; fill(foesBox, foesPreview()); },
        // Fires between press and release of the next click, so no button may be replaced here.
        onchange: () => { normalizeSeed(); seed.value = setup.seed; } });
      const foesBox = h('div', null, foesPreview().flat().filter(Boolean));
      const lensCards = (slot, table) => h('div.b-grid2', { role: 'radiogroup' }, Object.keys(VS.LENSES).map((c) => option(slot, c, l[slot] === c, () => setLens(slot, c),
        h('span.row', null, lensDot(c), h('b', null, table[c].name)), h('span.small', null, table[c].text))));
      fill(setupEl,
        h('section', null, h('h3', null, 'Ситуация'), h('div.b-stack', { role: 'radiogroup' }, B.SCENARIOS.map((s) => option('scenario', s.id, s.id === sc.id, () => { setup.scenario = s.id; setup.loadout = { ...s.loadout }; renderSetup(); }, h('b', null, s.name), h('span.small', null, s.description)))),
          h('h3', null, 'На что смотреть'), h('p', null, sc.watch),
          h('label.row', null, 'Зерно', seed), h('p.small.muted', null, 'Одинаковое зерно даёт ту же карту и тех же врагов.')),
        h('section', null, h('h3', null, 'Готовые сборки'), h('div.b-chips', { role: 'radiogroup' }, B.PRESETS.map((p) => h('button.compact' + (same(p, l) ? '.on' : ''), { type: 'button', role: 'radio', 'aria-checked': String(same(p, l)), 'data-k': 'preset-' + p.id, 'data-preset': p.id, onclick: () => { setup.loadout = { weapon: p.weapon, skill: p.skill, damage: p.damage, jacket: p.jacket }; renderSetup(); } }, p.name))),
          h('h3', null, 'Оружие'), h('div.b-grid3', { role: 'radiogroup' }, Object.entries(B.WEAPONS).map(([id, w]) => option('weapon', id, l.weapon === id, () => setLens('weapon', id), h('span.row', null, icon(id), h('b', null, w.name)), h('span.small', null, w.text)))),
          h('h3', null, 'Линза оружия: особый удар, раз в ' + `${B.RULES.cooldown.skill + 1} хода`), lensCards('skill', B.SKILLS),
          h('h3', null, 'Линза урона: цвет всех ваших ударов'), h('div.b-grid4', { role: 'radiogroup' }, Object.entries(VS.LENSES).map(([c, x]) => option('damage', c, l.damage === c, () => setLens('damage', c), h('span.row', null, lensDot(c), x.name)))),
          h('h3', null, 'Линза куртки: защита или прыжок, раз в ' + `${B.RULES.cooldown.jacket + 1} хода`), lensCards('jacket', B.JACKETS)),
        h('section', null, h('div.b-stack', null, h('button.primary.b-start', { type: 'button', 'data-k': 'start', id: 'b-start', onclick: () => start() }, 'Начать бой'),
          battle && battle.status === 'planning' && h('button', { type: 'button', 'data-k': 'resume', id: 'b-resume', onclick: () => { phase = 'plan'; renderAll(); } }, `Вернуться в бой, ход ${battle.turn}`)),
          h('h3', null, 'Кто против вас'), foesBox,
          h('h3', null, 'Ближний бой'), h('p.small.muted', null, `Клинок и копьё умеют «Рывок»: до ${B.RULES.rushHexes} гексов к врагу, слотов не тратит. Кто просто отходит из ближнего боя, получает удар вдогонку. «Осторожный отход» от него спасает.`),
          h('h3', null, 'Проверка сборок'), simBox));
      renderSim();
    }

    // ---------- bots against bots ----------
    // The buttons stay the same elements: the progress is redrawn several times a second.
    const simBtn = h('button', { type: 'button', 'data-k': 'sim', id: 'b-sim', onclick: startSim }, `${RUNS} боёв ботами`);
    const simBar = h('progress'), simCount = h('span.num.small'), simOut = h('div');
    const simRun = h('div.row', null, simBar, simCount, h('button.compact', { type: 'button', 'data-k': 'sim-cancel', id: 'b-sim-cancel', onclick: cancelSim }, 'Отменить'));
    const simBox = h('div', null, h('p.small.muted', null, `Боты играют против ботов: по ${RUNS} боёв каждой сборкой в выбранной ситуации. Человек может сыграть иначе.`), simBtn, simRun, simOut);
    function startSim() {
      const l = { ...setup.loadout };
      const rows = B.PRESETS.map((p) => ({ name: p.name, loadout: p, mine: same(p, l) }));
      if (!rows.some((r) => r.mine)) rows.push({ name: 'Ваша сборка', loadout: l, mine: true });
      for (const r of rows) Object.assign(r, { n: 0, won: 0, draw: 0, turns: 0 });
      sim = { scenario: setup.scenario, rows, done: 0, total: rows.length * RUNS, timer: 0, running: true };
      renderSim(); pump();
    }
    function cancelSim() { if (sim?.running) { clearTimeout(sim.timer); sim.running = false; renderSim(); } }
    function pump() {
      const run = sim;
      clearTimeout(run.timer);
      // A hidden tab gets few timers but has no frames to keep smooth, so it takes bigger bites.
      const t = performance.now(), budget = document.hidden ? 300 : 12;
      while (run.done < run.total && performance.now() - t < budget) {
        const r = run.rows[run.done % run.rows.length], seed = 1 + Math.floor(run.done / run.rows.length); // every build meets the same maps
        const res = B.autoplay({ scenario: run.scenario, seed, loadout: r.loadout });
        r.n++; r.turns += res.turns;
        if (res.status === 'won') r.won++; else if (res.status === 'draw') r.draw++;
        run.done++;
      }
      if (run.done >= run.total) run.running = false;
      if (!run.running || performance.now() - (run.drawn ?? 0) > 200) { run.drawn = performance.now(); renderSim(); }
      if (run.running) run.timer = setTimeout(pump, 0);
    }
    function renderSim() {
      if (phase !== 'setup') return;
      const pct = (a, r) => (r.n ? `${Math.round((100 * a) / r.n)}%` : '…');
      simBtn.hidden = Boolean(sim?.running); simRun.hidden = !simBtn.hidden;
      if (sim) { simBar.max = sim.total; simBar.value = sim.done; setText(simCount, `${sim.done} из ${sim.total}`); }
      fill(simOut, sim && [h('p.small', null, `Ситуация «${scenarioOf(sim.scenario).name}»${sim.running ? '' : sim.done < sim.total ? ', прервано' : ''}`),
          h('table.b-table', { id: 'b-sim-table' }, h('thead', null, h('tr', null, ['Сборка', 'Победы', 'Ничьи', 'Ходов'].map((x) => h('th', null, x)))),
            h('tbody', null, [...sim.rows].sort((a, b) => b.won / (b.n || 1) - a.won / (a.n || 1)).map((r) => h('tr' + (r.mine ? '.mine' : ''), null, h('td', null, r.name + (r.mine && r.name !== 'Ваша сборка' ? ' (ваша)' : '')), h('td.num', null, pct(r.won, r)), h('td.num', null, pct(r.draw, r)), h('td.num', null, r.n ? (r.turns / r.n).toFixed(1).replace('.', ',') : '…')))))]);
    }

    // ---------- rendering and loop ----------
    function renderBattle() {
      if (phase === 'setup') return;
      renderTop(); renderLeft(); renderRight(); renderBottom(); renderEnd(); renderHint();
      banner.hidden = phase !== 'plan';
      setText(banner, 'Все планируют одновременно. До начала хода враги не видят ваш приказ, а вы не видите их приказов.');
      clockBar.hidden = !play; together.hidden = !play || play.review;
      if (play) setText(turnName, `${play.review ? 'Повтор хода' : 'Ход'} ${play.result.turn}`);
      updateTip();
    }
    function renderAll() {
      const s = phase === 'setup';
      setupEl.hidden = !s; left.hidden = right.hidden = stage.hidden = bottom.hidden = s;
      if (s) { renderTop(); renderSetup(); } else renderBattle();
    }
    function layout() {
      if (phase === 'setup') return;
      board.resize(Object.keys(battle.tiles), hint.hidden ? 0 : hint.offsetHeight + 12);
    }
    let leftDrawn = 0;
    function frame(now) {
      requestAnimationFrame(frame);
      // Clamped, so a tab that was hidden continues from where it stopped.
      const dt = Math.min(100, Math.max(0, now - last));
      last = now;
      if (phase === 'setup') return;
      clock += dt;
      if (play) {
        play.t += dt * speed;
        const before = play.next;
        while (play.next < play.queue.length && play.queue[play.next].at <= play.t) apply(play.queue[play.next++].e, false);
        if (play.next !== before) { renderLog(); if (clock - leftDrawn > 100 || play.next === play.queue.length) { leftDrawn = clock; renderLeft(); renderTop(); } }
        tick();
        if (play.t >= play.end) finishPlay();
      } else if (phase === 'plan' && timerOn) {
        timeLeft -= dt / 1000;
        tick();
        if (timeLeft <= 0) { toast('Время вышло: отправлен текущий план.'); go(); }
      }
      floats = floats.filter((f) => clock - f.born < f.life);
      board.draw(boardView());
    }

    // ---------- input ----------
    canvas.addEventListener('pointermove', (e) => {
      const b = canvas.getBoundingClientRect(), key = board.keyAt(e.clientX - b.left, e.clientY - b.top);
      const next = battle?.tiles[key] ? key : null;
      shift = e.shiftKey; hoverAction = null;
      canvas.classList.toggle('pointing', phase === 'plan' && !!next);
      if (next === hover) return;
      hover = next; dwell = null;
      updateTip();
      clearTimeout(dwellTimer); // terrain is explained only when the cursor rests on it
      dwellTimer = setTimeout(() => { if (hover === next) { dwell = next; updateTip(); } }, 600);
    });
    canvas.addEventListener('pointerleave', () => { hover = null; updateTip(); });
    canvas.addEventListener('click', (e) => {
      const b = canvas.getBoundingClientRect();
      shift = e.shiftKey;
      clickHex(board.keyAt(e.clientX - b.left, e.clientY - b.top));
    });
    addEventListener('keyup', (e) => { if (e.key === 'Shift') shift = false; });
    addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === 'Shift') { shift = true; return; }
      if (phase === 'setup' || document.activeElement?.matches('button, select, input, a')) return;
      if (e.key === 'Enter') { e.preventDefault(); if (!e.repeat) go(); }
      else if (e.key === 'Escape' && phase === 'plan') { mode = 'step'; renderBattle(); }
      else if (e.key === 'Backspace' && phase === 'plan' && plan().length) { e.preventDefault(); removeAt(plan().length - 1); }
    });
    addEventListener('resize', layout);
    new ResizeObserver(layout).observe(stage);

    window.battleApp = {
      get battle() { return battle; }, get phase() { return phase; }, get mode() { return mode; }, get play() { return play; }, get sim() { return sim; },
      board, setup, start, go, skip, review, takeControl,
      point: (key) => { const b = canvas.getBoundingClientRect(), p = board.at(key); return { x: b.left + p.x, y: b.top + p.y }; },
    };
    renderAll();
    requestAnimationFrame((t) => { last = t; frame(t); });
  };
})();
