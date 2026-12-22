const test = require('node:test');
const assert = require('node:assert/strict');
const { VS, quiet, open } = require('./support/load.js');

test('neighbor and opposite direction round-trip', () => {
  for (const k of ['0,0', '3,-5', '-2,7']) for (let d = 0; d < 6; d++) {
    const n = VS.neighbor(k, d);
    assert.equal(VS.neighbor(n, (d + 3) % 6), k);
    assert.equal(VS.distance(k, n), 1);
    assert.equal(VS.edgeKey(k, n), VS.edgeKey(n, k));
  }
  assert.deepEqual(VS.parse(VS.key(-4, 9)), { q: -4, r: 9 });
});

test('grid distance', () => {
  assert.equal(VS.distance('0,0', '0,0'), 0);
  assert.equal(VS.distance('0,0', '3,-3'), 3);
  assert.equal(VS.distance('0,0', '2,2'), 4);
  assert.equal(VS.distance('-1,-1', '2,-3'), 3);
});

test('perimeter: 19-hex district is 30, 19-hex chain is 78', () => {
  const district = quiet();
  for (let ring = 1; ring <= 2; ring++) {
    for (let q = -2; q <= 2; q++) for (let r = -2; r <= 2; r++) {
      const key = VS.key(q, r);
      if (VS.distance('0,0', key) !== ring || district.hexes[key]) continue;
      const dir = [0, 1, 2, 3, 4, 5].find((d) => district.hexes[VS.neighbor(key, d)]);
      open(district, VS.neighbor(key, dir), (dir + 3) % 6);
    }
  }
  assert.equal(Object.keys(district.hexes).length, 19);
  assert.equal(VS.perimeter(district), 30);

  const chain = quiet();
  for (let i = 0; i < 18; i++) open(chain, VS.key(i, 0), VS.DIRS.findIndex(([q, r]) => q === 1 && r === 0));
  assert.equal(Object.keys(chain.hexes).length, 19);
  assert.equal(VS.perimeter(chain), 78);
});

test('biome odds are distributions, never a certainty', () => {
  const lenses = Object.keys(VS.LENSES);
  assert.deepEqual(lenses.sort(), ['blue', 'red', 'violet', 'yellow']);
  for (const a of lenses) for (const b of lenses) {
    const odds = VS.biomeOdds(a, b);
    assert.ok(odds.length >= 3);
    assert.ok(Math.abs(odds.reduce((s, o) => s + o.p, 0) - 1) < 1e-9);
    assert.ok(odds.every((o) => o.p > 0 && o.p < 1 && VS.BIOMES[o.biome]));
    for (let i = 1; i < odds.length; i++) assert.ok(odds[i - 1].p >= odds[i].p);
    assert.deepEqual(odds, VS.biomeOdds(b, a));
  }
});
