// Battle engine: simultaneous planned turns of 10 slots. DOM-free and deterministic;
// a battle is plain JSON. Slots are numbered 1..10; an action takes effect in its last slot.
//
// Event types: step, run, retreat, rush, opportunity, dash, bounce, skip, attack, skill, hit, miss, guard, jacket,
// heal, stun, slow, block, death, cut, spawn, beacon. `target` is a unit id or 'beacon'.
// `attack` and `skill` carry the ordered target, the hexes hit, facing and, on a miss, a reason.
// `rush` marks the start; its hexes are `step` (or `bounce`, `skip`) events with rush: true.
// `opportunity` is a complete blow at an enemy who broke contact, no `hit` follows it.
// `amount` is HP actually lost or restored, `hp` is the target's HP after the event.
(() => {
  const VS = (globalThis.VoidSim ??= {});
  const B = (VS.battle ??= {});
  const R = B.RULES;
  const G = B.geo;
  const { n, keys, index, next, dist, dir: dirTo, rear, side } = G;

  const OK = { ok: true };
  const no = (reason) => ({ ok: false, reason });
  const core = (B.core = {});

  // --- Units ----------------------------------------------------------------

  core.weaponOf = (unit) => (unit.loadout ? B.WEAPONS[unit.loadout.weapon] : B.KINDS[unit.kind].weapon);
  core.colorOf = (unit) => (unit.loadout ? unit.loadout.damage : null);
  core.effect = (unit, type) => unit.effects.find((e) => e.type === type);
  const dropEffect = (unit, type) => { if (core.effect(unit, type)) unit.effects = unit.effects.filter((e) => e.type !== type); };
  const addEffect = (unit, type, until, extra) => { dropEffect(unit, type); unit.effects.push({ type, until, ...extra }); };
  const stunSlots = (unit) => core.effect(unit, 'stun')?.slots ?? 0;
  // Units act and are logged by id (h1, h2, v1 .. v10), so their order in the array never matters.
  core.inOrder = (units) => [...units].sort((a, b) => a.id.length - b.id.length || (a.id < b.id ? -1 : 1));
  const find = (battle, id) => battle.units.find((u) => u.id === id);

  function costOf(unit, type, slowed) {
    const kind = B.KINDS[unit.kind];
    if (type === 'step' || type === 'run') return kind[type] + (slowed ? R.slowExtra : 0);
    if (type === 'attack') return core.weaponOf(unit).cost;
    return R.cost[type] + (type === 'retreat' && slowed ? R.slowExtra : 0);
  }
  core.costOf = costOf;

  B.cost = (battle, unit, action) => {
    const u = typeof unit === 'string' ? find(battle, unit) : unit;
    return costOf(u, action.type, Boolean(core.effect(u, 'slow')));
  };

  // --- Attack geometry ------------------------------------------------------

  // Attacks are ordered at an enemy and judged when the blow lands. mode is 'attack' or the
  // color of the weapon skill; `at` and `to` are the hexes of the attacker and the target.

  // Melee "Рассечение" strikes all around and needs no target.
  core.isSweep = (weapon, mode) => mode === 'red' && weapon.shape !== 'shot';

  // Why the blow would miss, or null.
  core.strikeProblem = (terrain, weapon, mode, at, to) => {
    const pierce = mode === 'violet';
    const reach = weapon.range + (pierce ? 1 : 0);
    const d = dist[at * n + to];
    if (d === 0) return 'цель на том же гексе';
    if (d > reach) return `цель дальше ${reach} ${reach === 1 ? 'гекса' : 'гексов'}`;
    if (weapon.shape === 'line') {
      let h = at;
      for (let i = 0; i < d; i++) h = next[h * 6 + dirTo[at * n + to]];
      if (h !== to) return 'цель не на прямой';
    }
    return pierce || terrain.sees(at, to) ? null : 'цель за стеной';
  };

  // Hexes hit by a blow that has no problem.
  core.area = (terrain, weapon, mode, at, to) => {
    const pierce = mode === 'violet';
    const open = (h) => h >= 0 && (pierce || !terrain.wall[h]);
    const out = [];
    const add = (h) => { if (open(h)) out.push(h); };
    if (core.isSweep(weapon, mode)) {
      for (let i = 0; i < 6; i++) add(next[at * 6 + i]);
      return out;
    }
    if (weapon.shape === 'shot') {
      add(to);
      if (mode === 'red') for (let i = 0; i < 6; i++) add(next[to * 6 + i]);
      return out;
    }
    const d = dirTo[at * n + to];
    const reach = weapon.range + (pierce ? 1 : 0);
    for (let h = next[at * 6 + d], i = 0; i < reach && open(h); i++) {
      out.push(h);
      h = next[h * 6 + d];
    }
    if (weapon.shape === 'arc') {
      add(next[at * 6 + ((d + 1) % 6)]);
      add(next[at * 6 + ((d + 5) % 6)]);
      // The longer blade also reaches a hex between two straight lines.
      if (!out.includes(to)) out.push(to);
    }
    return out;
  };

  // A living enemy of the unit as { key, unit }, or null. Creatures may also target the beacon.
  core.targetOf = (battle, unit, id) => {
    if (id === 'beacon' && battle.beacon && unit.team === 'void') return { key: battle.beacon.key, unit: null };
    const u = find(battle, id);
    return u && u.alive && u.team !== unit.team ? { key: u.key, unit: u } : null;
  };

  // One hex of a rush: null when the target can be struck from here, -1 when there is no way,
  // otherwise the next hex of a shortest way to a place to strike from. `close` asks for contact.
  // Ties are broken by the turn away from the target, so both sides of a mirror act alike.
  core.rushStep = (terrain, weapon, close, at, to, blocked) => {
    const good = (h) => (close ? dist[h * n + to] === 1 : dist[h * n + to] <= weapon.range && !core.strikeProblem(terrain, weapon, 'attack', h, to));
    if (good(at)) return null;
    const first = new Int16Array(n).fill(-1); // first hex of the way to each hex
    first[at] = at;
    const queue = [at];
    const ahead = at === to ? 0 : dirTo[at * n + to];
    for (let i = 0; i < queue.length; i++) {
      const h = queue[i];
      for (const turn of [0, 1, 5, 2, 4, 3]) {
        const x = next[h * 6 + ((ahead + turn) % 6)];
        if (x < 0 || first[x] >= 0 || terrain.solid[x] || blocked.has(x)) continue;
        first[x] = h === at ? x : first[h];
        if (good(x)) return first[x];
        queue.push(x);
      }
    }
    return -1;
  };

  // Damage of one hit with its explanation. `power` is the skill factor. `flat` ignores the back.
  core.damage = (terrain, attacker, target, from, power, pierce, flat = false) => {
    const at = index.get(target.key);
    const mods = [];
    let x = core.weaponOf(attacker).damage * power;
    const apply = (k, text) => { x *= k; mods.push(text); };
    if (core.effect(attacker, 'rage')) apply(R.rageDealt, 'ярость');
    const color = core.colorOf(attacker);
    if (color && color === target.weak) apply(R.weak, 'слабость');
    if (color && color === target.resist) apply(R.resist, 'сопротивление');
    if (!flat && from !== at && rear[at * n + from] & (1 << target.facing)) apply(R.back, 'в спину');
    if (core.effect(target, 'run')) apply(R.runVulnerable, 'цель бежала');
    if (core.effect(target, 'rage')) apply(R.rageTaken, 'цель в ярости');
    if (core.effect(target, 'guard')) {
      if (pierce) mods.push('защита пробита');
      else if (core.weaponOf(attacker).ranged && core.behindCover(terrain, at, from)) apply(R.guardCover, 'за укрытием');
      else apply(R.guard, 'защита');
    }
    return { amount: Math.max(1, Math.round(x)), mods };
  };

  core.behindCover = (terrain, at, from) => {
    const mask = side[at * n + from];
    for (let d = 0; d < 6; d++) if (mask & (1 << d) && next[at * 6 + d] >= 0 && terrain.cover[next[at * 6 + d]]) return true;
    return false;
  };

  // --- Planning -------------------------------------------------------------

  const TYPES = ['step', 'run', 'retreat', 'rush', 'attack', 'skill', 'guard', 'jacket', 'heal', 'wait'];

  // Walks through a plan as if nobody interferes. Knows position, slots, lenses and heals.
  const startOf = (unit) => ({
    at: index.get(unit.key), facing: unit.facing, used: stunSlots(unit), slowed: Boolean(core.effect(unit, 'slow')),
    skill: unit.cooldowns.skill, jacket: unit.cooldowns.jacket, heal: unit.healLeft,
    rush: null, guarded: false,
  });

  // Lets a planned rush run for some slots against targets that stay where they are now.
  function approach(battle, terrain, unit, s, slots, close) {
    if (!s.rush) return;
    const blocked = new Set(battle.units.filter((u) => u.alive && u.team !== unit.team).map((u) => index.get(u.key)));
    for (let i = 0; i < slots && s.rush.left > 0; i++) {
      const h = core.rushStep(terrain, core.weaponOf(unit), close, s.at, s.rush.to, blocked);
      if (h === null || h < 0) return;
      s.facing = dirTo[s.at * n + h];
      s.at = h;
      s.rush = { ...s.rush, left: s.rush.left - 1, path: [...s.rush.path, keys[h]] };
    }
  }

  // Why the action type is impossible in this state, or null.
  function typeProblem(unit, s, type) {
    const weapon = core.weaponOf(unit);
    if (['skill', 'jacket', 'heal'].includes(type) && !unit.loadout) return 'Существо так не умеет';
    if (type === 'skill' && s.skill > 0) return s.skill === Infinity ? 'Линза оружия уже использована в этом ходу' : `Линза оружия перезаряжается, ходов: ${s.skill}`;
    if (type === 'jacket' && s.jacket > 0) return s.jacket === Infinity ? 'Линза куртки уже использована в этом ходу' : `Линза куртки перезаряжается, ходов: ${s.jacket}`;
    if (type === 'heal' && s.heal <= 0) return 'Лечение на этот бой исчерпано';
    if (type === 'guard' && s.rush) return 'Защита не сочетается с рывком в одном ходу';
    if (type === 'rush') {
      if (!weapon.rush) return 'Рывок доступен только с оружием ближнего боя';
      if (s.rush) return 'Рывок уже использован в этом ходу';
      if (s.guarded) return 'Рывок не сочетается с защитой в одном ходу';
      if (s.slowed) return 'Замедленный боец не может сделать рывок';
      if (s.used >= R.slots) return 'Не осталось слотов на рывок';
    }
    const cost = costOf(unit, type, s.slowed);
    return s.used + cost > R.slots ? `Не хватает слотов: нужно ${cost}, осталось ${Math.max(0, R.slots - s.used)}` : null;
  }

  function moveProblem(terrain, to) {
    if (to === undefined) return 'Нет такого гекса';
    if (terrain.wall[to]) return 'Там стена';
    if (terrain.cover[to]) return 'Там низкое укрытие, на него нельзя встать';
    return terrain.solid[to] ? 'Там маяк' : null;
  }

  // Applies one action to the state. Returns { reason } or { area }.
  function advance(battle, terrain, unit, s, action) {
    if (!action || typeof action !== 'object' || !TYPES.includes(action.type)) return { reason: 'Неизвестное действие' };
    const { type } = action;
    const bad = typeProblem(unit, s, type);
    if (bad) return { reason: bad };
    const weapon = core.weaponOf(unit);
    const to = typeof action.to === 'string' ? index.get(action.to) : undefined;
    let area = [];
    const dash = type === 'jacket' && unit.loadout.jacket === 'violet';
    if (type === 'step' || type === 'run' || type === 'retreat' || dash) {
      const reason = moveProblem(terrain, to);
      if (reason) return { reason };
      const d = dist[s.at * n + to];
      if (d === 0) return { reason: 'Боец уже на этом гексе' };
      if (d > (dash ? R.dash : 1)) return { reason: dash ? `Прыжок не дальше ${R.dash} гексов` : 'Гекс не соседний' };
      s.facing = dirTo[s.at * n + to];
      s.used += costOf(unit, type, s.slowed);
      s.at = to;
      if (dash) s.jacket = Infinity;
      return { area: [to] };
    }
    let target;
    if (type === 'rush') {
      const goal = core.targetOf(battle, unit, action.target);
      if (!goal) return { reason: 'Выберите живого врага' };
      s.rush = { to: index.get(goal.key), left: R.rushHexes, path: [] };
      return { area: [], target: action.target };
    }
    const cost = costOf(unit, type, s.slowed);
    approach(battle, terrain, unit, s, cost, type === 'skill' && core.isSweep(weapon, unit.loadout.skill));
    if (type === 'guard') s.guarded = true;
    if (type === 'attack' || type === 'skill') {
      const mode = type === 'skill' ? unit.loadout.skill : 'attack';
      if (core.isSweep(weapon, mode)) area = core.area(terrain, weapon, mode, s.at);
      else {
        const goal = core.targetOf(battle, unit, action.target);
        if (!goal) return { reason: 'Выберите живого врага' };
        target = action.target;
        const aim = index.get(goal.key);
        area = core.strikeProblem(terrain, weapon, mode, s.at, aim) ? [aim] : core.area(terrain, weapon, mode, s.at, aim);
        if (aim !== s.at) s.facing = dirTo[s.at * n + aim];
      }
      if (type === 'skill') s.skill = Infinity;
    } else if (type === 'jacket') {
      s.jacket = Infinity;
      if (unit.loadout.jacket === 'yellow') s.slowed = false;
    } else if (type === 'heal') s.heal -= R.heal;
    s.used += cost;
    return { area, target };
  }

  // `used` includes slots already lost to a stun carried over from the last turn. `end` is the
  // hex at the end of the turn and `path` of a rush its hexes, both if targets stay put.
  B.preview = (battle, unitId, plan) => {
    const unit = find(battle, unitId);
    const fail = (reason, used = 0, steps = []) => ({ used, left: Math.max(0, R.slots - used), steps, valid: false, reason });
    if (!unit || !unit.alive) return fail('Этот боец не может действовать');
    if (!Array.isArray(plan)) return fail('План должен быть списком действий');
    const terrain = G.terrain(battle);
    const s = startOf(unit);
    const steps = [];
    for (const action of plan) {
      const startSlot = s.used + 1;
      const r = advance(battle, terrain, unit, s, action);
      if (r.reason) return fail(r.reason, s.used, steps);
      steps.push({ action, startSlot, endSlot: Math.max(s.used, startSlot), at: keys[s.at], area: r.area.map((h) => keys[h]), ...(r.target && { target: r.target }) });
    }
    approach(battle, terrain, unit, s, R.slots - s.used, false);
    const rush = steps.find((x) => x.action.type === 'rush');
    if (rush) rush.path = s.rush.path;
    return { used: s.used, left: R.slots - s.used, steps, valid: true, reason: null, end: keys[s.at] };
  };

  // Ids of everyone the unit may target.
  const foesOf = (battle, unit) => [...core.inOrder(battle.units).map((u) => u.id), 'beacon'].filter((id) => core.targetOf(battle, unit, id));

  // Everything the unit can do after a plan prefix. Besides the contract fields it lists
  // `dashes` [key]. Melee "Рассечение" is a single entry of `skills` without a target.
  B.options = (battle, unitId, plan = []) => {
    const out = { moves: [], runs: [], attacks: [], skills: [], dashes: [], rush: [], retreats: [], actions: {} };
    const p = B.preview(battle, unitId, plan);
    const unit = find(battle, unitId);
    if (!p.valid) {
      for (const type of TYPES) out.actions[type] = { ok: false, reason: p.reason, cost: unit ? B.cost(battle, unit, { type }) : 0 };
      return out;
    }
    const terrain = G.terrain(battle);
    const s = startOf(unit);
    for (const action of plan) advance(battle, terrain, unit, s, action);
    for (const type of TYPES) {
      const reason = typeProblem(unit, s, type);
      out.actions[type] = { ok: !reason, reason, cost: costOf(unit, type, s.slowed) };
    }
    const can = (type) => out.actions[type].ok;
    const near = [0, 1, 2, 3, 4, 5].map((d) => next[s.at * 6 + d]).filter((h) => h >= 0 && !terrain.solid[h]).map((h) => keys[h]);
    if (can('step')) out.moves = near;
    if (can('run')) out.runs = [...near];
    if (can('retreat')) out.retreats = [...near];
    if (can('rush')) out.rush = foesOf(battle, unit).map((target) => ({ target }));
    const weapon = core.weaponOf(unit);
    // Every living enemy can be chosen; a problem is a warning, not a ban.
    const strikes = (mode, cost) => {
      const sweep = core.isSweep(weapon, mode);
      const later = { ...s };
      approach(battle, terrain, unit, later, cost, sweep);
      const { at } = later;
      if (sweep) return [{ area: core.area(terrain, weapon, mode, at).map((h) => keys[h]) }];
      return foesOf(battle, unit).map((target) => {
        const to = index.get(core.targetOf(battle, unit, target).key);
        const problem = core.strikeProblem(terrain, weapon, mode, at, to);
        const area = problem ? [to] : core.area(terrain, weapon, mode, at, to);
        return { target, area: area.map((h) => keys[h]), ...(problem && { problem }) };
      });
    };
    if (can('attack')) out.attacks = strikes('attack', out.actions.attack.cost);
    if (can('skill')) out.skills = strikes(unit.loadout.skill, out.actions.skill.cost);
    if (can('jacket') && unit.loadout.jacket === 'violet') {
      for (let h = 0; h < n; h++) if (dist[s.at * n + h] > 0 && dist[s.at * n + h] <= R.dash && !terrain.solid[h]) out.dashes.push(keys[h]);
    }
    return out;
  };

  const clean = ({ type, to, target }) => ({ type, ...(to !== undefined && { to }), ...(target !== undefined && { target }) });

  core.intentOf = (unit) => {
    const has = (...types) => unit.plan.some((a) => types.includes(a.type));
    if (has('skill')) return 'skill';
    if (has('attack')) return core.weaponOf(unit).ranged ? 'ranged' : 'melee';
    if (has('heal')) return 'heal';
    if (has('step', 'run', 'retreat', 'rush') || (has('jacket') && unit.loadout.jacket === 'violet')) return 'move';
    if (has('jacket') && !has('guard') && unit.loadout.jacket === 'red') return 'skill';
    if (has('guard', 'jacket')) return 'guard';
    return 'wait';
  };

  const assign = (unit, plan) => { unit.plan = plan.map(clean); unit.intent = core.intentOf(unit); };

  B.setPlan = (battle, unitId, plan) => {
    if (battle.status !== 'planning') return no('Бой уже закончен');
    const unit = find(battle, unitId);
    if (!unit) return no('Нет такого бойца');
    if (unitId !== battle.controlled) return no('Этим бойцом управляет бот');
    const p = B.preview(battle, unitId, plan);
    if (!p.valid) return no(p.reason);
    assign(unit, plan);
    return { ...OK };
  };

  B.control = (battle, unitId) => {
    if (battle.status !== 'planning') return no('Бой уже закончен');
    const unit = find(battle, unitId);
    if (!unit || unit.team !== 'hero') return no('Управлять можно только своими бойцами');
    if (!unit.alive) return no('Этот боец погиб');
    if (unitId === battle.controlled) return no('Вы уже управляете этим бойцом');
    const old = find(battle, battle.controlled);
    battle.controlled = unitId;
    assign(unit, []);
    if (old.alive) assign(old, B.botPlan(battle, old.id));
    return { ...OK };
  };

  function planBots(battle) {
    for (const unit of battle.units) assign(unit, []);
    for (const team of ['void', 'hero']) {
      const list = core.inOrder(battle.units).filter((u) => u.alive && u.team === team && u.id !== battle.controlled);
      B.ai.planTeam(battle, list, assign);
    }
  }

  // --- Resolution -----------------------------------------------------------

  const snapshot = (battle) => battle.units.map(({ plan, ...u }) => ({ ...u, cooldowns: { ...u.cooldowns }, effects: u.effects.map((e) => ({ ...e })), loadout: u.loadout && { ...u.loadout } }));

  const statOf = (battle, id) => (battle.stats[id] ??= { dealt: 0, taken: 0, wasted: 0, walled: 0, late: 0, overkill: 0, healed: 0, weak: 0, resisted: 0, back: 0, opportunity: 0, stuns: 0, slows: 0 });

  B.resolve = (battle) => (battle.status === 'planning' ? play(battle, false) : battle.log.at(-1) ?? null);

  // What a strike added to the plan would do if every enemy stays idle on its hex. Runs the real
  // turn on a copy without allies, and lets the unit walk freely through hexes that are taken now.
  B.forecast = (battle, unitId, plan, action) => {
    const unit = find(battle, unitId);
    if (!['attack', 'skill'].includes(action?.type) || !Array.isArray(plan)) return [];
    const p = B.preview(battle, unitId, [...plan, action]);
    if (!p.valid) return [];
    const { endSlot } = p.steps.at(-1);
    const copy = {
      ...battle, log: [], stats: {}, beacon: battle.beacon && { ...battle.beacon },
      units: battle.units.filter((u) => u === unit || u.team !== unit.team)
        .map((u) => ({ ...u, cooldowns: { ...u.cooldowns }, effects: u.effects.map((e) => ({ ...e })), plan: u === unit ? [...plan, action] : [] })),
    };
    const events = play(copy, true).events.filter((e) => e.unit === unitId && e.slot === endSlot);
    const hits = events.filter((e) => e.type === 'hit' || e.type === 'beacon');
    if (hits.length || action.target === undefined) return hits.map((e) => ({ target: e.target, amount: e.amount, mods: e.mods ?? [] }));
    // No event at all: earlier blows of this very plan have already ended the battle.
    const problem = events.find((e) => e.type === 'miss')?.reason ?? 'цель уже повержена';
    return [{ target: action.target, amount: 0, mods: [], problem }];
  };

  // Plays one turn. A rehearsal (see forecast) ends with the last slot: no waves, no new plans.
  function play(battle, rehearsal) {
    const terrain = G.terrain(battle);
    const { turn } = battle;
    const units = core.inOrder(battle.units);
    const result = { turn, controlled: battle.controlled, wavesLeft: battle.wavesLeft, before: snapshot(battle), actions: [], events: [], after: [] };
    if (battle.beacon) result.beaconBefore = battle.beacon.hp;
    let slot = 0;
    const log = (type, unit, text, extra = {}) => result.events.push({ slot, type, ...(unit && { unit: unit.id }), ...extra, text });
    const run = new Map(units.map((u) => [u, { i: 0, left: 0, action: null, now: null, skill: false, jacket: false, entry: null, rush: null, struck: false, stunned: false }]));
    const alive = (team) => units.some((u) => u.alive && u.team === team);
    // Real timing of an action for the replay: ended by its last slot, see TurnResult.actions.
    const begin = (u, a) => {
      const entry = { unit: u.id, ...clean(a), start: slot, end: slot, done: false };
      result.actions.push(entry);
      return entry;
    };
    const verdict = () => {
      if (battle.beacon) {
        if (battle.beacon.hp <= 0 || !alive('hero')) return 'lost';
        return !alive('void') && battle.wavesLeft === 0 ? 'won' : null;
      }
      if (alive('hero')) return alive('void') ? null : 'won';
      return alive('void') ? 'lost' : 'draw';
    };

    let end = verdict();
    for (slot = 1; slot <= R.slots && !end; slot++) {
      const done = [];
      for (const u of units) {
        if (!u.alive) continue;
        const stun = core.effect(u, 'stun');
        const s = run.get(u);
        s.now = null;
        s.stunned = Boolean(stun);
        if (stun) {
          stopRush(u, 'оглушение');
          if (s.action) { s.entry.end = slot; (s.entry.paused ??= []).push(slot); }
          if (--stun.slots <= 0) dropEffect(u, 'stun');
          continue;
        }
        if (!s.action) {
          // A rush takes no slot: it starts together with the action that follows it.
          while (u.plan[s.i]?.type === 'rush') startRush(u, u.plan[s.i++]);
          s.action = u.plan[s.i++] ?? null;
          const type = s.action?.type;
          if (type !== 'run') dropEffect(u, 'run');
          if (!type) continue;
          s.entry = begin(u, s.action);
          s.left = B.cost(battle, u, s.action);
          if (type === 'run') addEffect(u, 'run', turn + 1);
          if (['step', 'run', 'retreat', 'attack', 'skill'].includes(type) || (type === 'jacket' && u.loadout.jacket === 'violet')) dropEffect(u, 'guard');
        }
        s.now = s.action;
        s.entry.end = slot;
        if (--s.left <= 0) { done.push([u, s.action]); s.action = null; }
      }
      buffs(done);
      movement(done);
      // Whoever fell to an opportunity blow in this slot does not strike any more.
      const able = done.filter(([u, a]) => u.alive || !['attack', 'skill'].includes(a.type));
      for (const [u] of able) run.get(u).entry.done = true;
      strikes(able);
      deaths();
      end = verdict();
    }
    if (rehearsal) return result;
    slot = R.slots;
    if (!end) endTurn();
    else battle.status = end;
    result.after = snapshot(battle);
    if (battle.beacon) result.beaconAfter = battle.beacon.hp;
    battle.log.push(result);
    if (battle.status === 'planning') {
      battle.turn++;
      planBots(battle);
    } else for (const u of units) assign(u, []);
    return result;

    function deaths() {
      for (const u of units) {
        if (!u.alive || u.hp > 0) continue;
        Object.assign(u, { alive: false, effects: [], shield: 0 });
        log('death', null, `${u.name} погибает`, { target: u.id });
      }
    }

    function startRush(u, a) {
      const goal = core.targetOf(battle, u, a.target);
      const why = !goal ? 'цель уже повержена' : core.effect(u, 'slow') ? 'боец замедлен' : null;
      if (why) { log('skip', u, `${u.name} не делает рывок: ${why}`, { target: a.target, rush: true }); return; }
      run.get(u).rush = { target: a.target, left: R.rushHexes, stuck: false, entry: begin(u, a) };
      run.get(u).rush.entry.done = true;
      log('rush', u, `${u.name} делает рывок к цели: ${goal.unit?.name ?? 'маяк'}`, { target: a.target });
    }

    function stopRush(u, why) {
      const s = run.get(u);
      if (s.rush?.left > 0) log('skip', u, `${u.name} прерывает рывок: ${why}`, { target: s.rush.target, rush: true });
      s.rush = null;
    }

    function buffs(done) {
      for (const [u, a] of done) {
        if (a.type === 'guard') {
          addEffect(u, 'guard', null);
          log('guard', u, `${u.name} уходит в защиту`);
        } else if (a.type === 'heal') {
          const amount = Math.min(R.heal, u.healLeft, u.maxHp - u.hp);
          u.hp += amount;
          u.healLeft -= amount;
          statOf(battle, u.id).healed += amount;
          log('heal', u, amount ? `${u.name} лечится: +${amount}` : `${u.name} не нуждается в лечении`, { target: u.id, amount, hp: u.hp });
        } else if (a.type === 'jacket' && u.loadout.jacket !== 'violet') {
          const color = u.loadout.jacket;
          spend(u, 'jacket');
          if (color === 'red') addEffect(u, 'rage', turn + 1);
          if (color === 'blue') { addEffect(u, 'armor', turn + 1); u.shield = R.shield; }
          if (color === 'yellow') { dropEffect(u, 'slow'); addEffect(u, 'steadfast', turn + 1); }
          log('jacket', u, `${u.name} включает линзу куртки «${B.JACKETS[color].name}»`, { color });
        }
      }
    }

    function spend(u, lens) {
      u.cooldowns[lens] = R.cooldown[lens];
      run.get(u)[lens] = true;
    }

    function movement(done) {
      const start = new Map(units.filter((u) => u.alive).map((u) => [u, index.get(u.key)]));
      const careful = new Set(done.filter(([, a]) => a.type === 'retreat').map(([u]) => u));
      const spots = new Map(units.filter((u) => u.alive).map((u) => [index.get(u.key), u]));
      const moves = [];
      for (const [u, a] of done) {
        const dash = a.type === 'jacket' && u.loadout.jacket === 'violet';
        if (!['step', 'run', 'retreat'].includes(a.type) && !dash) continue;
        const from = index.get(u.key);
        const to = index.get(a.to);
        if (dash) spend(u, 'jacket');
        const d = dist[from * n + to];
        if (d === 0 || d > (dash ? R.dash : 1)) {
          // One line per broken path, however many steps are lost.
          if (!run.get(u).lost) log('skip', u, `${u.name} сбивается с пути: дальше по плану не пройти`, { from: u.key, to: a.to });
          run.get(u).lost = true;
          continue;
        }
        run.get(u).lost = false;
        u.facing = dirTo[from * n + to];
        moves.push({ u, a, dash, from, to, why: null });
      }
      // A move fails if the hex is contested, swapped, or held by someone who stays.
      // One failure can hold up those who follow, so repeat until nothing changes.
      for (const m of moves) {
        const rival = moves.find((o) => o !== m && o.to === m.to);
        const swap = moves.find((o) => o !== m && o.to === m.from && o.from === m.to);
        if (rival) m.why = `сталкивается на пути с бойцом «${rival.u.name}»`;
        else if (swap) m.why = `не может разойтись с бойцом «${swap.u.name}»`;
      }
      for (let changed = true; changed;) {
        changed = false;
        for (const m of moves) {
          const holder = spots.get(m.to);
          if (m.why || !holder) continue;
          const leaving = moves.find((o) => o.u === holder);
          if (!leaving || leaving.why) { m.why = `не проходит: на гексе стоит ${holder.name}`; changed = true; }
        }
      }
      for (const m of moves) {
        const path = { from: keys[m.from], to: keys[m.to] };
        if (m.why && !rehearsal) { log('bounce', m.u, `${m.u.name} ${m.why}`, path); continue; }
        m.u.key = keys[m.to];
        if (m.dash) log('dash', m.u, `${m.u.name} прыгает`, { ...path, color: 'violet' });
        else log(m.a.type, m.u, `${m.u.name} ${{ run: 'бежит', step: 'делает шаг', retreat: 'осторожно отходит' }[m.a.type]}`, path);
      }
      rushes();
      if (!rehearsal) opportunities(start, careful);
    }

    // Rushes come after ordinary moves and head for the updated positions. All of them choose
    // a hex at once; if several want the same one, a hash of the battle seed picks who gets it,
    // so that two fighters rushing at each other do meet.
    function rushes() {
      const taken = new Set(units.filter((u) => u.alive).map((u) => index.get(u.key)));
      const wishes = [];
      for (const u of units) {
        const s = run.get(u);
        if (!u.alive || !s.rush || s.rush.left <= 0) continue;
        if (core.effect(u, 'slow')) { stopRush(u, 'боец замедлен'); continue; }
        const goal = core.targetOf(battle, u, s.rush.target);
        if (!goal) { s.rush = null; continue; }
        s.rush.entry.end = slot;
        const { now } = s;
        if (now && (['step', 'run', 'retreat'].includes(now.type) || (now.type === 'jacket' && u.loadout.jacket === 'violet'))) continue;
        const weapon = core.weaponOf(u);
        const from = index.get(u.key);
        const to = core.rushStep(terrain, weapon, now?.type === 'skill' && core.isSweep(weapon, u.loadout.skill), from, index.get(goal.key), taken);
        if (to === null) continue;
        if (to < 0) {
          if (!s.rush.stuck) log('skip', u, `${u.name} не может пробиться к цели`, { target: s.rush.target, rush: true });
          s.rush.stuck = true;
          continue;
        }
        wishes.push({ u, s, from, to, luck: core.hash(battle.seed, turn, slot, u.id) });
      }
      for (const w of wishes) {
        const path = { from: keys[w.from], to: keys[w.to], rush: true };
        const rival = wishes.find((o) => o !== w && o.to === w.to && (o.luck > w.luck || (o.luck === w.luck && o.u.id < w.u.id)));
        if (rival) { log('bounce', w.u, `${w.u.name} не успевает на гекс раньше бойца «${rival.u.name}»`, path); continue; }
        w.u.key = keys[w.to];
        w.u.facing = dirTo[w.from * n + w.to];
        w.s.rush.left--;
        dropEffect(w.u, 'guard');
        log('step', w.u, `${w.u.name} сближается рывком`, path);
      }
    }

    // Free blows at enemies who broke contact by their own move. Positions before and after all
    // movement of the slot count; if the attacker moved as well, the other one must be the only
    // one who left the old place of its opponent.
    function opportunities(start, careful) {
      const apart = (h, x) => dist[h * n + x] > 1;
      const blows = [];
      for (const u of units) {
        const s = run.get(u);
        const weapon = core.weaponOf(u);
        if (!u.alive || s.struck || s.stunned || weapon.ranged) continue;
        const at = index.get(u.key);
        const old = start.get(u);
        for (const t of units) {
          if (!t.alive || t.team === u.team || careful.has(t)) continue;
          const to = index.get(t.key);
          const was = start.get(t);
          if (to === was || apart(old, was) || !apart(at, to) || !apart(old, to) || apart(at, was)) continue;
          s.struck = true;
          blows.push({ u, t, chance: true, mode: null, ...core.damage(terrain, u, t, at, R.opportunity, false, true) });
          break;
        }
      }
      share(blows);
      for (const b of blows) land(b, core.colorOf(b.u));
      deaths();
    }

    function strikes(done) {
      const acts = [];
      // Everybody turns first, so attackers in the same slot face what they attack.
      for (const [u, a] of done) {
        if (!['attack', 'skill'].includes(a.type)) continue;
        const weapon = core.weaponOf(u);
        const at = index.get(u.key);
        const mode = a.type === 'skill' ? u.loadout.skill : 'attack';
        const sweep = core.isSweep(weapon, mode);
        const goal = sweep ? null : core.targetOf(battle, u, a.target);
        const to = goal ? index.get(goal.key) : undefined;
        let problem = null;
        if (!sweep) problem = goal ? core.strikeProblem(terrain, weapon, mode, at, to) : 'цель уже повержена';
        if (goal && to !== at) u.facing = dirTo[at * n + to];
        if (a.type === 'skill') spend(u, 'skill');
        acts.push({ u, a, weapon, at, mode, sweep, to, problem, dead: !sweep && !goal });
      }
      const hits = [];
      const lines = [];
      for (const { u, a, weapon, at, mode, sweep, to, problem, dead } of acts) {
        const skill = a.type === 'skill';
        const power = skill ? R.skillPower[mode] : 1;
        const area = problem ? [] : core.area(terrain, weapon, mode, at, to);
        const own = [];
        for (const t of units) {
          if (!t.alive || t.team === u.team || !area.includes(index.get(t.key))) continue;
          own.push({ u, t, mode: skill ? mode : null, ...core.damage(terrain, u, t, at, power, mode === 'violet') });
        }
        if (battle.beacon && u.team === 'void' && area.includes(index.get(battle.beacon.key))) {
          own.push({ u, t: null, mode: null, amount: Math.round(weapon.damage * power), mods: [] });
        }
        const reason = problem ?? (own.length ? null : 'рядом никого нет');
        const info = {
          ...(!sweep && { target: a.target }), area: area.map((h) => keys[h]), facing: u.facing,
          ...(core.colorOf(u) && { color: core.colorOf(u) }), ...(reason && { reason }),
        };
        const what = skill ? `${u.name}: линза «${B.SKILLS[mode].name}»` : `${u.name} ${weapon.ranged ? 'стреляет' : 'бьёт'}`;
        lines.push([a.type, u, what, info, reason && `${u.name}: мимо, ${reason}`]);
        if (reason) {
          const mine = statOf(battle, u.id);
          const lost = Math.round(weapon.damage * power);
          mine.wasted += lost;
          if (dead) mine.late += lost;
          else if (reason === 'цель за стеной') mine.walled += lost;
        }
        hits.push(own);
      }
      share(hits.flat());
      const control = [];
      lines.forEach(([type, u, text, info, miss], i) => {
        log(type, u, text, info);
        if (miss) log('miss', u, miss, info);
        for (const h of hits[i]) land(h, info.color, control);
      });
      for (const { u, t, mode } of control) {
        if (t.hp <= 0) continue;
        if (core.effect(t, 'steadfast')) log('block', u, `${t.name}: «Стойкость» не даёт себя ${mode === 'yellow' ? 'оглушить' : 'замедлить'}`, { target: t.id });
        else if (mode === 'yellow') {
          addEffect(t, 'stun', turn + 1, { slots: R.stunSlots });
          statOf(battle, u.id).stuns++;
          log('stun', u, `${t.name} теряет ${R.stunSlots} слота: оглушение`, { target: t.id, amount: R.stunSlots });
        } else {
          addEffect(t, 'slow', turn + 1);
          statOf(battle, u.id).slows++;
          log('slow', u, `${t.name} замедляется: шаги дороже на ${R.slowExtra}`, { target: t.id });
        }
      }
    }

    // Splits a whole number in proportion to weights; ties go by order, that is by unit id.
    function split(total, weights) {
      const sum = weights.reduce((x, w) => x + w, 0);
      const parts = weights.map((w) => Math.floor((total * w) / sum));
      const rest = weights.map((w, i) => [(total * w) % sum, i]).sort((x, y) => y[0] - x[0] || x[1] - y[1]);
      for (let i = 0, left = total - parts.reduce((x, p) => x + p, 0); i < left; i++) parts[rest[i][1]]++;
      return parts;
    }

    // Blows of one slot land together: the shield, the lost HP and the overkill are shared
    // between everybody who hit the target, in proportion to the strength of the blow.
    function share(all) {
      for (const t of new Set(all.map((h) => h.t))) {
        const group = all.filter((h) => h.t === t);
        const weights = group.map((h) => h.amount);
        const total = weights.reduce((x, w) => x + w, 0);
        const soaked = Math.min(t?.shield ?? 0, total);
        const lost = Math.min(total - soaked, t ? t.hp : battle.beacon.hp);
        const taken = split(soaked + lost, weights);
        const fromShield = split(soaked, taken);
        group.forEach((h, i) => Object.assign(h, { soaked: fromShield[i], lost: taken[i] - fromShield[i], over: h.amount - taken[i] }));
      }
    }

    function land({ u, t, chance, mode, mods, soaked, lost, over }, color, control) {
      const mine = statOf(battle, u.id);
      mine.dealt += lost;
      mine.overkill += over;
      if (!t) {
        battle.beacon.hp -= lost;
        log('beacon', u, `${u.name} бьёт по маяку: −${lost}`, { target: 'beacon', amount: lost, hp: battle.beacon.hp });
        return;
      }
      const notes = [...mods];
      if (soaked) {
        t.shield -= soaked;
        notes.push(`панцирь поглотил ${soaked}`);
        if (t.shield === 0) dropEffect(t, 'armor');
      }
      t.hp -= lost;
      if (over) notes.push(`лишних ${over}`);
      statOf(battle, t.id).taken += lost;
      if (mods.includes('слабость')) mine.weak += lost;
      if (mods.includes('сопротивление')) mine.resisted += lost;
      if (mods.includes('в спину')) mine.back += lost;
      if (chance) mine.opportunity += lost;
      const text = `${chance ? `${u.name} бьёт вслед: ` : ''}${t.name} теряет ${lost}${notes.length ? ` (${notes.join(', ')})` : ''}`;
      log(chance ? 'opportunity' : 'hit', u, text, { target: t.id, amount: lost, hp: t.hp, ...(color && { color }), mods: notes });
      if (mode === 'yellow' || mode === 'blue') control.push({ u, t, mode });
    }

    function endTurn() {
      for (const u of units) {
        if (!u.alive) continue;
        const s = run.get(u);
        const rest = u.plan.slice(s.action ? s.i - 1 : s.i).filter((a) => a.type !== 'wait').length;
        if (rest) log('cut', u, `${u.name} не успевает закончить план, пропало действий: ${rest}`, { amount: rest });
        for (const lens of ['skill', 'jacket']) if (!s[lens] && u.cooldowns[lens] > 0) u.cooldowns[lens]--;
        u.effects = u.effects.filter((e) => e.until === null || e.until > turn);
        if (!core.effect(u, 'armor')) u.shield = 0;
      }
      if (battle.beacon && battle.wavesLeft > 0 && (!alive('void') || turn % R.waveEvery === 0)) {
        const fresh = spawnWave(battle);
        log('spawn', null, `Из портала выходит новая волна: ${fresh.map((u) => u.name).join(', ')}`);
      }
      if (turn >= R.maxTurns) battle.status = battle.beacon ? 'won' : 'draw';
    }
  };

  // --- Setup ----------------------------------------------------------------

  const { rand } = B;
  const COLORS = Object.keys(VS.LENSES);
  const pick = (battle, list) => list[Math.floor(rand(battle) * list.length)];

  core.hash = (...parts) => {
    let h = 2166136261;
    for (const ch of parts.join('|')) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
    return h | 0;
  };

  const at = (col, row) => row * R.cols + col;

  function connected(solid) {
    const start = solid.indexOf(0);
    const seen = new Set([start]);
    for (const h of seen) for (let d = 0; d < 6; d++) { const x = next[h * 6 + d]; if (x >= 0 && !solid[x]) seen.add(x); }
    return seen.size === solid.filter((x) => !x).length;
  }

  // Scatters walls and low cover, keeping free hexes connected. A mirrored map is fair for duels.
  function buildMap(battle, keep, mirrored) {
    const tiles = new Array(n).fill('floor');
    const twin = (h) => {
      const row = Math.floor(h / R.cols);
      const col = h % R.cols;
      const c = (row % 2 ? R.cols - 2 : R.cols - 1) - col;
      return c < 0 ? -1 : at(c, R.rows - 1 - row);
    };
    const blocked = () => tiles.map((t) => (t === 'floor' ? 0 : 1));
    for (const [type, count] of [['wall', 11], ['cover', 12]]) {
      for (let placed = 0, tries = 0; placed < count && tries < 200; tries++) {
        const h = Math.floor(rand(battle) * n);
        const pair = mirrored ? [h, twin(h)] : [h];
        if (pair.some((x) => x < 0 || tiles[x] !== 'floor' || keep.some((k) => dist[k * n + x] <= 1))) continue;
        for (const x of pair) tiles[x] = type;
        if (connected(blocked())) placed += pair.length;
        else for (const x of pair) tiles[x] = 'floor';
      }
    }
    battle.tiles = Object.fromEntries(keys.map((k, i) => [k, tiles[i]]));
  }

  function addUnit(battle, team, kind, name, hex, loadout, profile) {
    const { hp } = B.KINDS[kind];
    const unit = {
      id: `${team === 'hero' ? 'h' : 'v'}${battle.units.filter((u) => u.team === team).length + 1}`,
      team, kind, name, key: keys[hex], facing: team === 'hero' ? 0 : 3, hp, maxHp: hp, alive: true,
      loadout: loadout ? { weapon: loadout.weapon, skill: loadout.skill, damage: loadout.damage, jacket: loadout.jacket } : null,
      resist: profile?.resist ?? null, weak: profile?.weak ?? null, healLeft: loadout ? R.healLimit : 0,
      cooldowns: { skill: 0, jacket: 0 }, effects: [], shield: 0, plan: [], intent: 'wait',
    };
    battle.units.push(unit);
    return unit;
  }

  function addCreature(battle, kind, hex, profile) {
    const count = battle.units.filter((u) => u.kind === kind).length + 1;
    return addUnit(battle, 'void', kind, `${B.KINDS[kind].name} ${count}`, hex, null, profile);
  }

  // Free hexes nearest to a hex, nearest first.
  function freeNear(battle, hex, count) {
    const { solid } = G.terrain(battle);
    const taken = new Set(battle.units.filter((u) => u.alive).map((u) => index.get(u.key)));
    return keys.map((_, i) => i).filter((i) => !solid[i] && !taken.has(i))
      .sort((a, b) => dist[hex * n + a] - dist[hex * n + b] || a - b).slice(0, count);
  }

  // Each wave resists one color and is weak to another.
  function randomProfile(battle) {
    const resist = pick(battle, COLORS);
    return { resist, weak: pick(battle, COLORS.filter((c) => c !== resist)) };
  }

  function spawnWave(battle) {
    const { waves } = B.SCENARIOS.find((s) => s.id === battle.scenario);
    const wave = waves[waves.length - battle.wavesLeft];
    const profile = randomProfile(battle);
    const portal = index.get(Object.keys(battle.tiles).find((k) => battle.tiles[k] === 'portal'));
    battle.wavesLeft--;
    return freeNear(battle, portal, wave.length).map((h, i) => addCreature(battle, wave[i], h, profile));
  }

  const validLoadout = (l) => Boolean(l) && Object.hasOwn(B.WEAPONS, l.weapon) && ['skill', 'damage', 'jacket'].every((s) => Object.hasOwn(VS.LENSES, l[s]));
  const sameBuild = (a, b) => ['weapon', 'skill', 'damage', 'jacket'].every((s) => a[s] === b[s]);

  // enemyLoadout is optional and only used by the duel. Unknown values fall back to defaults.
  B.create = ({ scenario = 'duel', seed = 1, loadout, enemyLoadout } = {}) => {
    const sc = B.SCENARIOS.find((s) => s.id === scenario) ?? B.SCENARIOS[0];
    const mine = validLoadout(loadout) ? loadout : sc.loadout;
    const battle = {
      seed, rng: core.hash(sc.mapOf ?? sc.id, seed), scenario: sc.id, turn: 1, status: 'planning', cols: R.cols, rows: R.rows,
      tiles: {}, controlled: 'h1', units: [], beacon: null, wavesLeft: 0, log: [], stats: {},
    };
    const mid = Math.floor(R.rows / 2);
    const names = ['Искра', 'Вереск', 'Ясень'];
    const team = [mine, ...sc.allies];
    if (sc.waves) {
      const beacon = at(3, mid);
      const portal = at(R.cols - 1, mid);
      const posts = [at(5, mid), at(4, mid - 2), at(4, mid + 2)];
      buildMap(battle, [beacon, portal, ...posts], false);
      battle.tiles[keys[portal]] = 'portal';
      battle.beacon = { key: keys[beacon], hp: R.beaconHp, maxHp: R.beaconHp };
      team.forEach((l, i) => addUnit(battle, 'hero', 'hero', names[i], posts[i], l));
      battle.wavesLeft = sc.waves.length;
      spawnWave(battle);
    } else if (sc.enemies[0] === 'hero') {
      const [a, b] = [at(1, mid), at(R.cols - 2, mid)];
      buildMap(battle, [a, b], true);
      // The seed picks the rival; only an exact copy of the player's build is replaced by the next preset.
      let i = Math.floor(rand(battle) * B.PRESETS.length);
      if (sameBuild(B.PRESETS[i], mine)) i = (i + 1) % B.PRESETS.length;
      const rival = validLoadout(enemyLoadout) ? enemyLoadout : B.PRESETS[i];
      addUnit(battle, 'hero', 'hero', names[0], a, mine);
      addUnit(battle, 'void', 'hero', 'Соперник', b, rival);
    } else {
      const posts = [at(1, mid), at(1, mid - 2), at(1, mid + 2)];
      const lair = [at(9, mid - 1), at(9, mid + 1), at(9, mid + 3), at(11, mid - 2), at(11, mid + 2), at(10, mid)];
      buildMap(battle, [...posts, ...lair], false);
      team.forEach((l, i) => addUnit(battle, 'hero', 'hero', names[i], posts[i], l));
      sc.enemies.forEach((kind, i) => addCreature(battle, kind, lair[i], sc.profile));
    }
    planBots(battle);
    return battle;
  };

  // --- Results --------------------------------------------------------------

  B.summary = (battle) => {
    const turns = battle.log.length;
    const heroes = battle.units.filter((u) => u.team === 'hero');
    const foes = battle.units.filter((u) => u.team === 'void');
    const deadHeroes = heroes.filter((u) => !u.alive).length;
    const deadFoes = foes.filter((u) => !u.alive).length;
    const { beacon } = battle;
    const headline = {
      planning: 'Бой продолжается',
      won: beacon ? 'Победа: маяк устоял' : 'Победа',
      lost: beacon && beacon.hp <= 0 ? 'Поражение: маяк погас' : 'Поражение: все герои погибли',
      draw: heroes.some((u) => u.alive) ? 'Ничья: время вышло' : 'Ничья: погибли все',
    }[battle.status];
    const damage = battle.units.map((u) => {
      const { dealt = 0, taken = 0, wasted = 0, overkill = 0, opportunity = 0 } = battle.stats[u.id] ?? {};
      return { unit: u.id, dealt, taken, wasted, overkill, opportunity };
    });
    const total = (field) => heroes.reduce((s, u) => s + (battle.stats[u.id]?.[field] ?? 0), 0);
    const share = (x) => Math.round((100 * x) / Math.max(1, total('dealt')));
    const reasons = [`Ходов: ${turns}. Врагов побеждено: ${deadFoes} из ${foes.length}, своих потеряно: ${deadHeroes} из ${heroes.length}`];
    if (beacon) reasons.push(`У маяка осталось ${beacon.hp} из ${beacon.maxHp}, волн ещё в портале: ${battle.wavesLeft}`);
    if (total('dealt')) reasons.push(`Ваша сторона нанесла ${total('dealt')} урона и получила ${total('taken')}`);
    if (total('weak')) reasons.push(`Удары по слабости дали ${share(total('weak'))}% урона`);
    if (share(total('resisted')) >= 25) reasons.push(`${share(total('resisted'))}% урона прошло через сопротивление: такой цвет линзы урона здесь невыгоден`);
    if (total('back')) reasons.push(`Удары в спину дали ${share(total('back'))}% урона`);
    if (total('opportunity')) reasons.push(`Удары вслед отходящим врагам дали ${total('opportunity')} урона`);
    const far = total('wasted') - total('walled') - total('late');
    if (far) reasons.push(`Мимо ушло ${far} урона: цель была слишком далеко или не на прямой`);
    if (total('walled')) reasons.push(`Мимо ушло ${total('walled')} урона: цель была за стеной`);
    if (total('late')) reasons.push(`Пропало ${total('late')} урона: цель погибла раньше удара`);
    if (total('overkill')) reasons.push(`Лишний урон по добитым целям: ${total('overkill')}`);
    if (total('stuns') || total('slows')) reasons.push(`Контроль сработал: оглушений ${total('stuns')}, замедлений ${total('slows')}`);
    if (total('healed')) reasons.push(`Лечение вернуло ${total('healed')} здоровья`);
    if (reasons.length < 2) reasons.push('Никто не нанёс урона');
    return { headline, reasons, damage };
  };

  B.autoplay = (options) => {
    const battle = B.create(options);
    const hero = battle.units[0];
    while (battle.status === 'planning') {
      if (hero.alive) assign(hero, B.botPlan(battle, hero.id));
      B.resolve(battle);
    }
    return { status: battle.status, turns: battle.log.length, heroHp: hero.hp };
  };
})();
