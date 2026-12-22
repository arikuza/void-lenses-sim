// World state, tick and director actions. DOM-free and deterministic:
// a world is plain JSON data, all randomness comes from world.rng.
(() => {
  const VS = (globalThis.VoidSim ??= {});
  const TPD = 10; // ticks per day

  const T = {
    weakenedBelow: 25,
    recoveredAbove: 40,
    stages: [15, 45, 75],
    cutOff: 10,
    beacon: 4,
    supplyOffset: 6, // most that supplies can give per day
    workOffset: 7, // most that workers can give per day
    originFloor: 5,
    statLimit: 600,
    statStep: 5,
    chronicleLimit: 2000,
    historyLimit: 200,
    holdTicks: 100, // bots do not relink a portal the director closed this recently
    maxBots: 2000,
    maxSupplies: 1000,
  };

  VS.LENSES = {
    red: { name: 'Красная', color: '#e0614f' },
    yellow: { name: 'Жёлтая', color: '#e8bd4e' },
    blue: { name: 'Синяя', color: '#5b93df' },
    violet: { name: 'Фиолетовая', color: '#a277dc' },
  };

  VS.BIOMES = {
    ember: { name: 'Пепельные земли', color: '#b5553c' },
    steppe: { name: 'Золотая степь', color: '#c2a04c' },
    marsh: { name: 'Туманные топи', color: '#55806b' },
    frost: { name: 'Ледяные поля', color: '#86abc4' },
    grove: { name: 'Светлая роща', color: '#6c9c50' },
    crystal: { name: 'Кристальные пики', color: '#8f79bd' },
  };

  VS.ROLES = {
    scout: { name: 'Разведчик', color: '#6fd0c4' },
    builder: { name: 'Строитель', color: '#f0b45a' },
    supplier: { name: 'Снабженец', color: '#a8cf6b' },
    defender: { name: 'Защитник', color: '#ea7f74' },
  };

  VS.PARAMS = {
    upkeep: { name: 'Цена удержания', hint: 'Сколько устойчивости гекс теряет за день. Дикие земли теряют вдвое меньше.', min: 0, max: 15, step: 0.5, value: 6 },
    distancePenalty: { name: 'Штраф за удалённость', hint: 'Дополнительная потеря устойчивости в день за каждый шаг от ближайшего города.', min: 0, max: 6, step: 0.25, value: 2 },
    growthAppetite: { name: 'Тяга к открытиям', hint: 'Как охотно боты открывают новые земли. При нуле не открывают совсем.', min: 0, max: 3, step: 0.1, value: 1 },
    botSpeed: { name: 'Скорость ботов', hint: 'Сколько гексов бот проходит за день.', min: 0.5, max: 8, step: 0.5, value: 3 },
    invasionRate: { name: 'Частота вторжений', hint: 'Как быстро копится давление на неактивных порталах. При нуле вторжения вызывает только режиссёр.', min: 0, max: 5, step: 0.1, value: 1 },
    invasionStrength: { name: 'Сила вторжений', hint: 'Множитель силы каждого нового вторжения.', min: 0.2, max: 5, step: 0.1, value: 1 },
    autoFound: { name: 'Боты основывают города', hint: 'Если включено, боты сами основывают города на развитых дальних гексах. Если выключено, города основывает только режиссёр.', min: 0, max: 1, step: 1, value: 1 },
  };

  const ROLE_SHARE = { scout: 0.25, builder: 0.35, supplier: 0.25, defender: 0.15 };
  const STAGE_NAMES = ['дикая земля', 'лагерь', 'поселение', 'городок'];

  // Biome weights per lens; every biome keeps a small base chance.
  const LENS_WEIGHTS = {
    red: { ember: 6, steppe: 2, crystal: 1 },
    yellow: { steppe: 6, grove: 2, ember: 1 },
    blue: { frost: 5, marsh: 3, grove: 1 },
    violet: { crystal: 5, marsh: 3, frost: 1 },
  };

  VS.biomeOdds = (lensA, lensB) => {
    const ids = Object.keys(VS.BIOMES);
    const weights = ids.map((id) => 0.5 + ((LENS_WEIGHTS[lensA][id] ?? 0) + (LENS_WEIGHTS[lensB][id] ?? 0)));
    const sum = weights.reduce((a, b) => a + b, 0);
    return ids.map((biome, i) => ({ biome, p: weights[i] / sum })).sort((a, b) => b.p - a.p);
  };

  const core = (VS.core = { T });

  // --- Randomness and ids -------------------------------------------------

  // mulberry32 over world.rng.
  core.rand = (world) => {
    world.rng = (world.rng + 0x6d2b79f5) | 0;
    let t = world.rng;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  core.pickWeighted = (world, weights) => {
    let sum = 0;
    for (const w of weights) sum += w;
    let x = core.rand(world) * sum;
    let last = 0;
    for (let i = 0; i < weights.length; i++) {
      if (weights[i] <= 0) continue;
      last = i;
      x -= weights[i];
      if (x < 0) return i;
    }
    return last;
  };

  core.nextId = (world) => world.nextId++;

  function hashSeed(seed) {
    let h = 2166136261;
    for (const ch of String(seed)) h = Math.imul(h ^ ch.codePointAt(0), 16777619);
    return h | 0;
  }

  // --- Lookups ------------------------------------------------------------

  core.known = (world, key) => typeof key === 'string' && Object.hasOwn(world.hexes, key);
  core.alive = (world, key) => core.known(world, key) && world.hexes[key].status !== 'ruins';
  core.joined = (world, a, b) => world.edges[VS.edgeKey(a, b)]?.active === true;
  core.livingHexes = (world) => Object.values(world.hexes).filter((h) => h.status !== 'ruins');
  core.developmentCap = (centerDist) => (centerDist === 0 ? 100 : centerDist === 1 ? 80 : centerDist === 2 ? 60 : 44);

  core.centerDistance = (world, key) => {
    const { q, r } = VS.parse(key);
    let best = Infinity;
    for (const k in world.hexes) {
      const h = world.hexes[k];
      if (h.center && h.status !== 'ruins') best = Math.min(best, VS.axialDistance(q, r, h.q, h.r));
    }
    return best;
  };

  core.nearestCenter = (world, key) => {
    const { q, r } = VS.parse(key);
    let best = world.origin;
    let top = Infinity;
    for (const h of core.livingHexes(world)) {
      if (!h.center) continue;
      const d = VS.axialDistance(q, r, h.q, h.r);
      if (d < top) { top = d; best = h.key; }
    }
    return best;
  };

  // Derived graph data. Never stored in the world: it is a pure function of the world.
  // Every change of hexes, portals or centers must call touch() to drop it.
  const cache = new WeakMap();
  core.touch = (world) => { cache.delete(world); };

  core.topo = (world) => {
    let topo = cache.get(world);
    if (topo) return topo;
    const hexes = core.livingHexes(world);
    const keys = hexes.map((h) => h.key);
    const index = new Map(keys.map((k, i) => [k, i]));
    const adj = keys.map(() => []);
    const closedEdges = keys.map(() => []);
    for (const edge of Object.values(world.edges)) {
      const a = index.get(edge.a);
      const b = index.get(edge.b);
      if (edge.active) { adj[a].push(b); adj[b].push(a); continue; }
      if (a !== undefined) closedEdges[a].push(edge);
      if (b !== undefined) closedEdges[b].push(edge);
    }
    const centers = hexes.filter((h) => h.center);
    const centerDist = hexes.map((h) => {
      let best = Infinity;
      for (const c of centers) best = Math.min(best, VS.axialDistance(h.q, h.r, c.q, c.r));
      return best;
    });
    topo = { hexes, keys, index, adj, closedEdges, centers, centerDist, openSides: closedEdges.map((e) => e.length), dist: new Map() };
    cache.set(world, topo);
    core.measure(world);
    return topo;
  };

  // Refreshes the values that change every tick without changing the graph.
  core.measure = (world) => {
    const topo = core.topo(world);
    topo.avgStability = topo.hexes.reduce((s, h) => s + h.stability, 0) / topo.hexes.length;
    topo.weakened = topo.hexes.filter((h) => h.status === 'weakened').length;
    topo.pressure = topo.closedEdges.map((edges) => edges.reduce((m, e) => Math.max(m, e.pressure), 0));
  };

  // Steps through active portals from a hex to every living hex, -1 when unreachable.
  core.distancesFrom = (world, key) => {
    const topo = core.topo(world);
    let dist = topo.dist.get(key);
    if (dist) return dist;
    dist = new Int16Array(topo.keys.length).fill(-1);
    const start = topo.index.get(key);
    const queue = [start];
    dist[start] = 0;
    for (let i = 0; i < queue.length; i++) {
      for (const n of topo.adj[queue[i]]) if (dist[n] < 0) { dist[n] = dist[queue[i]] + 1; queue.push(n); }
    }
    topo.dist.set(key, dist);
    return dist;
  };

  core.nextHop = (world, from, goal) => {
    const topo = core.topo(world);
    const dist = core.distancesFrom(world, goal);
    const i = topo.index.get(from);
    if (dist[i] <= 0) return null;
    for (const n of topo.adj[i]) if (dist[n] === dist[i] - 1) return topo.keys[n];
    return null;
  };

  core.findPath = (world, from, goal) => {
    if (!core.alive(world, goal)) return null;
    const topo = core.topo(world);
    if (core.distancesFrom(world, goal)[topo.index.get(from)] < 0) return null;
    const path = [from];
    while (path.at(-1) !== goal) path.push(core.nextHop(world, path.at(-1), goal));
    return path;
  };

  core.connectedSet = (world) => {
    const topo = core.topo(world);
    const dist = core.distancesFrom(world, world.origin);
    return new Set(topo.keys.filter((_, i) => dist[i] >= 0));
  };

  VS.connected = (world) => {
    core.touch(world); // callers outside the tick may have changed the world
    return core.connectedSet(world);
  };

  VS.landRole = (world, key) => {
    if (!core.known(world, key)) return 'void';
    if (!core.alive(world, key)) return 'ruins';
    return ['city', 'suburb', 'free'][core.centerDistance(world, key)] ?? 'wild';
  };

  VS.perimeter = (world) => {
    let sides = 0;
    for (const h of core.livingHexes(world)) {
      for (let d = 0; d < 6; d++) if (!core.alive(world, VS.neighbor(h.key, d))) sides++;
    }
    return sides;
  };

  // --- Chronicle ----------------------------------------------------------

  // True only while a director action is being applied (never between calls).
  let directing = false;

  // The event goes to the world chronicle once and to the history of its hex;
  // a portal event names the hex on the other side in otherKey and is kept there too.
  core.log = (world, type, key, text, otherKey = null) => {
    const event = { id: core.nextId(world), tick: world.tick, type, key, text };
    if (directing || type === 'director') event.byDirector = true;
    world.chronicle.push(event);
    if (world.chronicle.length > T.chronicleLimit) world.chronicle.splice(0, world.chronicle.length - T.chronicleLimit);
    for (const k of [key, otherKey]) {
      if (k === null) continue;
      const { history } = world.hexes[k];
      history.push(event);
      if (history.length > T.historyLimit) history.splice(0, history.length - T.historyLimit);
    }
    return event;
  };

  // --- Structure changes --------------------------------------------------

  const NAME_A = ['Свет', 'Тихо', 'Ясно', 'Сумер', 'Звон', 'Мгло', 'Рос', 'Верес', 'Огне', 'Лун', 'Кам', 'Ветро', 'Зар', 'Тумано', 'Искро', 'Север'];
  const NAME_B = ['град', 'дол', 'бор', 'мыс', 'брод', 'вал', 'яр', 'лог', 'стан', 'холм', 'плёс', 'кряж', 'рог', 'лес'];

  function makeName(world) {
    const used = new Set(Object.values(world.hexes).map((h) => h.name));
    const pick = (list) => list[Math.floor(core.rand(world) * list.length)];
    const base = pick(NAME_A) + pick(NAME_B);
    let name = base;
    for (let n = 2; used.has(name); n++) name = `${base}-${n}`;
    return name;
  }

  function addEdges(world, key) {
    for (let d = 0; d < 6; d++) {
      const other = VS.neighbor(key, d);
      world.edges[VS.edgeKey(key, other)] ??= { a: key, b: other, active: false, pressure: Math.floor(core.rand(world) * 40) };
    }
  }

  core.stageOf = (development) => T.stages.filter((s) => development >= s).length;

  core.addHex = (world, key, biome, lenses) => {
    const { q, r } = VS.parse(key);
    const hex = {
      key, q, r, name: makeName(world), biome, lenses, status: 'stable', center: false, beacon: false,
      stability: 50, development: 0, voidInfluence: 50, supplies: 0, stage: 0, causes: [],
      openedTick: world.tick, closedTick: null, timesOpened: 1, history: [],
    };
    world.hexes[key] = hex;
    addEdges(world, key);
    core.touch(world);
    return hex;
  };

  function reopenHex(world, hex) {
    Object.assign(hex, {
      status: 'stable', stability: 40, voidInfluence: 70, development: hex.development / 2, supplies: 0,
      openedTick: world.tick, closedTick: null, timesOpened: hex.timesOpened + 1,
    });
    hex.stage = core.stageOf(hex.development);
    addEdges(world, hex.key);
    core.touch(world);
  }

  core.openPortal = (world, key, dir, lensA, lensB, byDirector) => {
    const other = VS.neighbor(key, dir);
    const source = world.hexes[key];
    const who = byDirector ? 'Режиссёр: ' : '';
    let type = 'link';
    if (!core.known(world, other)) {
      const odds = VS.biomeOdds(lensA, lensB);
      const biome = odds[core.pickWeighted(world, odds.map((o) => o.p))].biome;
      core.addHex(world, other, biome, [lensA, lensB]);
      type = 'open';
    } else if (!core.alive(world, other)) {
      reopenHex(world, world.hexes[other]);
      type = 'reopen';
    }
    const edge = world.edges[VS.edgeKey(key, other)];
    edge.active = true;
    edge.pressure = 0;
    delete edge.heldUntil;
    core.touch(world);
    const { name, biome } = world.hexes[other];
    if (type === 'open') core.log(world, type, other, `${who}открыт гекс «${name}» (${VS.BIOMES[biome].name}) из гекса «${source.name}»`, key);
    else if (type === 'reopen') core.log(world, type, other, `${who}вновь открыты руины «${name}» из гекса «${source.name}»`, key);
    else core.log(world, type, other, `${who}портал связал «${source.name}» и «${name}»`, key);
  };

  function repair(world) {
    core.touch(world);
    VS.invasions.repair(world);
    VS.bots.repair(world);
  }

  function closeHex(world, hex) {
    const worst = hex.causes.reduce((a, c) => (c.delta < (a?.delta ?? 0) ? c : a), null);
    const extra = world.invasions.some((i) => i.at === hex.key && i.phase === 'omen') ? '. Предвестие вторжения рассеялось' : '';
    Object.assign(hex, {
      status: 'ruins', center: false, beacon: false, stability: 0, supplies: 0, causes: [], closedTick: world.tick,
    });
    for (let d = 0; d < 6; d++) {
      const other = VS.neighbor(hex.key, d);
      const edgeKey = VS.edgeKey(hex.key, other);
      if (!core.alive(world, other)) { delete world.edges[edgeKey]; continue; }
      const edge = world.edges[edgeKey];
      if (edge.active) { edge.active = false; edge.pressure = 0; }
    }
    core.log(world, 'close', hex.key, `Гекс «${hex.name}» закрылся и стал руинами${worst ? `. Главная причина: ${worst.label.toLowerCase()}` : ''}${extra}`);
    repair(world);
  }

  core.foundCity = (world, key, byDirector) => {
    const hex = world.hexes[key];
    hex.center = true;
    hex.beacon = true;
    core.touch(world);
    core.log(world, 'found', key, byDirector ? `Режиссёр: основан город в гексе «${hex.name}»` : `Жители основали город в гексе «${hex.name}»`);
  };

  // --- Creation -----------------------------------------------------------

  function addBot(world, role, at) {
    // goal, wait and cargo are engine internals on top of the public bot shape.
    world.bots.push({ id: core.nextId(world), role, at, to: null, progress: 0, task: 'Осматривается', goal: null, wait: 0, cargo: 0 });
  }

  function splitBots(total) {
    const roles = Object.keys(ROLE_SHARE);
    const counts = Object.fromEntries(roles.map((r) => [r, Math.floor(total * ROLE_SHARE[r])]));
    let left = total - roles.reduce((s, r) => s + counts[r], 0);
    const byRest = [...roles].sort((a, b) => ((total * ROLE_SHARE[b]) % 1) - ((total * ROLE_SHARE[a]) % 1));
    for (const r of byRest) if (left-- > 0) counts[r]++;
    return counts;
  }

  VS.createWorld = ({ seed = 1, bots = 40, params = {} } = {}) => {
    const world = {
      seed, rng: hashSeed(seed), tick: 0,
      params: Object.fromEntries(Object.entries(VS.PARAMS).map(([id, p]) => [id, params[id] ?? p.value])),
      origin: '0,0', hexes: {}, edges: {}, bots: [], invasions: [], chronicle: [], stats: [], statStep: T.statStep, scheduled: [], nextId: 1,
    };
    const origin = core.addHex(world, world.origin, 'grove', null);
    Object.assign(origin, { center: true, beacon: true, stability: 90, development: 30, stage: 1, voidInfluence: 10, supplies: 60 });
    core.log(world, 'found', world.origin, `Зажжён первый маяк: гекс «${origin.name}» стал Истоком мира`);
    const counts = typeof bots === 'number' ? splitBots(bots) : bots;
    for (const role of Object.keys(VS.ROLES)) for (let i = 0; i < (counts[role] ?? 0); i++) addBot(world, role, world.origin);
    pushStat(world);
    return world;
  };

  // --- Tick ---------------------------------------------------------------

  core.makeStat = (world) => {
    const hexes = core.livingHexes(world);
    const sum = (f) => hexes.reduce((s, h) => s + f(h), 0);
    return {
      tick: world.tick, bots: world.bots.length, hexes: hexes.length,
      weakened: hexes.filter((h) => h.status === 'weakened').length,
      ruins: Object.keys(world.hexes).length - hexes.length,
      avgStability: sum((h) => h.stability) / hexes.length,
      development: sum((h) => h.development), invasions: world.invasions.length,
    };
  };

  function pushStat(world) {
    world.stats.push(core.makeStat(world));
    if (world.stats.length > T.statLimit) {
      world.statStep *= 2;
      world.stats = world.stats.filter((s) => s.tick % world.statStep === 0);
    }
  }

  // Diminishing returns: the first worker matters most.
  const workBonus = (n) => T.workOffset * (1 - 0.55 ** n);
  const supplyBonus = (supplies) => (T.supplyOffset * supplies) / (supplies + 6);

  function updateHexes(world, damage) {
    const { upkeep, distancePenalty } = world.params;
    const topo = core.topo(world);
    const connected = core.connectedSet(world);
    const crew = {};
    for (const bot of world.bots) {
      if (bot.to !== null) continue;
      (crew[bot.at] ??= { scout: 0, builder: 0, supplier: 0, defender: 0 })[bot.role]++;
    }
    const litCenters = topo.centers.filter((c) => c.beacon);

    topo.keys.forEach((key, i) => {
      const hex = world.hexes[key];
      const here = crew[key];
      const dist = topo.centerDist[i];
      const workers = here ? here.builder + here.scout : 0;
      const lit = litCenters.some((c) => VS.axialDistance(c.q, c.r, hex.q, hex.r) <= 1);
      const causes = [];
      const add = (label, delta) => { if (Math.abs(delta) > 1e-9) causes.push({ label, delta }); };

      add(dist >= 3 ? 'Удержание дикой земли' : 'Удержание гекса', -(dist >= 3 ? upkeep / 2 : upkeep));
      add(`Удалённость от города (${dist})`, -distancePenalty * dist);
      if (!connected.has(key)) add('Отрезан от Истока', -T.cutOff);
      if (hex.voidInfluence > 40) add('Влияние Пустоты', -(hex.voidInfluence - 40) / 20);
      if (damage[key]) add(damage[key].label, damage[key].delta);
      if (lit) add('Свет маяка', T.beacon);
      add('Обжитость', hex.development * 0.025);
      const fed = supplyBonus(hex.supplies);
      add('Припасы', fed);
      add(`Работа жителей (${workers})`, workBonus(workers));

      let trend = causes.reduce((s, c) => s + c.delta, 0);
      const floor = key === world.origin ? T.originFloor : 0;
      const next = Math.min(100, Math.max(floor, hex.stability + trend / TPD));
      const actual = (next - hex.stability) * TPD;
      if (Math.abs(actual - trend) > 1e-9) {
        add(next === 100 ? 'Предел устойчивости' : floor ? 'Исток не гаснет' : 'Связь оборвалась', actual - trend);
        trend = actual;
      }
      hex.causes = causes;
      hex.stability = next;

      // Supplies: cities produce while inhabited, the origin always does.
      hex.supplies = Math.max(0, hex.supplies - (fed * 0.6) / TPD);
      if (hex.center && (here || key === world.origin) && hex.supplies < 150) {
        hex.supplies += (22 + 0.45 * hex.development) / TPD;
      }

      // Development grows by builders' work and decays only when nobody is here.
      if (here?.builder) {
        const cap = core.developmentCap(dist);
        const room = Math.max(0, 1 - hex.development / cap);
        const calm = hex.status === 'stable' ? 1 : 0.3;
        hex.development += (6 * (1 - 0.6 ** here.builder) * room * calm * (1 - hex.voidInfluence / 200)) / TPD;
      } else if (!here) {
        hex.development = Math.max(0, hex.development - 0.4 / TPD);
      }

      // Void drifts to a level set by the surroundings; people and light push it back.
      const base = Math.min(100, 15 + 7 * dist + 5 * topo.openSides[i]);
      const push = (here ? 5 * (1 - 0.6 ** here.defender) + 1.5 : 0) + (lit ? 2 : 0);
      hex.voidInfluence = Math.min(100, Math.max(0, hex.voidInfluence + ((base - hex.voidInfluence) * 0.06 - push) / TPD));

      if (hex.status === 'stable' && hex.stability < T.weakenedBelow) {
        hex.status = 'weakened';
        core.log(world, 'weakened', key, `Гекс «${hex.name}» ослаб: связь с миром держится слабо`);
      } else if (hex.status === 'weakened' && hex.stability > T.recoveredAbove) {
        hex.status = 'stable';
        core.log(world, 'recovered', key, `Гекс «${hex.name}» восстановился`);
      }
      const stage = core.stageOf(hex.development);
      // A small margin stops the stage from flickering around its threshold.
      if (stage > hex.stage || (stage < hex.stage && hex.development < T.stages[hex.stage - 1] - 3)) {
        core.log(world, 'stage', key, `Гекс «${hex.name}»: ${stage > hex.stage ? 'вырос до стадии' : 'откатился до стадии'} «${STAGE_NAMES[stage]}»`);
        hex.stage = stage;
      }
    });
    for (const key of topo.keys) {
      if (key !== world.origin && world.hexes[key].stability <= 0) closeHex(world, world.hexes[key]);
    }
  }

  VS.tick = (world) => {
    world.tick++;
    if (world.scheduled.length) {
      const due = world.scheduled.filter((s) => s.tick <= world.tick);
      world.scheduled = world.scheduled.filter((s) => s.tick > world.tick);
      for (const s of due) VS.actions[s.action](world, ...s.args);
    }
    for (const edges of core.topo(world).closedEdges) {
      for (const edge of edges) if (edge.heldUntil <= world.tick) delete edge.heldUntil;
    }
    VS.invasions.buildPressure(world);
    updateHexes(world, VS.invasions.step(world));
    core.measure(world);
    VS.bots.step(world);
    if (world.tick % world.statStep === 0) pushStat(world);
  };

  // --- Director actions ---------------------------------------------------

  const OK = { ok: true };
  const no = (reason) => ({ ok: false, reason });
  const needLiving = (world, key) => {
    if (!core.known(world, key)) return no('Здесь Пустота: гекс ещё не открыт');
    return core.alive(world, key) ? null : no('Этот гекс закрыт и лежит в руинах');
  };
  const needSide = (world, key, dir) => needLiving(world, key)
    ?? (Number.isInteger(dir) && dir >= 0 && dir < 6 ? null : no('Нет такого направления портала'));
  const active = (world, key, dir) => core.joined(world, key, VS.neighbor(key, dir));
  const director = (world, key, text) => core.log(world, 'director', key, `Режиссёр: ${text}`);

  // Each action is a pure check plus an effect that runs only after the check passes.
  const defs = {
    openPortal: {
      check(world, key, dir, lensA, lensB) {
        const bad = needSide(world, key, dir);
        if (bad) return bad;
        if (active(world, key, dir)) return no('Портал в эту сторону уже открыт');
        // Lenses matter only when unknown land is opened.
        if (!core.known(world, VS.neighbor(key, dir)) && !(Object.hasOwn(VS.LENSES, lensA) && Object.hasOwn(VS.LENSES, lensB))) return no('Выберите две линзы');
        return OK;
      },
      apply: (world, key, dir, lensA, lensB) => core.openPortal(world, key, dir, lensA, lensB, true),
    },
    closePortal: {
      check: (world, key, dir) => needSide(world, key, dir) ?? (active(world, key, dir) ? OK : no('Портал в эту сторону и так закрыт')),
      apply(world, key, dir) {
        const other = VS.neighbor(key, dir);
        Object.assign(world.edges[VS.edgeKey(key, other)], { active: false, pressure: 0, heldUntil: world.tick + T.holdTicks });
        core.log(world, 'unlink', key, `Режиссёр: закрыт портал между «${world.hexes[key].name}» и «${world.hexes[other].name}»`, other);
        repair(world);
      },
    },
    foundCity: {
      check(world, key) {
        const bad = needLiving(world, key);
        if (bad) return bad;
        if (world.hexes[key].center) return no('Здесь уже есть город');
        const d = core.centerDistance(world, key);
        return d >= 4 ? OK : no(`Слишком близко к другому городу: ${d} из 4 нужных шагов`);
      },
      apply: (world, key) => core.foundCity(world, key, true),
    },
    dissolveCity: {
      check(world, key) {
        const bad = needLiving(world, key);
        if (bad) return bad;
        if (!world.hexes[key].center) return no('Здесь нет города');
        return key === world.origin ? no('Исток нельзя распустить') : OK;
      },
      apply(world, key) {
        Object.assign(world.hexes[key], { center: false, beacon: false });
        core.touch(world);
        core.log(world, 'dissolve', key, `Режиссёр: город в гексе «${world.hexes[key].name}» распущен`);
      },
    },
    triggerInvasion: {
      check(world, key, dir) {
        const bad = needSide(world, key, dir);
        if (bad) return bad;
        if (active(world, key, dir)) return no('Вторжение приходит только из неактивного портала');
        return world.invasions.length >= 50 ? no('Вторжений уже слишком много') : OK;
      },
      apply(world, key, dir) {
        director(world, key, `вызвано вторжение у гекса «${world.hexes[key].name}»`);
        VS.invasions.spawn(world, VS.edgeKey(key, VS.neighbor(key, dir)), key);
      },
    },
    setBeacon: {
      check(world, key, on) {
        const bad = needLiving(world, key);
        if (bad) return bad;
        if (!world.hexes[key].center) return no('Маяк бывает только в центре города');
        if (typeof on !== 'boolean') return no('Укажите, зажечь маяк или погасить');
        return world.hexes[key].beacon === on ? no(on ? 'Маяк уже горит' : 'Маяк уже погашен') : OK;
      },
      apply(world, key, on) {
        world.hexes[key].beacon = on;
        director(world, key, `маяк в гексе «${world.hexes[key].name}» ${on ? 'зажжён' : 'погашен'}`);
      },
    },
    giveSupplies: {
      check(world, key, amount) {
        const bad = needLiving(world, key);
        if (bad) return bad;
        if (!Number.isFinite(amount) || amount <= 0) return no('Количество припасов должно быть больше нуля');
        return world.hexes[key].supplies + amount > T.maxSupplies ? no(`Склад не вместит столько: предел ${T.maxSupplies}`) : OK;
      },
      apply(world, key, amount) {
        world.hexes[key].supplies += amount;
        director(world, key, `припасы +${amount} в гекс «${world.hexes[key].name}»`);
      },
    },
    addBots: {
      check(world, role, count, key = world.origin) {
        if (!Object.hasOwn(VS.ROLES, role ?? '')) return no('Неизвестная роль бота');
        if (!Number.isInteger(count) || count <= 0) return no('Число ботов должно быть целым и больше нуля');
        if (world.bots.length + count > T.maxBots) return no(`Слишком много ботов: предел ${T.maxBots}`);
        return needLiving(world, key) ?? OK;
      },
      apply(world, role, count, key = world.origin) {
        for (let i = 0; i < count; i++) addBot(world, role, key);
        director(world, key, `прибыли боты (${VS.ROLES[role].name.toLowerCase()}): ${count}`);
      },
    },
    removeBots: {
      check(world, fraction) {
        if (!Number.isFinite(fraction) || fraction <= 0 || fraction > 1) return no('Доля ботов должна быть больше 0 и не больше 1');
        return world.bots.length ? OK : no('В мире не осталось ботов');
      },
      apply(world, fraction) {
        const count = Math.max(1, Math.round(world.bots.length * fraction));
        for (let i = 0; i < count; i++) world.bots.splice(Math.floor(core.rand(world) * world.bots.length), 1);
        director(world, null, `мир покинули боты: ${count}, осталось ${world.bots.length}`);
      },
    },
    setParam: {
      check(world, id, value) {
        if (!Object.hasOwn(VS.PARAMS, id ?? '')) return no('Неизвестная настройка');
        const p = VS.PARAMS[id];
        if (!Number.isFinite(value) || value < p.min || value > p.max) return no(`Допустимы значения от ${p.min} до ${p.max}`);
        return id === 'autoFound' && !Number.isInteger(value) ? no('Допустимы только 0 или 1') : OK;
      },
      apply(world, id, value) {
        world.params[id] = value;
        const prefix = `настройка «${VS.PARAMS[id].name}» = `;
        // Dragging a slider within one tick leaves one entry, not dozens; its new id tells the UI.
        const last = world.chronicle.at(-1);
        if (last?.tick === world.tick && last.text.startsWith(`Режиссёр: ${prefix}`)) world.chronicle.pop();
        director(world, null, prefix + value);
      },
    },
  };

  VS.can = (world, name, ...args) => (Object.hasOwn(defs, name ?? '') ? { ...defs[name].check(world, ...args) } : no('Неизвестное действие'));

  VS.actions = Object.fromEntries(Object.entries(defs).map(([name, def]) => [name, (world, ...args) => {
    core.touch(world);
    const result = def.check(world, ...args);
    if (result.ok) {
      directing = true;
      try { def.apply(world, ...args); } finally { directing = false; }
    }
    return { ...result };
  }]));
})();
