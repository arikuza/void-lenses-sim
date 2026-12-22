const test = require('node:test');
const assert = require('node:assert/strict');
const { VS, living, run, clone, quiet, must, open, line, assertSound } = require('./support/load.js');

const spread = (w, stability = 100) => { for (const h of living(w)) h.stability = stability; };
const events = (w, type) => w.chronicle.filter((e) => e.type === type);

test('determinism, and a JSON copy continues identically', () => {
  const a = VS.createWorld({ seed: 77, bots: 60 });
  const b = VS.createWorld({ seed: 77, bots: 60 });
  run(a, 1000); run(b, 1000);
  assert.deepEqual(a, b);
  const c = clone(a);
  assert.deepEqual(c, a);
  must(VS.actions.removeBots(a, 0.3)); must(VS.actions.removeBots(c, 0.3));
  run(a, 700); run(c, 700);
  assert.deepEqual(c, a);
  assert.notDeepEqual(run(VS.createWorld({ seed: 78, bots: 60 }), 1000).hexes, run(VS.createWorld({ seed: 77, bots: 60 }), 1000).hexes);
});

test('founding: refused at distance 3, accepted at 4, even with closed portals', () => {
  const w = quiet();
  const keys = line(w, 5);
  const before = JSON.stringify(w);
  const no = VS.actions.foundCity(w, keys[3]);
  assert.equal(no.ok, false);
  assert.match(no.reason, /[а-я]/i);
  assert.equal(JSON.stringify(w), before);
  must(VS.actions.closePortal(w, keys[0], 0));
  assert.equal(VS.actions.foundCity(w, keys[3]).ok, false);
  assert.deepEqual(VS.actions.foundCity(w, keys[4]), { ok: true });
  assert.equal(w.hexes[keys[4]].center, true);
  assert.equal(w.hexes[keys[4]].beacon, true);
});

test('land roles follow the nearest living center', () => {
  const w = quiet();
  const k = line(w, 5);
  assert.deepEqual(k.map((x) => VS.landRole(w, x)), ['city', 'suburb', 'free', 'wild', 'wild']);
  assert.equal(VS.landRole(w, '9,9'), 'void');
  must(VS.actions.foundCity(w, k[4]));
  assert.deepEqual(k.map((x) => VS.landRole(w, x)), ['city', 'suburb', 'free', 'suburb', 'city']);
  must(VS.actions.dissolveCity(w, k[4]));
  assert.equal(VS.landRole(w, k[4]), 'wild');
});

test('opening toward an existing hex only links it', () => {
  const w = quiet();
  open(w, '0,0', 0); open(w, '0,0', 1);
  const a = VS.neighbor('0,0', 0); const b = VS.neighbor('0,0', 1);
  const dir = [0, 1, 2, 3, 4, 5].find((d) => VS.neighbor(a, d) === b);
  const { name, biome, lenses, timesOpened } = clone(w.hexes[b]);
  must(VS.actions.openPortal(w, a, dir, 'violet', 'violet'));
  const h = w.hexes[b];
  assert.deepEqual({ name: h.name, biome: h.biome, lenses: h.lenses, timesOpened: h.timesOpened }, { name, biome, lenses, timesOpened });
  assert.equal(w.edges[VS.edgeKey(a, b)].active, true);
  assert.equal(events(w, 'link').length, 1);
  assert.equal(VS.actions.openPortal(w, a, dir, 'red', 'red').ok, false);
});

test('ruins reopen with the same name, biome and history', () => {
  const w = quiet();
  const [, k] = line(w, 2);
  w.hexes[k].development = 40; w.hexes[k].stability = 0.01;
  VS.tick(w);
  const ruin = clone(w.hexes[k]);
  assert.equal(ruin.status, 'ruins');
  assert.equal(VS.landRole(w, k), 'ruins');
  open(w, '0,0', 0);
  const h = w.hexes[k];
  assert.equal(h.status, 'stable');
  assert.equal(h.name, ruin.name);
  assert.equal(h.biome, ruin.biome);
  assert.deepEqual(h.history.slice(0, ruin.history.length), ruin.history);
  assert.equal(h.history.at(-1).type, 'reopen');
  assert.equal(h.timesOpened, 2);
  assert.equal(h.stability, 40);
  assert.equal(h.voidInfluence, 70);
  assert.ok(Math.abs(h.development - ruin.development / 2) < 1e-9 && h.development > 15);
});

