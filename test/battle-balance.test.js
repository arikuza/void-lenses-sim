// Balance hypotheses, checked with bots on both sides. Tune RULES, not these thresholds.
const test = require('node:test');
const assert = require('node:assert/strict');
const { VS, median, must } = require('./support/load.js');

const B = VS.battle;
const N = 100;
const turnsSeen = {};
const cache = new Map();
let spent = 0; let games = 0;

function series(scenario, loadout, enemyLoadout) {
  const id = JSON.stringify([scenario, loadout, enemyLoadout]);
  if (cache.has(id)) return cache.get(id);
  let wins = 0;
  for (let seed = 1; seed <= N; seed++) {
    const t = process.hrtime.bigint();
    const r = B.autoplay({ scenario, seed, loadout, enemyLoadout });
    spent += Number(process.hrtime.bigint() - t) / 1e6; games++;
    assert.notEqual(r.status, 'planning');
    (turnsSeen[scenario] ??= []).push(r.turns);
    if (r.status === 'won') wins++;
  }
  cache.set(id, (wins / N) * 100);
  return (wins / N) * 100;
}
const build = ({ weapon, skill, damage, jacket }) => ({ weapon, skill, damage, jacket });
const own = (id) => B.SCENARIOS.find((s) => s.id === id).loadout;

test('mirror duel with equal builds is fair', () => {
  const rates = B.PRESETS.map((p) => series('duel', build(p), build(p)));
  console.log('mirror:', B.PRESETS.map((p, i) => `${p.id} ${rates[i]}`).join(', '));
  for (const r of rates) assert.ok(r >= 38 && r <= 62, `${r}%`);
});

test('the right lenses matter: hunt beats mismatch, mismatch is not hopeless', () => {
  const [hunt, mismatch] = [series('hunt', own('hunt')), series('mismatch', own('mismatch'))];
  console.log(`hunt ${hunt}, mismatch ${mismatch}`);
  assert.ok(hunt - mismatch >= 20);
  assert.ok(mismatch >= 5);
});

test('no preset is the best everywhere', () => {
  const best = ['duel', 'hunt', 'beacon'].map((s) => {
    const rates = B.PRESETS.map((p) => [p.id, series(s, build(p))]).sort((a, b) => b[1] - a[1]);
    console.log(`${s}:`, rates.map((r) => r.join(' ')).join(', '));
    return new Set(rates.filter((r) => r[1] === rates[0][1]).map((r) => r[0]));
  });
  for (const p of B.PRESETS) assert.ok(!best.every((b) => b.has(p.id)), `${p.id} dominates`);
});

test('a hero that never moves wins clearly less often than the bot', () => {
  for (const scenario of ['duel', 'hunt']) {
    let still = 0;
    for (let seed = 1; seed <= N; seed++) {
      const b = B.create({ scenario, seed });
      while (b.status === 'planning') {
        const hero = b.units[0];
        if (hero.alive) {
          // Stands and strikes whatever is in reach, otherwise takes cover.
          const o = B.options(b, 'h1', []).attacks.find((a) => !a.problem);
          const strike = o && { type: 'attack', target: o.target };
          must(B.setPlan(b, 'h1', o ? B.preview(b, 'h1', [strike, strike]).valid ? [strike, strike] : [strike] : [{ type: 'guard' }]));
        }
        B.resolve(b);
      }
      if (b.status === 'won') still++;
    }
    const bot = series(scenario, own(scenario));
    console.log(`${scenario}: bot ${bot}, standing still ${still}`);
    assert.ok(bot - still >= 15);
  }
});

test('pace and speed', () => {
  for (const s of ['duel', 'hunt', 'beacon', 'mismatch']) {
    series(s, own(s));
    console.log(`${s}: median ${median(turnsSeen[s])} turns`);
    assert.ok(median(turnsSeen[s]) >= 4 && median(turnsSeen[s]) <= 12, s);
  }
  console.log(`autoplay ${(spent / games).toFixed(1)} ms average over ${games}`);
  assert.ok(spent / games < 15);
});

// Three ways to play a bow against melee: the bot, standing and shooting from the first turn,
// and choosing a place on the first turn (as the bot does) before standing and shooting.
test('for an archer standing and shooting from the start is not the best plan', () => {
  const melee = B.PRESETS.filter((p) => p.weapon !== 'bow');
  const still = (b) => {
    const { actions, attacks: [{ target }] } = B.options(b, 'h1', []);
    const plan = [];
    if (b.units[0].hp <= 50 && actions.heal.ok) plan.push({ type: 'heal' });
    if (actions.jacket.ok) plan.push({ type: 'jacket' });
    for (const type of ['skill', 'attack', 'attack', 'attack', 'guard']) if (B.preview(b, 'h1', [...plan, { type, target }]).valid) plan.push({ type, target });
    return plan;
  };
  const bot = (b) => B.botPlan(b, 'h1');
  for (const id of ['hunter', 'storm']) {
    const [moves, stands, opens] = [bot, still, (b) => (b.turn === 1 ? bot : still)(b)].map((policy) => {
      let wins = 0;
      for (const rival of melee) for (let seed = 1; seed <= 40; seed++) {
        const b = B.create({ scenario: 'duel', seed, loadout: build(B.PRESETS.find((p) => p.id === id)), enemyLoadout: build(rival) });
        while (b.status === 'planning') { must(B.setPlan(b, 'h1', policy(b))); B.resolve(b); }
        if (b.status === 'won') wins++;
      }
      return Math.round((wins / 40 / melee.length) * 100);
    });
    console.log(`${id} against melee: bot ${moves}, standing ${stands}, opening move and standing ${opens}`);
    assert.ok(Math.max(moves, opens) > stands);
  }
});
