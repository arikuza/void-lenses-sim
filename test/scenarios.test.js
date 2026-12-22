// Each scenario must show what its `watch` text promises.
const test = require('node:test');
const assert = require('node:assert/strict');
const { VS, living, run, must, assertSound } = require('./support/load.js');

const SEEDS = [1, 2, 3, 4, 5];
const make = (id, seed) => VS.SCENARIOS.find((s) => s.id === id).create(seed);
const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
const count = (w, type) => w.chronicle.filter((e) => e.type === type).length;
const most = (check) => assert.ok(SEEDS.filter(check).length >= 4);

test('growth: land opens, weakens, closes and is rediscovered; some worlds found a city', () => {
  let founded = 0;
  for (const seed of SEEDS) {
    const w = run(make('growth', seed), 6000);
    for (const type of ['open', 'weakened', 'close', 'reopen']) assert.ok(count(w, type) > 0, `${type}, seed ${seed}`);
    founded += w.chronicle.filter((e) => e.type === 'found').length;
  }
  assert.ok(founded > 0);
});

test('exodus: half leave on day 10; the closed land was farther and less developed', () => {
  most((seed) => {
    const w = make('exodus', seed);
    const before = w.bots.length;
    run(w, 99); assert.equal(w.bots.length, before);
    run(w, 1); assert.equal(w.bots.length, before / 2);
    const land = living(w).map((h) => ({ key: h.key, dev: h.development, dist: VS.core.centerDistance(w, h.key) }));
    run(w, 900);
    const kept = land.filter((h) => VS.core.alive(w, h.key));
    const gone = land.filter((h) => !VS.core.alive(w, h.key));
    return gone.length > 0 && living(w).length < land.length
      && mean(gone.map((h) => h.dist)) > mean(kept.map((h) => h.dist)) && mean(gone.map((h) => h.dev)) < mean(kept.map((h) => h.dev));
  });
});

test('two cities: both hold; dissolving one makes its suburbs wild and weak', () => {
  const east = ['4,0', ...VS.DIRS.map((_, d) => VS.neighbor('4,0', d))];
  most((seed) => {
    const [kept, dissolved] = [false, true].map((dissolve) => {
      const w = make('two-cities', seed);
      assert.equal(VS.landRole(w, '2,0'), 'free');
      run(w, 200);
      if (dissolve) must(VS.actions.dissolveCity(w, '4,0'));
      run(w, 600);
      assertSound(w);
      assert.equal(VS.landRole(w, w.origin), 'city');
      assert.equal(VS.landRole(w, '4,0') === 'city', !dissolve);
      return mean(east.map((k) => w.hexes[k].stability));
    });
    return kept > dissolved + 25;
  });
});

test('compact vs chain: the district stands, the chain loses its far end', () => {
  most((seed) => {
    const w = run(make('compact-vs-chain', seed), 1000);
    const district = living(w).filter((h) => VS.distance('0,0', h.key) <= 1).length;
    return district === 7 && !VS.core.alive(w, '8,0') && !VS.core.alive(w, '7,0') && VS.core.alive(w, '2,0');
  });
});

test('defeats: breaches dominate, development is never reset, defenders change the picture', () => {
  most((seed) => {
    const [alone, guarded] = [0, 15].map((extra) => {
      const w = make('defeats', seed);
      if (extra) must(VS.actions.addBots(w, 'defender', extra));
      const start = living(w).length;
      let low = 100;
      for (let i = 0; i < 3000; i++) { VS.tick(w); low = Math.min(low, w.hexes[w.origin].development); }
      return { defended: count(w, 'defended'), breach: count(w, 'breach'), low, land: living(w).length, start };
    });
    return alone.breach > alone.defended * 5 && alone.low > 10 && alone.land < alone.start
      && guarded.defended > guarded.breach && guarded.land > alone.land;
  });
});