test('refused actions explain themselves in Russian and change nothing', () => {
  const w = quiet({ bots: 5 });
  const k = line(w, 3);
  open(w, '0,0', 3);
  const dead = VS.neighbor('0,0', 3);
  w.hexes[dead].stability = 0.01; VS.tick(w);
  assert.equal(w.hexes[dead].status, 'ruins');
  const badKeys = [undefined, null, 5, '9,9', 'constructor', '', dead];
  const badDirs = [undefined, -1, 6, 1.5, 'a', '0', NaN];
  const badNumbers = [undefined, NaN, Infinity, -1, 0, 'x', '5', null];
  const cases = [
    ...badKeys.flatMap((x) => [['openPortal', x, 0, 'red', 'red'], ['closePortal', x, 0], ['foundCity', x], ['dissolveCity', x], ['triggerInvasion', x, 0], ['setBeacon', x, true], ['giveSupplies', x, 10]]),
    ...badKeys.slice(1).map((x) => ['addBots', 'scout', 1, x]).filter((c) => c[3] !== null),
    ...badDirs.flatMap((d) => [['openPortal', '0,0', d, 'red', 'red'], ['closePortal', '0,0', d], ['triggerInvasion', '0,0', d]]),
    ...badNumbers.flatMap((n) => [['giveSupplies', '0,0', n], ['addBots', 'scout', n], ['removeBots', n]]),
    ['addBots', 'scout', 1.5], ['addBots', 'scout', 1e9], ['removeBots', 1.5],
    ['openPortal', '0,0', 0, 'red', 'red'], ['openPortal', '0,0', 1, 'green', 'red'], ['openPortal', '0,0', 1, 'red'], ['openPortal', '0,0', 1, 'constructor', 'red'],
    ['closePortal', '0,0', 1], ['triggerInvasion', '0,0', 0],
    ['foundCity', '0,0'], ['foundCity', k[2]], ['dissolveCity', '0,0'], ['dissolveCity', k[1]],
    ['setBeacon', '0,0', true], ['setBeacon', k[1], true], ['setBeacon', '0,0', undefined],
    ['addBots', 'wizard', 1], ['addBots', 'constructor', 1],
    ['setParam', 'nope', 1], ['setParam', 'constructor', 1], ['setParam', 'upkeep', NaN], ['setParam', 'upkeep', 1e9], ['setParam', 'upkeep', -1], ['setParam', 'upkeep', '6'], ['setParam', 'autoFound', 0.5],
  ];
  const before = JSON.stringify(w);
  for (const [name, ...args] of cases) {
    for (const r of [VS.can(w, name, ...args), VS.actions[name](w, ...args)]) {
      assert.equal(r.ok, false, `${name}(${args}) should be refused`);
      assert.match(r.reason, /[а-яё]/i);
    }
    assert.equal(JSON.stringify(w), before, `${name}(${args}) changed the world`);
  }
  for (const name of ['nope', 'constructor', undefined]) assert.match(VS.can(w, name).reason, /[а-яё]/i);
  const empty = quiet();
  assert.equal(VS.actions.removeBots(empty, 0.5).ok, false);
});

