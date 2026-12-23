// Battle bots. A bot enumerates short plans (walk, strike, fall back, guard, heal) and scores
// them against a guess of where enemies will be. It sees only the state at the start of the
// turn and the plans of allied BOTS, never the plan of the player or of the other team.
// Its randomness depends on seed, turn and unit id, so planning never shifts battle.rng.
(() => {
  const VS = (globalThis.VoidSim ??= {});
  const B = (VS.battle ??= {});
  const R = B.RULES;
  const G = B.geo;
  const { n, keys, index, next, dist, dir: dirTo, rear } = G;
  const T1 = R.slots + 1;

  const W = {
    noise: 0.1, // relative spread of tie-breaks
    haste: 0.12, // how fast an archer loses patience when they do not come
    stand: 7, // distance an archer keeps from those who can rush
    room: 1, // how much it wants free space around when a rush would close it anyway
    chase: 0.96, // confidence kept per hex a rush has to cover
    whim: 6, // absolute spread: plans this close count as equal
    caution: 0.7, // how much a hero minds expected damage
    creatureCaution: 0.25,
    gnaw: 0.8, // how much creatures prefer the beacon to a hero
    camp: 0.5, // the same for archers
    lure: 0.05, // the same for melee as an archer sees it
    hold: 0.15, // how often a hero is expected to keep its distance
    trust: 0.6, // how much of the damage planned by allies is expected to land
    death: 20, // price of a plan that enemies in reach could punish with death
    temper: 2.5, // how different fighters are
    trade: 0.15, // worth of a blow that would only take both down
    dare: 1.3, // nerve from which the bot trades anyway
    armor: 0.75, // worth of a point of shield
    later: 20, // damage expected next turn, which the shield still covers
    swing: 5, // a blow must promise at least this much, otherwise cover is better
    kill: 14,
    charge: 2.5, // the same for melee
    approach: 1, // price of each step short of a useful distance
    stun: 11,
    slow: 7,
    turned: 0.6, // how much the danger of a blow in the back counts
    toll: 0.8, // how much a blow for leaving contact counts
    beaconGuard: 2.5, // price of each step away from the beacon beyond its yard
  };

  // Ways to hold a blow back: one slot, two on guard, three or four.
  const HOLDS = [1, 3, 4].map((k) => Array.from({ length: k }, () => ({ type: 'wait' })));
  HOLDS.push([{ type: 'guard' }]);

  const NOTHING = { v: 0, action: null };
  const reachOf = (u) => B.core.weaponOf(u).range;
  const threatOf = (u) => {
    const w = B.core.weaponOf(u);
    return w.damage * (B.core.effect(u, 'rage') ? R.rageDealt : 1);
  };

  // Steps to the nearest source over enterable hexes; units do not block.
  function flood(terrain, sources) {
    const d = new Uint8Array(n).fill(99);
    const queue = [];
    for (const s of sources) { d[s] = 0; queue.push(s); }
    for (let i = 0; i < queue.length; i++) {
      for (let k = 0; k < 6; k++) {
        const x = next[queue[i] * 6 + k];
        if (x >= 0 && d[x] === 99 && !terrain.solid[x]) { d[x] = d[queue[i]] + 1; queue.push(x); }
      }
    }
    return d;
  }

  // Steps between any two hexes, computed per source on demand and kept with the terrain.
  const fields = new WeakMap();
  function field(terrain, source) {
    let all = fields.get(terrain);
    if (!all) fields.set(terrain, (all = []));
    return (all[source] ??= flood(terrain, [source]));
  }

  // Probability of an enemy standing on each hex at each slot: p[slot * n + hex].
  function predict(terrain, foe, targets, last, beacon, hold) {
    const p = new Float32Array(T1 * n);
    const at = index.get(foe.key);
    const kind = B.KINDS[foe.kind];
    const reach = reachOf(foe);
    const stunned = B.core.effect(foe, 'stun')?.slots ?? 0;
    const pace = kind.run + (B.core.effect(foe, 'slow') ? R.slowExtra : 0);
    const melee = reach <= 2;
    const toTarget = flood(terrain, targets);
    // The likely walk: straight to its nearest target until it is in reach.
    const walk = [at];
    while (walk.length < 11 && toTarget[walk.at(-1)] > (melee ? reach : 4) && toTarget[walk.at(-1)] < 99) {
      const h = walk.at(-1);
      let best = -1;
      for (let k = 0; k < 6; k++) { const x = next[h * 6 + k]; if (x >= 0 && toTarget[x] < toTarget[h]) { best = x; break; } }
      if (best < 0) break;
      walk.push(best);
    }
    const around = (h) => {
      const list = [];
      for (let k = 0; k < 6; k++) { const x = next[h * 6 + k]; if (x >= 0 && !terrain.solid[x]) list.push(x); }
      return list;
    };
    const near = around(at);
    // Archers under pressure step away from the closest enemy, the rest shuffle anywhere.
    const press = Math.min(...targets.map((x) => dist[at * n + x]));
    const drift = near.map((x) => (melee || press > 3 ? 1 : 1 + 2 * Math.max(0, Math.min(...targets.map((y) => dist[x * n + y])) - press)));
    const pull = drift.reduce((a, b) => a + b, 0);
    const engaged = walk.length === 1;
    // Whoever held a hex all last turn will rather hold it again.
    const old = last?.before.find((u) => u.id === foe.id);
    const held = old?.key === foe.key;
    const gnawing = beacon >= 0 && dist[at * n + beacon] <= reach;
    for (let t = 1; t < T1; t++) {
      const time = Math.max(0, t - stunned);
      const row = t * n;
      // Units reposition early in the turn and then hold, hence the quick drop and the plateau.
      let stay = 1;
      if (time > 0) {
        if (gnawing) stay = 0.92;
        else if (kind.step > 2 && engaged) stay = 0.9;
        else if (engaged || held) stay = Math.max(engaged ? 0.52 : 0.4, 1 - 0.16 * time);
        else stay = Math.max(!foe.loadout ? 0.12 : melee ? hold : W.camp, 1 - 0.3 * time);
      }
      p[row + at] += stay;
      let rest = 1 - stay;
      if (!engaged && rest > 0) {
        const steps = Math.min(walk.length - 1, Math.floor(time / pace));
        p[row + walk[steps]] += rest * 0.5;
        if (steps > 0) p[row + walk[steps - 1]] += rest * 0.15;
        const ring = around(walk[steps]);
        for (const x of ring) p[row + x] += (rest * 0.25) / ring.length;
        rest *= 0.1;
      }
      near.forEach((x, i) => { p[row + x] += (rest * drift[i]) / pull; });
    }
    return { foe, p, at, engaged, spots: [...new Set([at, ...walk, ...near])] };
  }

  // What a whole team knows this turn; computed once for all its bots.
  function brief(battle, team) {
    const terrain = G.terrain(battle);
    const units = B.core.inOrder(battle.units);
    const mates = units.filter((u) => u.alive && u.team === team);
    const foes = units.filter((u) => u.alive && u.team !== team);
    const beacon = battle.beacon ? index.get(battle.beacon.key) : -1;
    const targets = mates.map((u) => index.get(u.key));
    if (beacon >= 0 && team === 'hero') targets.push(beacon);
    const guess = (hold) => foes.map((f) => predict(terrain, f, targets, battle.log.at(-1), team === 'hero' ? beacon : -1, hold));
    const marks = guess(W.hold);
    // Melee fighters do come to an archer; it need not walk toward them to get its shots.
    const lured = mates.some((u) => B.core.weaponOf(u).ranged) ? guess(W.lure) : null;
    if (beacon >= 0 && team === 'void') {
      const p = new Float32Array(T1 * n);
      for (let t = 0; t < T1; t++) p[t * n + beacon] = 1;
      for (const list of [marks, lured]) list?.push({ foe: null, p, at: beacon, engaged: true, spots: [beacon] });
    }
    return { battle, terrain, mates, foes, beacon, marks, lured, goal: flood(terrain, marks.map((m) => m.at)), reserved: new Map(), tracks: [], claimed: new Map() };
  }

  // Expected damage for ending the turn on a hex, open and guarded.
  function dangerAt(info, unit, h) {
    const home = index.get(unit.key);
    let open = 0;
    let guarded = 0;
    for (const { foe, at } of info.marks) {
      if (!foe) continue;
      const w = B.core.weaponOf(foe);
      const kind = B.KINDS[foe.kind];
      const d = dist[at * n + h];
      let hits;
      if (w.ranged) {
        if (d <= w.range && info.terrain.sees(at, h)) hits = 1.5;
        else hits = d <= w.range + 2 ? 0.6 : 0;
      } else {
        const steps = Math.floor((R.slots - w.cost) / kind.step);
        if (d <= w.range) hits = 1.6;
        // A rush lengthens the reach, and distance within it saves little.
        else if (w.rush) hits = d <= w.range + steps + 1 ? 1.5 - 0.12 * (d - w.range) : 0;
        else hits = d <= w.range + steps ? 1.1 - 0.12 * (d - w.range) : 0;
      }
      if (hits <= 0) continue;
      // Blows follow the unit. Only leaving reach or sight saves, and melee foes must keep up.
      const x = threatOf(foe) * hits * 0.6 * (h === home || w.ranged || w.rush ? 1 : 0.85);
      open += x;
      guarded += x * (w.ranged && B.core.behindCover(info.terrain, h, at) ? R.guardCover : R.guard);
    }
    const share = info.mates.length > 1 ? 0.65 : 1;
    return [open * share, guarded * share];
  }

  function think(info, unit) {
    const { battle, terrain, beacon } = info;
    const weapon = B.core.weaponOf(unit);
    const marks = weapon.ranged ? info.lured : info.marks;
    const kind = B.KINDS[unit.kind];
    const gear = unit.loadout;
    const color = B.core.colorOf(unit);
    const rng = { rng: B.core.hash(battle.seed, battle.turn, unit.id) };
    const jitter = () => 1 + (B.rand(rng) - 0.5) * 2 * W.noise;
    const home = index.get(unit.key);
    const budget = R.slots - (B.core.effect(unit, 'stun')?.slots ?? 0);
    const slow = B.core.effect(unit, 'slow') ? R.slowExtra : 0;
    const health = unit.hp / unit.maxHp;
    // Nerve differs from turn to turn, and patience runs out: mirror fights must not lock up.
    // Temper stays for the whole battle: some fighters press on, others heal and guard early.
    const temper = (gear ? B.rand({ rng: B.core.hash(battle.seed, 'temper', unit.id) }) - 0.5 : 0) * 2 * W.temper;
    const nerve = 0.5 + 1.1 * B.rand(rng);
    const caution = (gear ? W.caution : W.creatureCaution) * (1.6 - 0.8 * health) * nerve * 2 ** temper * Math.max(0.15, 1 - battle.turn / 18);
    // Fighters who can rush come by themselves, so archers let them walk under fire.
    const hunted = marks.some(({ foe }) => foe && B.core.weaponOf(foe).rush);
    const ideal = weapon.ranged ? (hunted ? W.stand : 4) : weapon.range;
    const raged = B.core.effect(unit, 'rage') ? R.rageDealt : 1;

    // --- Where the unit can get. Other units block unless an allied bot is leaving.
    const block = new Uint8Array(n);
    for (const u of battle.units) if (u.alive && u !== unit && !info.reserved.has(u.id)) block[index.get(u.key)] = 1;
    for (const h of info.reserved.values()) block[h] = 1;
    // A hex where it bounced last turn is usually given up, or both sides would clash there forever.
    for (const e of battle.log.at(-1)?.events ?? []) {
      if (e.type === 'bounce' && e.unit === unit.id && B.rand(rng) < 0.6) block[index.get(e.to)] = 1;
    }
    const t0 = R.slots - budget;
    // Ways to walk. Running leaves the unit open to blows.
    const gaits = [{ type: 'step', cost: kind.step + slow, risk: 0 }];
    if (kind.run < kind.step) gaits.push({ type: 'run', cost: kind.run + slow, risk: gear ? 0.16 : 0.08 });
    // Melee enemies in contact strike whoever walks away; the careful step avoids it.
    const wardens = marks.filter(({ foe, at }) => foe && !B.core.weaponOf(foe).ranged && !B.core.effect(foe, 'stun') && dist[at * n + home] === 1);
    const toll = (h) => {
      let sum = 0;
      for (const { foe, at } of wardens) if (dist[at * n + h] > 1) sum += threatOf(foe) * R.opportunity;
      return sum && sum * W.toll * (unit.hp + unit.shield <= sum ? 2.5 : 1);
    };
    if (wardens.length) gaits.push({ type: 'retreat', cost: R.cost.retreat + slow, risk: 0 });
    // Paths avoid allied bots by time as well: two units must not enter one hex or swap.
    for (const g of gaits) {
      // One careful step, a short walk, or a run of any length: longer walks are never worth it.
      const far = g.type === 'retreat' ? 1 : g.type === 'step' && gaits[1]?.type === 'run' ? 3 : 99;
      const hops = new Int8Array(n).fill(-1);
      const parent = new Int16Array(n).fill(-1);
      const list = [home];
      hops[home] = 0;
      for (let i = 0; i < list.length; i++) {
        const h = list[i];
        if (hops[h] >= far) break;
        const t = t0 + (hops[h] + 1) * g.cost;
        if (t > R.slots) continue;
        const first = Math.floor(B.rand(rng) * 6);
        for (let j = 0; j < 6; j++) {
          const x = next[h * 6 + ((first + j) % 6)];
          if (x < 0 || hops[x] >= 0 || terrain.solid[x] || block[x]) continue;
          if (info.tracks.some((o) => o[t] === x || (o[t - 1] === x && o[t] === h))) continue;
          hops[x] = hops[h] + 1; parent[x] = h; list.push(x);
        }
      }
      Object.assign(g, { hops, parent, list });
    }
    // Standing in the way of an ally who comes through later.
    const inWay = (h, t) => { for (const o of info.tracks) for (let i = t + 1; i < T1; i++) if (o[i] === h) return 6; return 0; };

    // --- Value of a strike from a hex at a slot, cached.
    const worth = marks.map(({ foe }) => {
      if (!foe) return { base: weapon.damage * 0.9, hp: battle.beacon.hp, pull: W.gnaw };
      const tint = color && color === foe.weak ? R.weak : color && color === foe.resist ? R.resist : 1;
      let pull = 1 + 0.35 * (1 - foe.hp / foe.maxHp);
      if (beacon >= 0 && unit.team === 'hero' && dist[index.get(foe.key) * n + beacon] <= 3) pull *= 1.5;
      // Allies already plan to hurt it: what is left is worth less than a fresh enemy.
      const left = foe.hp + foe.shield - (info.claimed.get(foe.id) ?? 0) * W.trust;
      if (left <= 0) pull *= 0.3;
      return { base: weapon.damage * tint, hp: Math.max(1, left), pull };
    });
    // Worth of hitting mark i from a hex, before the chance of doing so.
    function gainOf(i, from, h, t, mode, power) {
      const m = marks[i];
      const w = worth[i];
      let x = w.base * power;
      if (!m.foe) return Math.min(x, w.hp) * w.pull;
      if (h === m.at && rear[m.at * n + from] & (1 << m.foe.facing)) x *= 1 + (R.back - 1) * 0.7;
      if (mode !== 'violet' && B.core.effect(m.foe, 'guard')) x *= 0.85;
      let gain = Math.min(x, w.hp) * w.pull;
      if (x >= w.hp) gain += W.kill * (1.3 - 0.06 * t);
      else if (mode === 'yellow') gain += W.stun * (threatOf(m.foe) / 16);
      else if (mode === 'blue') gain += W.slow * (reachOf(m.foe) > 2 ? 0.6 : 1.2);
      return gain;
    }
    // Everybody else who may happen to stand in the struck area.
    function splash(skip, area, from, t, mode, power) {
      let sum = 0;
      for (let i = 0; i < marks.length; i++) if (i !== skip) for (const h of area) {
        const p = marks[i].p[t * n + h];
        if (p > 0.02) sum += p * gainOf(i, from, h, t, mode, power);
      }
      return sum;
    }
    const memo = new Map();
    // Best order of a kind: { v, action }. The chance to hit is the chance that the target
    // stands in reach and in sight at the slot of the blow, wherever that is.
    // The distance check comes first: it is cheap and settles most cases.
    const reaches = (mode, from, h) => dist[from * n + h] <= weapon.range + (mode === 'violet' ? 1 : 0) && !B.core.strikeProblem(terrain, weapon, mode, from, h);
    // No enemy is ever expected near this hex, so there is nothing to evaluate.
    const calmHexes = new Map();
    const quiet = (h) => {
      let x = calmHexes.get(h);
      if (x === undefined) calmHexes.set(h, (x = !marks.some((m) => m.spots.some((s) => dist[s * n + h] <= weapon.range + 1))));
      return x;
    };
    // `skip` is a mark that earlier blows of the plan should have finished.
    function strike(type, from, t, skip = -1) {
      if (quiet(from)) return NOTHING;
      const id = ((from * T1 + t) * 2 + (type === 'attack' ? 0 : 1)) * 32 + skip + 1;
      let best = memo.get(id);
      if (best) return best;
      best = { v: 0, action: null };
      const mode = type === 'skill' ? gear.skill : 'attack';
      const power = (type === 'skill' ? R.skillPower[mode] : 1) * raged;
      if (B.core.isSweep(weapon, mode)) {
        const v = splash(-1, B.core.area(terrain, weapon, mode, from), from, t, mode, power) - W.swing;
        if (v > 0) best = { v, action: { type } };
      } else {
        const wide = marks.length > 1 && (weapon.shape !== 'shot' || mode === 'red');
        for (let i = 0; i < marks.length; i++) {
          if (i === skip) continue;
          const m = marks[i];
          let v = -W.swing;
          for (const h of m.spots) {
            const p = m.p[t * n + h];
            if (p <= 0.02 || !reaches(mode, from, h)) continue;
            v += p * gainOf(i, from, h, t, mode, power);
            if (wide) v += p * splash(i, B.core.area(terrain, weapon, mode, from, h), from, t, mode, power);
          }
          if (v > best.v) best = { v, mark: i, action: { type, target: m.foe ? m.foe.id : 'beacon' } };
        }
      }
      memo.set(id, best);
      return best;
    }

    // Where a rush from a hex would end if the enemy stays.
    const crowd = new Set();
    block.forEach((x, h) => { if (x) crowd.add(h); });
    const landings = new Map();
    function landing(from, i) {
      const known = landings.get(i * n + from);
      if (known !== undefined) return known;
      let h = from;
      for (let k = 0; k < R.rushHexes; k++) {
        const x = B.core.rushStep(terrain, weapon, false, h, marks[i].at, crowd);
        if (x === null || x < 0) break;
        h = x;
      }
      landings.set(i * n + from, h);
      return h;
    }
    // Best blow at mark i beside a rush started before slot `since`: it reaches everything
    // that is no farther than the hexes of the rush and the slots passed.
    const pursuit = new Map();
    const hunter = (i, land, since) => (type, from, t) => {
      const id = ((((i * n + from) * T1 + since) * T1 + t) * 2) + (type === 'skill' ? 1 : 0);
      let best = pursuit.get(id);
      if (best) return best;
      const m = marks[i];
      const mode = type === 'skill' ? gear.skill : 'attack';
      const sweep = B.core.isSweep(weapon, mode);
      const power = (type === 'skill' ? R.skillPower[mode] : 1) * raged;
      const budget = Math.min(R.rushHexes, t - since);
      let v = -W.swing;
      for (const h of m.spots) {
        const p = m.p[t * n + h];
        if (p <= 0.02) continue;
        const ready = sweep ? dist[from * n + h] === 1 : reaches(mode, from, h);
        const need = ready ? 0 : Math.max(1, field(terrain, h)[from] - (sweep ? 1 : weapon.range + (mode === 'violet' ? 1 : 0)));
        if (need <= budget) v += p * W.chase ** need * gainOf(i, land, h, t, mode, power);
      }
      best = v > 0 ? { v, mark: i, action: sweep ? { type } : { type, target: m.foe.id } } : { v: 0, action: null };
      pursuit.set(id, best);
      return best;
    };

    // --- Value of standing somewhere at the end of the turn.
    const places = new Map();
    function place(h) {
      let x = places.get(h);
      if (x) return x;
      const [open, guarded] = dangerAt(info, unit, h);
      const fear = (d) => caution * d + (gear && d > unit.hp ? 14 : 0);
      let v = -(weapon.ranged ? W.approach : W.charge) * (weapon.ranged && hunted ? Math.min(1, (battle.turn - 1) * W.haste) : 1) * Math.max(0, info.goal[h] - ideal) * (health < 0.35 && unit.healLeft ? 0.3 : 1);
      if (weapon.ranged && info.goal[h] < 3) v -= (hunted ? W.room : 3) * (3 - info.goal[h]);
      if (weapon.ranged && info.goal[h] <= weapon.range && !marks.some((m) => dist[h * n + m.at] <= weapon.range && terrain.sees(h, m.at))) v -= 4;
      if (beacon >= 0 && unit.team === 'hero') v -= W.beaconGuard * Math.max(0, dist[h * n + beacon] - 3);
      for (const other of info.mates) {
        if (other === unit) continue;
        const o = info.reserved.get(other.id) ?? index.get(other.key);
        if (dist[o * n + h] === 1) v -= 1; // room to swing and to step aside
      }
      x = { v: v - fear(open), shelter: fear(open) - fear(guarded), open };
      places.set(h, x);
      return x;
    }

    // Blows to expect on a hex if every enemy who can reach it strikes without pause:
    // damage per slot. Running away does not help against those who are as fast.
    const storms = new Map();
    function storm(h) {
      let x = storms.get(h);
      if (x) return x;
      x = new Float32Array(T1);
      for (const { foe, at } of marks) {
        if (!foe) continue;
        const w = B.core.weaponOf(foe);
        const gap = dist[at * n + h] - w.range;
        if (w.ranged && (gap > 0 || !terrain.sees(at, h))) continue;
        const late = B.core.effect(foe, 'stun')?.slots ?? 0;
        // It runs first and covers the last hexes by a rush during the wind-up.
        const close = Math.max(0, Math.min(gap, w.rush ? R.rushHexes : 0));
        const walk = Math.max(0, gap - close) * (B.KINDS[foe.kind].run + (B.core.effect(foe, 'slow') ? R.slowExtra : 0));
        for (let t = late + walk + Math.max(w.cost, close); t < T1; t += w.cost) x[t] += threatOf(foe);
      }
      storms.set(h, x);
      return x;
    }
    // Slot in which that would kill the unit, given the heals and the guard of a plan.
    const dooms = new Map();
    function doom(h, { heals = 0, guard = 15, shield = 0 }) {
      const id = ((heals * 16 + guard) * 2 + (shield ? 1 : 0)) * 128 + h;
      let end = dooms.get(id);
      if (end === undefined) dooms.set(id, (end = fall(h, heals, guard, shield)));
      return end;
    }
    function fall(h, heals, guard, shield) {
      const blows = storm(h);
      let hp = unit.hp;
      let soak = unit.shield + shield;
      for (let t = 1; t < T1; t++) {
        if (heals & (1 << t)) hp = Math.min(unit.maxHp, hp + R.heal);
        if (!blows[t]) continue;
        const x = blows[t] * (t >= guard && t < guard + 4 ? R.guard : 1);
        const soaked = Math.min(soak, x);
        soak -= soaked;
        hp -= x - soaked;
        if (Math.round(hp) <= 0) return t;
      }
      return 99;
    }

    // --- Search.
    let best = null;
    const offer = (v, build) => {
      const score = v + Math.abs(v) * (jitter() - 1) + B.rand(rng) * W.whim;
      if (!best || score > best.score) best = { score, build };
    };
    const useful = { skill: gear && unit.cooldowns.skill === 0, heal: unit.healLeft > 0 };
    const healWorth = (health < 0.35 ? 1.5 : health < 0.6 ? 0.95 : 0.35) * 1.6 ** temper;

    // Extends a chain of strikes and heals on one hex, offering every length. The state keeps
    // the value, the actions, what the target `mark` has already been dealt, heals and guard.
    // With `hunt` the blows come beside a rush that ends on the hex `land`.
    const { cost: blow } = weapon;
    function chain(h, t, limit, state, finish) {
      finish(state, t);
      if (state.acts.length >= 3) return;
      const k = (state.boost ?? 1) * 0.92 ** state.acts.length;
      if (t + blow <= limit) extend(h, t + blow, limit, state, finish, 'attack', k);
      if (useful.skill && !state.skill && t + R.cost.skill <= limit) extend(h, t + R.cost.skill, limit, state, finish, 'skill', k);
      if (useful.heal && state.healed < unit.healLeft && t + R.cost.heal <= limit) {
        const amount = Math.min(R.heal, unit.maxHp - unit.hp - state.healed, unit.healLeft - state.healed);
        if (amount <= 0) return;
        const end = t + R.cost.heal;
        const next = { ...state, v: state.v + amount * healWorth, acts: [...state.acts, { type: 'heal' }], healed: state.healed + amount, heals: (state.heals ?? 0) | (1 << end) };
        chain(h, end, limit, next, finish);
      }
    }
    function extend(h, end, limit, state, finish, type, k) {
      const { spent = 0, mark: old, land = h } = state;
      // If the plan should have finished its target already, look for another one.
      const s = old !== undefined && spent >= worth[old].hp ? strike(type, land, end, old) : (state.hunt ?? strike)(type, h, end);
      if (s.v <= 0) return;
      let v = s.v * k;
      if (gear) {
        // May be dead before the blow lands, or fall together with the enemy.
        const last = doom(land, state);
        if (end > last) v *= 0.25;
        else if (end === last) v *= nerve > W.dare ? 0.7 : W.trade;
      }
      const next = { ...state, v: state.v + v, acts: [...state.acts, s.action], skill: state.skill || type === 'skill' };
      if (s.mark !== undefined) {
        next.spent = (s.mark === old ? spent : 0) + worth[s.mark].base * raged;
        next.mark = s.mark;
      }
      chain(h, end, limit, next, finish);
    }

    const path = (h, { type, parent }) => {
      const acts = [];
      for (let x = h; x !== home; x = parent[x]) acts.push({ type, to: keys[x] });
      return acts.reverse();
    };
    // Walking away also shows the back to those who follow.
    const fee = (h, gait) => {
      let sum = gait.type === 'retreat' ? 0 : toll(h);
      if (h === home || !gait.parent) return sum;
      const facing = dirTo[gait.parent[h] * n + h];
      for (const { foe, at } of marks) {
        if (foe && B.core.weaponOf(foe).rush && at !== h && dist[at * n + home] <= 3 && rear[h * n + at] & (1 << facing)) sum += threatOf(foe) * (R.back - 1) * W.turned;
      }
      return sum;
    };
    const grave = (h, st) => (gear && doom(h, st) < 99 ? W.death * Math.min(1, nerve) * 2 ** temper : 0);
    // Ends a plan on hex h: guards with spare slots when it helps.
    const settle = (h, v, t, build, running) => {
      const spot = place(h);
      let total = v + spot.v - (running ? spot.open * running : 0);
      let guard = false;
      if (R.slots - t >= R.cost.guard) {
        const gain = spot.shelter * (0.35 + 0.06 * (R.slots - t));
        if (gain > 0.3) { total += gain; guard = true; }
      }
      offer(total, () => [...build(), ...(guard ? [{ type: 'guard' }] : [])]);
    };

    // The jacket lens opens the turn when its benefit beats two slots of work.
    const starts = [{ t: R.slots - budget, v: 0, boost: 1, acts: [] }];
    const jacket = gear && unit.cooldowns.jacket === 0 ? gear.jacket : null;
    const here = dangerAt(info, unit, home)[0];
    const lead = starts[0].t + R.cost.jacket;
    if (jacket === 'red') starts.push({ t: lead, v: here > 0 ? 9 - 0.2 * here * caution : -6, boost: R.rageDealt, acts: [{ type: 'jacket' }] });
    if (jacket === 'blue') starts.push({ t: lead, v: Math.min(R.shield, here * 1.1 + W.later) * W.armor - 2, boost: 1, shield: R.shield, acts: [{ type: 'jacket' }] });
    if (jacket === 'yellow') {
      const risky = info.foes.some((f) => f.loadout && (f.loadout.skill === 'yellow' || f.loadout.skill === 'blue') && f.cooldowns.skill <= 1 && dist[index.get(f.key) * n + home] <= reachOf(f) + 3);
      starts.push({ t: lead, v: (slow ? 8 : 0) + (risky ? 13 : -4), boost: 1, acts: [{ type: 'jacket' }] });
    }

    // Only the closest enemies are worth a rush.
    const prey = marks.map((_, i) => i).filter((i) => marks[i].foe).sort((a, b) => field(terrain, marks[a].at)[home] - field(terrain, marks[b].at)[home] || a - b).slice(0, 3);
    for (const s0 of starts) {
      if (s0.t > R.slots) continue;
      const base = { v: s0.v, acts: s0.acts.length ? [] : [], skill: false, healed: 0, boost: s0.boost, shield: s0.shield ?? 0 };
      // Walk, then act.
      for (const gait of gaits) for (const h of gait.list) {
        if (h === home && gait.type !== 'step') continue;
        const t = s0.t + gait.hops[h] * gait.cost;
        if (t > R.slots) continue;
        const jam = inWay(h, t) + fee(h, gait);
        const risk = h === home ? 0 : gait.risk;
        chain(h, t, R.slots, base, (st, end) => settle(h, st.v - jam - grave(h, st) - (risk && st.acts.length ? place(h).open * risk * 0.5 : 0), end,
          () => [...s0.acts, ...path(h, gait), ...st.acts], st.acts.length ? 0 : risk));
        // Hold the blow until the target comes close, on guard if there is time for it.
        if (gait.hops[h] > 1 || quiet(h)) continue;
        for (const hold of HOLDS) {
          const from = t + hold.length * R.cost[hold[0].type];
          if (from + weapon.cost > R.slots) continue;
          const calm = hold[0].type === 'guard' ? place(h).shelter * 0.2 : 0;
          chain(h, from, R.slots, hold[0].type === 'guard' ? { ...base, guard: from } : base, (st, end) => {
            if (st.acts.length) settle(h, st.v + calm - jam - grave(h, st) - risk * place(h).open * 0.5, end, () => [...s0.acts, ...path(h, gait), ...hold, ...st.acts], 0);
          });
        }
      }
      // Rush at one enemy while striking, after a walk if it is far away.
      if (weapon.rush && !(slow && !(s0.acts.length && jacket === 'yellow')) && s0.t < R.slots) for (const i of prey) {
        const m = marks[i];
        const far = field(terrain, m.at);
        for (const gait of gaits) for (const h of gait.list) {
          if (gait.type === 'retreat' || (h === home ? gait.type === 'run' : far[h] >= far[home] || far[h] > weapon.range + R.rushHexes + 1)) continue;
          const t = s0.t + gait.hops[h] * gait.cost;
          if (t + weapon.cost > R.slots) continue;
          const land = landing(h, i);
          const loss = inWay(land, t) + fee(land, gait) + (h === home ? 0 : gait.risk * place(h).open * 0.5);
          for (const hold of h === home ? [[], ...HOLDS] : [[]]) {
            if (hold[0]?.type === 'guard') continue;
            chain(h, t + hold.length, R.slots, { ...base, land, hunt: hunter(i, land, t) }, (st, end) => {
              if (!st.acts.length) return;
              offer(st.v + place(land).v - loss - grave(land, st), () => [...s0.acts, ...path(h, gait), { type: 'rush', target: m.foe.id }, ...hold, ...st.acts]);
            });
          }
        }
      }
      // Act once, then leave.
      chain(home, s0.t, R.slots - 1, base, (st, end) => {
        if (st.acts.length !== 1) return;
        for (const gait of gaits) for (const h of gait.list) {
          const t = end + gait.hops[h] * gait.cost;
          if (h === home || t > R.slots || gait.hops[h] > 4) continue;
          settle(h, st.v - fee(h, gait), t, () => [...s0.acts, ...st.acts, ...path(h, gait)], gait.risk);
          // Sidestep between two strikes.
          if (gait.hops[h] > 1 || t + 3 > R.slots) continue;
          chain(h, t, R.slots, { ...st, acts: [] }, (after, last) => {
            if (after.acts.length === 1) settle(h, after.v - fee(h, gait), last, () => [...s0.acts, ...st.acts, ...path(h, gait), ...after.acts], 0);
          });
        }
      });
    }
    // Dash in and strike, or strike and dash out.
    if (jacket === 'violet') {
      const base = { v: -5, acts: [], skill: false, healed: 0 };
      const landings = [];
      for (let h = 0; h < n; h++) if (h !== home && dist[home * n + h] <= R.dash && dist[home * n + h] > 1 && !terrain.solid[h] && !block[h]) landings.push(h);
      const leap = (h) => ({ type: 'jacket', to: keys[h] });
      if (t0 + R.cost.jacket <= R.slots) for (const h of landings) chain(h, t0 + R.cost.jacket, R.slots, base, (st, end) => settle(h, st.v - toll(h), end, () => [leap(h), ...st.acts], 0));
      chain(home, t0, R.slots - R.cost.jacket, base, (st, end) => {
        if (st.acts.length) for (const h of landings) settle(h, st.v - toll(h), end + R.cost.jacket, () => [...st.acts, leap(h)], 0);
      });
    }
    return best ? best.build() : [];
  }

  // Remembers an allied plan so that the next bots keep clear of it.
  function reserve(info, unit, plan) {
    const { steps, end } = B.preview(info.battle, unit.id, plan);
    const track = new Int16Array(T1).fill(index.get(unit.key));
    for (const s of steps) if (s.action.type !== 'rush') track.fill(index.get(s.at), s.endSlot);
    if (end) track[R.slots] = index.get(end);
    info.reserved.set(unit.id, track[R.slots]);
    info.tracks.push(track);
    for (const a of plan) if (a.target && ['attack', 'skill'].includes(a.type)) {
      const foe = info.foes.find((f) => f.id === a.target);
      const color = B.core.colorOf(unit);
      const tint = !foe || !color ? 1 : color === foe.weak ? R.weak : color === foe.resist ? R.resist : 1;
      info.claimed.set(a.target, (info.claimed.get(a.target) ?? 0) + B.core.weaponOf(unit).damage * tint);
    }
  }

  // Empty plans read as doing nothing, so a bot always says something.
  const speak = (plan) => (plan.length ? plan : [{ type: 'wait' }]);

  B.ai = {
    W,
    planTeam(battle, units, assign) {
      if (!units.length) return;
      const info = brief(battle, units[0].team);
      for (const unit of units) {
        const plan = speak(think(info, unit));
        reserve(info, unit, plan);
        assign(unit, plan);
      }
    },
  };

  // The plan a bot would make for this unit now; changes nothing.
  B.botPlan = (battle, unitId) => {
    const unit = battle.units.find((u) => u.id === unitId);
    if (!unit || !unit.alive) return [];
    const info = brief(battle, unit.team);
    // Allied bots have announced their plans; the player and the enemy have not.
    if (unit.team === 'hero') {
      for (const u of info.mates) if (u !== unit && u.id !== battle.controlled) reserve(info, u, u.plan);
    }
    return speak(think(info, unit));
  };
})();
