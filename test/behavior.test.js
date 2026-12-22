const test = require('node:test');
const assert = require('node:assert/strict');
const { VS, living, run, median, stdDev, SEEDS, must, assertSound } = require('./support/load.js');

const scenario = (id) => VS.SCENARIOS.find((s) => s.id === id);

test('growth: >= 7 living hexes by tick 1500, <= 150 by tick 6000 (median of 10 seeds)', () => {
  const early = []; const late = [];
  for (const seed of SEEDS) {
    const w = run(scenario('growth').create(seed), 1500);
    early.push(living(w).length);
    late.push(living(run(w, 4500)).length);
  }
  console.log('growth 1500:', early.join(' '), '| 6000:', late.join(' '));
  assert.ok(median(early) >= 7, `median ${median(early)}`);
  assert.ok(median(late) <= 150, `median ${median(late)}`);
});

test('breathing: half the bots leave, land shrinks; bots double, land grows again', () => {
  const rows = [];
  for (const seed of SEEDS) {
    const w = run(VS.createWorld({ seed, bots: 80 }), 3000);
    const grown = living(w).length;
    must(VS.actions.removeBots(w, 0.5));
    const shrunk = living(run(w, 1500)).length;
    for (const role of Object.keys(VS.ROLES)) {
      const n = w.bots.filter((b) => b.role === role).length;
      if (n) must(VS.actions.addBots(w, role, n));
    }
    rows.push([grown, shrunk, living(run(w, 1500)).length]);
    assertSound(w);
  }
  console.log('breathing:', rows.map((r) => r.join('>')).join(' '));
  assert.ok(median(rows.map((r) => r[1])) < median(rows.map((r) => r[0])));
  assert.ok(rows.filter((r) => r[1] < r[0]).length >= 8, 'shrinks in most seeds');
  assert.ok(rows.filter((r) => r[1] > 1).length >= 8, 'survives in most seeds');
  assert.ok(median(rows.map((r) => r[2])) > median(rows.map((r) => r[1])));
  assert.ok(rows.filter((r) => r[2] > r[1]).length >= 8, 'regrows in most seeds');
});

test('contraction during exodus is not uniform', () => {
  const spreads = [];
  for (const seed of SEEDS) {
    const w = run(scenario('exodus').create(seed), 100);
    const samples = [];
    for (let i = 0; i < 10; i++) samples.push(stdDev(living(run(w, 50)).map((h) => h.stability)));
    spreads.push(median(samples));
  }
  console.log('exodus std dev:', spreads.map((x) => x.toFixed(1)).join(' '));
  assert.ok(spreads.every((x) => x > 8));
});

test('both defended and breached invasions happen in ordinary growth', () => {
  let defended = 0; let breach = 0;
  for (const seed of SEEDS) {
    const w = run(scenario('growth').create(seed), 3000);
    defended += w.chronicle.filter((e) => e.type === 'defended').length;
    breach += w.chronicle.filter((e) => e.type === 'breach').length;
  }
  console.log('defended', defended, 'breach', breach);
  const share = defended / (defended + breach);
  assert.ok(share > 0.15 && share < 0.9, `defended share ${share}`);
});

test('every scenario is complete, sound and deterministic', () => {
  assert.deepEqual(VS.SCENARIOS.map((s) => s.id), ['growth', 'exodus', 'two-cities', 'compact-vs-chain', 'defeats']);
  for (const s of VS.SCENARIOS) {
    for (const text of [s.name, s.description, s.watch]) assert.match(text, /[а-яё]/i);
    const w = s.create(4);
    assert.equal(w.tick, 0);
    assertSound(w);
    assert.deepEqual(run(w, 600), run(s.create(4), 600));
    assertSound(w);
  }
});

test('speed: 20000 ticks with 200 bots under 20 s, stats bounded', () => {
  const w = VS.createWorld({ seed: 11, bots: 200 });
  const t = process.hrtime.bigint();
  run(w, 20000);
  const s = Number(process.hrtime.bigint() - t) / 1e9;
  console.log(`speed ${s.toFixed(1)} s, living ${living(w).length}, known ${Object.keys(w.hexes).length}`);
  assertSound(w);
  assert.ok(w.stats.length <= 600);
  assert.ok(s < 20);
});