test('can() agrees with allowed actions and does not mutate', () => {
  const w = quiet({ bots: 10 });
  const k = line(w, 5);
  for (const [name, ...args] of [
    ['openPortal', '0,0', 1, 'red', 'violet'], ['closePortal', '0,0', 0], ['foundCity', k[4]], ['dissolveCity', k[4]],
    ['triggerInvasion', k[2], 1], ['setBeacon', '0,0', false], ['setBeacon', '0,0', true], ['giveSupplies', k[1], 25],
    ['addBots', 'defender', 3, k[1]], ['addBots', 'scout', 2], ['removeBots', 0.5], ['setParam', 'upkeep', 4], ['setParam', 'autoFound', 1],
  ]) {
    const before = JSON.stringify(w);
    assert.deepEqual(VS.can(w, name, ...args), { ok: true }, name);
    assert.equal(JSON.stringify(w), before);
    assert.deepEqual(VS.actions[name](w, ...args), { ok: true });
    assert.notEqual(JSON.stringify(w), before);
    assertSound(w);
  }
});

test('zero bots: only the origin survives 5000 ticks', () => {
  const w = run(VS.createWorld({ seed: 3, bots: 60 }), 1500);
  assert.ok(living(w).length > 3);
  must(VS.actions.removeBots(w, 1));
  assert.equal(w.bots.length, 0);
  for (let i = 0; i < 5000; i++) { VS.tick(w); if (i % 100 === 0) assertSound(w); }
  assert.deepEqual(living(w).map((h) => h.key), [w.origin]);
  assertSound(w);
});

test('closing a hex under a bot and an invasion leaves no dangling reference', () => {
  for (const phase of ['omen', 'march', 'siege', 'crossing']) {
    const w = quiet({ params: { botSpeed: 1 } });
    const k = line(w, 5);
    spread(w);
    w.hexes[k[4]].development = 100;
    for (const x of k) must(VS.actions.addBots(w, 'builder', 2, x));
    must(VS.actions.triggerInvasion(w, k[2], 1));
    const inv = w.invasions[0];
    inv.strength = inv.initial = 1000;
    inv.target = k[4]; inv.path = k.slice(2);
    const reached = () => (phase === 'crossing' ? inv.to !== null && inv.progress >= 0.6 : inv.phase === phase);
    for (let i = 0; i < 300 && !reached(); i++) VS.tick(w);
    assert.ok(w.invasions.includes(inv) && reached(), `reached ${phase}`);
    const victim = inv.at;
    const next = inv.to;
    assert.notEqual(victim, w.origin);
    w.hexes[victim].stability = 0.001; w.hexes[victim].voidInfluence = 100;
    must(VS.actions.setParam(w, 'upkeep', VS.PARAMS.upkeep.max));
    VS.tick(w);
    assert.equal(w.hexes[victim].status, 'ruins', phase);
    assertSound(w);
    if (phase === 'crossing') {
      assert.ok(w.invasions.includes(inv), 'past the middle it survives');
      assert.equal(inv.at, next);
    }
    for (let i = 0; i < 400; i++) { VS.tick(w); assertSound(w); }
    assert.equal(w.invasions.length, 0, 'invasion finished');
  }
});

test('closing a portal under a crossing invasion and bots reroutes them', () => {
  const w = quiet({ params: { botSpeed: 0.5 } });
  const k = line(w, 5);
  spread(w);
  w.hexes[k[4]].development = 100;
  must(VS.actions.addBots(w, 'builder', 1, k[1]));
  const [bot] = w.bots;
  must(VS.actions.triggerInvasion(w, k[1], 1));
  const inv = w.invasions[0];
  inv.target = k[4]; inv.path = k.slice(1); inv.strength = inv.initial = 500;
  while (!inv.to) { bot.goal = null; bot.wait = 0; VS.tick(w); bot.at = k[1]; bot.to = null; }
  bot.goal = k[4];
  VS.tick(w); VS.tick(w);
  assert.deepEqual([bot.at, bot.to, inv.at, inv.to], [k[1], k[2], k[1], k[2]]);
  assert.ok(bot.progress > 0 && inv.progress > 0);
  must(VS.actions.closePortal(w, k[1], 0));
  assert.deepEqual([bot.at, bot.to, bot.progress], [k[1], null, 0]);
  assert.deepEqual([inv.at, inv.progress], [k[1], 0]);
  assert.notEqual(inv.to, k[2]);
  assertSound(w);
  for (let i = 0; i < 300; i++) { VS.tick(w); assertSound(w); }
  assert.equal(w.invasions.length, 0);
});

