// Loads the classic scripts in the same order as the page does.
for (const name of ['hex', 'invasions', 'bots', 'engine', 'scenarios']) require(`../../src/${name}.js`);
for (const name of ['rules', 'ai', 'engine']) require(`../../src/battle/${name}.js`);
const VS = globalThis.VoidSim;

const living = (w) => Object.values(w.hexes).filter((h) => h.status !== 'ruins');
const run = (w, ticks) => { for (let i = 0; i < ticks; i++) VS.tick(w); return w; };
const clone = (w) => JSON.parse(JSON.stringify(w));
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const stdDev = (xs) => { const m = xs.reduce((a, b) => a + b, 0) / xs.length; return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / xs.length); };
const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

// Empty world with only the origin and no spontaneous events.
const quiet = (over = {}) => VS.createWorld({ seed: 1, bots: 0, ...over, params: { invasionRate: 0, growthAppetite: 0, autoFound: 0, ...over.params } });
const must = (r) => { if (!r.ok) throw new Error(r.reason); return r; };
const open = (w, key, dir) => must(VS.actions.openPortal(w, key, dir, 'red', 'blue'));
// Straight line of n hexes to the east of the origin; returns their keys.
const line = (w, n) => { let k = w.origin; const out = [k]; for (let i = 1; i < n; i++) { open(w, k, 0); k = VS.neighbor(k, 0); out.push(k); } return out; };

// Every reference and number in the world must be valid.
function assertSound(w) {
  const bad = (msg) => { throw new Error(`tick ${w.tick}: ${msg}`); };
  const alive = (k) => typeof k === 'string' && w.hexes[k] && w.hexes[k].status !== 'ruins';
  const joined = (a, b) => w.edges[VS.edgeKey(a, b)]?.active;
  for (const b of w.bots) {
    if (!alive(b.at)) bad(`bot ${b.id} at ${b.at}`);
    if (b.to !== null && (!alive(b.to) || !joined(b.at, b.to))) bad(`bot ${b.id} to ${b.to}`);
    if (b.goal !== null && !alive(b.goal)) bad(`bot ${b.id} goal ${b.goal}`);
  }
  for (const i of w.invasions) {
    if (!alive(i.at) || !alive(i.target)) bad(`invasion ${i.id} at ${i.at} target ${i.target}`);
    if (i.to !== null && (!alive(i.to) || !joined(i.at, i.to))) bad(`invasion ${i.id} to ${i.to}`);
    if (i.path[0] !== i.at || i.path.at(-1) !== i.target || !i.path.every(alive)) bad(`invasion ${i.id} path ${i.path}`);
    for (let n = 1; n < i.path.length; n++) if (!joined(i.path[n - 1], i.path[n])) bad(`invasion ${i.id} broken path`);
  }
  for (const [k, e] of Object.entries(w.edges)) {
    if (!alive(e.a) && !alive(e.b)) bad(`orphan edge ${k}`);
    if (e.active && !(alive(e.a) && alive(e.b))) bad(`active edge into nothing ${k}`);
  }
  for (const h of living(w)) for (let d = 0; d < 6; d++) if (!w.edges[VS.edgeKey(h.key, VS.neighbor(h.key, d))]) bad(`missing edge of ${h.key}`);
  (function walk(v, path) {
    if (typeof v === 'number' && !Number.isFinite(v)) bad(`not finite: ${path}`);
    if (v === undefined) bad(`undefined: ${path}`);
    if (v && typeof v === 'object') for (const k in v) walk(v[k], `${path}.${k}`);
  })(w, 'world');
}
// Battle test bench: an empty floor, hero h1 and one or more void units, no bot plans.
// units: [{ team, kind, key, facing, ...overrides }]; tiles: { key: 'wall' | 'cover' }.
function arena({ hero = {}, foes = [{}], tiles = {} } = {}) {
  const B = VS.battle;
  const plain = { weapon: 'blade', skill: 'red', damage: 'red', jacket: 'red' };
  const b = B.create({ scenario: 'duel', seed: 1, loadout: plain, enemyLoadout: plain });
  b.tiles = Object.fromEntries(Object.keys(b.tiles).map((k) => [k, tiles[k] ?? 'floor']));
  const [h, base] = b.units;
  Object.assign(h, { key: '4,4', facing: 0, plan: [] }, hero);
  b.units = [h, ...foes.map((f, i) => ({ ...clone(base), id: `v${i + 1}`, name: `Враг ${i + 1}`, key: '5,4', facing: 3, plan: [], ...f }))];
  b.stats = {};
  return b;
}

module.exports = { arena, VS, living, run, clone, median, stdDev, SEEDS, quiet, must, open, line, assertSound };