test('strong defenders on the path stop an invasion before its target', () => {
  const w = quiet();
  const k = line(w, 5);
  spread(w);
  w.hexes[k[4]].development = 90;
  must(VS.actions.addBots(w, 'defender', 40, k[2]));
  must(VS.actions.triggerInvasion(w, k[1], 1));
  const inv = w.invasions[0];
  inv.target = k[4]; inv.path = k.slice(1);
  let hit = false;
  for (let i = 0; i < 200 && w.invasions.length; i++) {
    VS.tick(w);
    if (w.invasions.some((x) => x.at === k[4])) hit = true;
    assert.ok(!w.hexes[k[4]].causes.some((c) => /вторжени|осад/i.test(c.label)));
  }
  assert.equal(w.invasions.length, 0);
  assert.equal(hit, false);
  assert.equal(events(w, 'defended').length, 1);
  assert.equal(events(w, 'breach').length, 0);
  // Only ordinary idleness may touch the target, not combat damage.
  assert.ok(w.hexes[k[4]].development > 85);
});

test('an invasion reaches an inner hex whose six edges are all active', () => {
  const w = quiet();
  for (let d = 0; d < 6; d++) open(w, '0,0', d);
  open(w, VS.neighbor('0,0', 0), 0);
  spread(w);
  w.hexes['0,0'].development = 100;
  for (let d = 0; d < 6; d++) assert.equal(w.edges[VS.edgeKey('0,0', VS.neighbor('0,0', d))].active, true);
  const outer = VS.neighbor(VS.neighbor('0,0', 0), 0);
  for (let i = 0; i < 6 && !events(w, 'breach').some((e) => e.key === '0,0'); i++) {
    spread(w);
    must(VS.actions.triggerInvasion(w, outer, 0));
    w.invasions[0].strength = w.invasions[0].initial = 200;
    run(w, 120);
  }
  assert.ok(events(w, 'breach').some((e) => e.key === '0,0'));
  assert.ok(w.hexes['0,0'].development > 10, 'damage is partial');
});

test('an inactive edge between two living hexes spawns invasions by itself', () => {
  const w = quiet({ params: { invasionRate: 1 } });
  open(w, '0,0', 0); open(w, '0,0', 1);
  const inner = VS.edgeKey(VS.neighbor('0,0', 0), VS.neighbor('0,0', 1));
  assert.equal(w.edges[inner].active, false);
  let seen = false;
  for (let i = 0; i < 6000 && !seen; i++) {
    for (const [k, e] of Object.entries(w.edges)) if (k !== inner) e.pressure = 0;
    for (const h of living(w)) { h.stability = 90; }
    VS.tick(w);
    seen = w.invasions.some((x) => x.from === inner);
  }
  assert.ok(seen);
});

test('triggered invasions march when invasionRate is 0', () => {
  const w = quiet();
  line(w, 3);
  must(VS.actions.triggerInvasion(w, '0,0', 1));
  assert.equal(w.invasions[0].phase, 'omen');
  assert.equal(w.invasions[0].ticksLeft, 10);
  run(w, 11);
  assert.notEqual(w.invasions[0].phase, 'omen');
  run(w, 200);
  assert.equal(w.invasions.length, 0);
});

test('causes add up to the actual stability change', () => {
  const w = VS.createWorld({ seed: 5, bots: 60, params: { invasionRate: 3 } });
  for (let i = 0; i < 1500; i++) {
    const before = new Map(living(w).map((h) => [h.key, h.stability]));
    VS.tick(w);
    for (const h of living(w)) {
      if (!before.has(h.key) || h.openedTick === w.tick) continue;
      const sum = h.causes.reduce((s, c) => s + c.delta, 0) / 10;
      assert.ok(Math.abs(sum - (h.stability - before.get(h.key))) < 1e-6, `${h.key} at ${w.tick}`);
      assert.ok(h.causes.length > 0 && h.causes.every((c) => /[а-яё]/i.test(c.label)));
    }
  }
});

test('extreme sliders and logs stay bounded', () => {
  const max = Object.fromEntries(Object.entries(VS.PARAMS).map(([id, p]) => [id, p.max]));
  const min = Object.fromEntries(Object.entries(VS.PARAMS).map(([id, p]) => [id, p.min]));
  for (const params of [max, min, { ...min, growthAppetite: VS.PARAMS.growthAppetite.max, botSpeed: VS.PARAMS.botSpeed.max }]) {
    const w = run(VS.createWorld({ seed: 2, bots: 120, params }), 7000);
    assertSound(w);
    assert.ok(w.stats.length <= 600 && w.stats.length > 200);
    assert.ok(w.chronicle.length <= 2000);
    assert.ok(Object.values(w.hexes).every((h) => h.history.length <= 200));
    for (let i = 1; i < w.stats.length; i++) assert.ok(w.stats[i].tick > w.stats[i - 1].tick);
  }
});

test('bots walk as fast as the slider says', () => {
  for (const speed of [0.5, 2.5, 3, 5, 6, 7, 8]) {
    const w = quiet({ params: { botSpeed: speed, upkeep: 0, distancePenalty: 0 } });
    const k = line(w, 41);
    must(VS.actions.addBots(w, 'builder', 1));
    const [bot] = w.bots;
    bot.goal = k[40];
    let ticks = 0;
    while (bot.at !== k[40] && ticks < 2000) { spread(w); VS.tick(w); ticks++; }
    const measured = 40 / (ticks / 10);
    assert.ok(Math.abs(measured / speed - 1) < 0.1, `slider ${speed}, measured ${measured.toFixed(2)}`);
    assert.equal(bot.progress, 0);
  }
});

test('repeated setParam within a tick keeps one entry with a fresh id', () => {
  const w = quiet();
  must(VS.actions.setParam(w, 'upkeep', 5));
  const { length } = w.chronicle;
  const { id } = w.chronicle.at(-1);
  must(VS.actions.setParam(w, 'upkeep', 4));
  assert.equal(w.chronicle.length, length);
  assert.ok(w.chronicle.at(-1).id > id);
  assert.match(w.chronicle.at(-1).text, /= 4$/);
  run(w, 1);
  must(VS.actions.setParam(w, 'upkeep', 3));
  for (let i = 1; i < w.chronicle.length; i++) assert.ok(w.chronicle[i].id > w.chronicle[i - 1].id);
});

test('events caused by the director are marked, others are not', () => {
  const w = quiet({ bots: 4 });
  const k = line(w, 5);
  for (const [type, name, ...args] of [
    ['open', 'openPortal', '0,0', 1, 'red', 'blue'], ['unlink', 'closePortal', '0,0', 1], ['link', 'openPortal', '0,0', 1],
    ['found', 'foundCity', k[4]], ['director', 'setBeacon', k[4], false], ['dissolve', 'dissolveCity', k[4]],
    ['omen', 'triggerInvasion', k[2], 1], ['director', 'giveSupplies', k[1], 5], ['director', 'addBots', 'scout', 1],
    ['director', 'removeBots', 0.5], ['director', 'setParam', 'upkeep', 5],
  ]) {
    const { nextId } = w;
    must(VS.actions[name](w, ...args));
    const fresh = w.chronicle.filter((e) => e.id >= nextId);
    assert.ok(fresh.some((e) => e.type === type), `${name} logs ${type}`);
    assert.ok(fresh.every((e) => e.byDirector === true), name);
  }
  w.hexes[k[4]].stability = 0.001; VS.tick(w);
  must(VS.actions.openPortal(w, k[3], 0));
  assert.deepEqual([w.chronicle.at(-1).type, w.chronicle.at(-1).byDirector], ['reopen', true]);

  const free = run(VS.createWorld({ seed: 1, bots: 40 }), 1500);
  assert.ok(free.chronicle.length > 50);
  assert.ok(free.chronicle.every((e) => !Object.hasOwn(e, 'byDirector')));
});

test('portal events are in the history of both hexes and once in the chronicle', () => {
  const w = quiet();
  const b = VS.neighbor('0,0', 0);
  const check = (type) => {
    const found = events(w, type);
    assert.equal(found.length, 1, type);
    for (const key of ['0,0', b]) assert.equal(w.hexes[key].history.filter((e) => e.id === found[0].id).length, 1, `${type} in ${key}`);
  };
  open(w, '0,0', 0); check('open');
  must(VS.actions.closePortal(w, b, 3)); check('unlink');
  must(VS.actions.openPortal(w, b, 3)); check('link');
  w.hexes[b].stability = 0.001; VS.tick(w);
  open(w, '0,0', 0); check('reopen');
  assert.deepEqual(clone(w), w);
});

test('a distant portal closing does not throw a crossing invasion back', () => {
  for (const near of [false, true]) {
    const w = quiet();
    const k = line(w, 6);
    spread(w);
    must(VS.actions.triggerInvasion(w, k[1], 1));
    const [inv] = w.invasions;
    inv.target = k[5]; inv.path = k.slice(1); inv.strength = inv.initial = 500;
    while (inv.progress < 0.4) VS.tick(w);
    const { at, to, progress } = inv;
    // near: the hex being entered becomes a dead end.
    must(VS.actions.closePortal(w, near ? to : k[4], 0));
    assert.deepEqual([inv.at, inv.to, inv.progress], [at, to, progress]);
    assertSound(w);
    while (inv.at === at) { VS.tick(w); assertSound(w); }
    assert.equal(inv.at, to);
    for (let i = 0; i < 300; i++) { VS.tick(w); assertSound(w); }
    assert.equal(w.invasions.length, 0);
  }
});

test('bots leave a portal closed by the director alone for 10 days', () => {
  for (const ruined of [false, true]) {
    const w = quiet({ bots: { scout: 8, builder: 8 }, params: { growthAppetite: ruined ? 3 : 0 } });
    const b = VS.neighbor('0,0', 0);
    open(w, '0,0', 0);
    must(VS.actions.closePortal(w, '0,0', 0));
    const edge = w.edges[VS.edgeKey('0,0', b)];
    const until = w.tick + 100;
    assert.equal(edge.heldUntil, until);
    if (ruined) { w.hexes[b].stability = 0.001; }
    while (w.tick < until - 1) {
      w.hexes['0,0'].supplies = 100;
      if (!ruined) w.hexes[b].stability = 90;
      VS.tick(w);
      assert.equal(edge.active, false, `tick ${w.tick}`);
    }
    if (ruined) continue;
    for (let i = 0; i < 100 && !edge.active; i++) { w.hexes['0,0'].supplies = 100; w.hexes[b].stability = 90; VS.tick(w); }
    assert.equal(edge.active, true);
    assert.equal(Object.hasOwn(edge, 'heldUntil'), false);
    must(VS.actions.closePortal(w, '0,0', 0));
    must(VS.actions.openPortal(w, '0,0', 0));
    assert.equal(Object.hasOwn(edge, 'heldUntil'), false);
    must(VS.actions.closePortal(w, '0,0', 0));
    must(VS.actions.removeBots(w, 1));
    for (let i = 0; i < 101; i++) { w.hexes[b].stability = 90; VS.tick(w); }
    assert.equal(Object.hasOwn(edge, 'heldUntil'), false, 'the mark expires');
  }
});

test('stage names do not clash with the city role', () => {
  const w = quiet({ bots: { builder: 3 } });
  w.hexes['0,0'].development = 74.99; w.hexes['0,0'].stage = 2;
  run(w, 50);
  assert.match(events(w, 'stage').at(-1).text, /«городок»/);
  assert.doesNotMatch(VS.PARAMS.autoFound.hint, /\d/);
});
