const test = require('node:test');
const assert = require('node:assert/strict');
const { VS, arena, clone, must } = require('./support/load.js');

const B = VS.battle;
const R = B.RULES;
const E = 0; const NE = 1; const W = 3;
const BLADE = B.WEAPONS.blade.damage;
const BOW = B.WEAPONS.bow.damage;
const RANGE = B.WEAPONS.bow.range;
const step = (to) => ({ type: 'step', to });
const run = (to) => ({ type: 'run', to });
const hit = (target = 'v1') => ({ type: 'attack', target });
const lens = (target = 'v1') => ({ type: 'skill', target });
const wait = (n) => Array.from({ length: n }, () => ({ type: 'wait' }));
const of = (res, type) => res.events.filter((e) => e.type === type);
const gear = (weapon, skill = 'red', damage = 'red', jacket = 'red') => ({ loadout: { weapon, skill, damage, jacket } });
const by = (b, id) => b.units.find((u) => u.id === id);
const after = (res, id) => res.after.find((u) => u.id === id);

function assertSound(b) {
  (function walk(v, path) {
    if (typeof v === 'number') assert.ok(Number.isFinite(v), path);
    assert.notEqual(v, undefined, path);
    if (v && typeof v === 'object') for (const k in v) walk(v[k], `${path}.${k}`);
  })(b, 'battle');
  const spots = b.units.filter((u) => u.alive).map((u) => u.key);
  assert.equal(new Set(spots).size, spots.length, 'two units on one hex');
  for (const u of b.units) {
    assert.ok(u.hp >= 0 && u.hp <= u.maxHp && u.alive === u.hp > 0);
    if (u.alive) assert.ok(['floor', 'portal'].includes(b.tiles[u.key]) && u.key !== b.beacon?.key);
  }
}
const play = (b, each) => {
  for (let i = 0; i <= R.maxTurns && b.status === 'planning'; i++) {
    const hero = by(b, b.controlled);
    if (hero.alive) must(B.setPlan(b, hero.id, B.botPlan(b, hero.id)));
    each?.(b);
    B.resolve(b);
  }
  return b;
};

test('maps: right size, connected, Russian texts, unique presets', () => {
  assert.equal(B.PRESETS.length, 8);
  assert.deepEqual(B.SCENARIOS.map((s) => s.id), ['duel', 'hunt', 'beacon', 'mismatch']);
  for (const s of B.SCENARIOS) {
    for (const text of [s.name, s.description, s.watch]) assert.match(text, /[а-яё]/i);
    for (let seed = 1; seed <= 30; seed++) {
      const b = B.create({ scenario: s.id, seed });
      assert.equal(Object.keys(b.tiles).length, b.cols * b.rows);
      const free = Object.keys(b.tiles).filter((k) => !['wall', 'cover'].includes(b.tiles[k]) && k !== b.beacon?.key);
      const seen = new Set([free[0]]);
      for (const k of seen) for (let d = 0; d < 6; d++) if (free.includes(VS.neighbor(k, d))) seen.add(VS.neighbor(k, d));
      assert.equal(seen.size, free.length, `${s.id} ${seed} connected`);
      assertSound(b);
      for (const u of b.units) assert.equal(u.plan.length > 0, u.id !== b.controlled);
    }
  }
  const [a, c] = ['hunt', 'mismatch'].map((scenario) => B.create({ scenario, seed: 9 }));
  assert.deepEqual(a.tiles, c.tiles);
  assert.deepEqual(a.units.filter((u) => u.team === 'void').map((u) => [u.kind, u.key, u.resist, u.weak]), c.units.filter((u) => u.team === 'void').map((u) => [u.kind, u.key, u.resist, u.weak]));
});

test('determinism, JSON round-trip mid-battle, the dead stay idle', () => {
  for (const { id } of B.SCENARIOS) for (const seed of [1, 2, 3, 4, 5]) {
    const a = play(B.create({ scenario: id, seed }));
    assert.deepEqual(play(B.create({ scenario: id, seed })), a);
    let b = B.create({ scenario: id, seed });
    play(b, () => assertSound(b));
    b = B.create({ scenario: id, seed });
    B.resolve(b); B.resolve(b);
    const copy = clone(b);
    assert.deepEqual(copy, b);
    assert.deepEqual(play(copy), play(b));
    for (const t of a.log) {
      const dead = new Set(t.before.filter((u) => !u.alive).map((u) => u.id));
      for (const e of t.events) {
        assert.ok(!dead.has(e.unit), `${e.unit} acts dead: ${e.text}`);
        if (e.type === 'death') dead.add(e.target ?? e.unit);
        assert.ok(e.slot >= 1 && e.slot <= R.slots);
        assert.match(e.text, /[а-яё]/i);
      }
    }
  }
});

test('costs and last-slot effects', () => {
  const b = arena({ hero: { ...gear('bow'), hp: 50 }, foes: [{ key: '8,4' }] });
  const h = by(b, 'h1');
  const list = [[step('5,4'), 2], [run('5,4'), 1], [hit(), 3],
    [lens(), 4], [{ type: 'guard' }, 2], [{ type: 'jacket' }, 2], [{ type: 'heal' }, 3], [{ type: 'wait' }, 1]];
  for (const [action, cost] of list) {
    assert.equal(B.cost(b, h, action), cost, action.type);
    const c = clone(b);
    must(B.setPlan(c, 'h1', [{ type: 'wait' }, action]));
    const p = B.preview(c, 'h1', c.units[0].plan);
    assert.deepEqual([p.valid, p.used, p.left, p.steps[1].startSlot, p.steps[1].endSlot], [true, cost + 1, 9 - cost, 2, cost + 1]);
    const res = B.resolve(c);
    const own = res.events.filter((e) => e.unit === 'h1');
    if (action.type !== 'wait') assert.ok(own.length > 0 && own.every((e) => e.slot === cost + 1), action.type);
  }
  h.effects.push({ type: 'slow', until: b.turn });
  assert.equal(B.cost(b, h, step('5,4')), 3);
  assert.equal(B.cost(b, h, run('5,4')), 2);
  const brute = arena({ foes: [{ kind: 'brute', loadout: null }] }).units[1];
  assert.equal(B.cost(b, brute, hit('h1')), 5);
});

test('refused plans explain themselves and change nothing', () => {
  const b = arena({ hero: gear('bow', 'red', 'red', 'violet'), foes: [{ key: '8,4' }, { key: '4,7' }, { key: '9,4', hp: 0, alive: false }], tiles: { '3,4': 'wall', '6,4': 'wall', '4,3': 'cover' } });
  const blade = arena({ hero: { healLeft: 0, cooldowns: { skill: 1, jacket: 2 } } });
  const before = JSON.stringify([b, blade]);
  const bad = [
    [b, [...wait(11)]], [b, [step('3,4')]], [b, [step('4,3')]], [b, [step('6,4')]], [b, [step('99,99')]], [b, [step()]],
    [b, [{ type: 'attack', to: '4,7' }]], [b, [{ type: 'attack', dir: 0 }]], [b, [hit('h1')]], [b, [hit('nope')]], [b, [hit('beacon')]], [b, [hit('v3')]], [b, [{ type: 'aim', target: 'v1' }]],
    [b, [lens(), lens()]], [b, [{ type: 'skill' }]],
    [b, [{ type: 'heal' }, { type: 'heal' }, { type: 'heal' }]], [b, [{ type: 'jacket', to: '3,4' }]], [b, [{ type: 'jacket', to: '9,4' }]], [b, [{ type: 'jacket' }]],
    [b, [{ type: 'dance' }]], [b, [{ type: 'constructor' }]], [b, [null]], [b, 'attack'], [b, undefined],
    [blade, [{ type: 'heal' }]], [blade, [lens()]], [blade, [{ type: 'jacket' }]], [blade, [{ type: 'attack' }]], 
  ];
  for (const [battle, plan] of bad) {
    const r = B.setPlan(battle, 'h1', plan);
    assert.equal(r.ok, false, JSON.stringify(plan));
    assert.match(r.reason, /[а-яё]/i);
    assert.equal(B.preview(battle, 'h1', plan).valid, false);
  }
  for (const id of ['v1', 'zzz', undefined]) { assert.equal(B.setPlan(b, id, []).ok, false); assert.equal(B.control(b, id).ok, false); }
  assert.equal(JSON.stringify([b, blade]), before);
  must(B.setPlan(b, 'h1', []));
});

test('options follow the plan prefix', () => {
  const b = arena({ hero: gear('blade'), tiles: { '3,4': 'wall' } });
  const o = B.options(b, 'h1', []);
  assert.deepEqual([o.moves.includes('3,4'), o.moves.includes('4,3'), o.attacks.length], [false, true, 1]);
  assert.equal(o.attacks[0].target, 'v1');
  assert.deepEqual([...o.attacks[0].area].sort(), ['4,5', '5,3', '5,4']);
  assert.equal(Object.hasOwn(o.actions, 'aim'), false);
  const later = B.options(b, 'h1', [step('4,3'), ...wait(6)]);
  assert.ok(later.moves.includes('4,2') && !later.moves.includes('5,4'));
  assert.equal(later.actions.attack.ok, false);
  assert.equal(later.actions.guard.ok, true);
  assert.equal(B.options(b, 'h1', wait(10)).moves.length, 0);
});

test('a blow is judged by where the target is when it lands', () => {
  const shoot = ({ foe, tiles, plan = [hit()], hero = gear('bow') }) => {
    const b = arena({ hero, foes: [{ facing: W, ...foe }], tiles });
    must(B.setPlan(b, 'h1', plan));
    const r = B.resolve(b);
    return { lost: 100 - after(r, 'v1').hp, act: r.events.find((e) => e.unit === 'h1' && ['attack', 'skill'].includes(e.type)), miss: of(r, 'miss').find((e) => e.unit === 'h1'), r };
  };
  // The hero is moved so that the whole range fits on the board.
  const hero = { ...gear('bow'), key: '0,4' };
  const far = `${RANGE},4`;
  const out = `${RANGE + 1},4`;
  assert.equal(shoot({ hero, foe: { key: far } }).lost, BOW);
  const left = shoot({ hero, foe: { key: far, plan: [step(out)] } });
  assert.deepEqual([left.lost, left.act.target, left.act.area, left.act.reason], [0, 'v1', [], `цель дальше ${RANGE} гексов`]);
  assert.equal(left.miss.reason, left.act.reason);
  assert.match(left.miss.text, /мимо, цель дальше/);
  assert.equal(shoot({ hero, foe: { key: out, plan: [step(far)] } }).lost, BOW, 'comes into range in time');
  assert.equal(shoot({ hero, foe: { key: out, plan: [...wait(3), step(far)] } }).lost, 0, 'comes too late');
  assert.equal(shoot({ hero, foe: { key: far, plan: [...wait(3), step(out)] } }).lost, BOW, 'leaves too late');
  // Walls: stepping behind one saves, stepping out exposes.
  const tiles = { '6,4': 'wall' };
  assert.equal(shoot({ foe: { key: '7,3', plan: [step('7,4')] }, tiles }).act.reason, 'цель за стеной');
  assert.ok(shoot({ foe: { key: '7,4', plan: [step('7,3')] }, tiles }).lost > 0);
  // The whole map away is a legal order, and the shooter may walk up first.
  assert.equal(shoot({ hero: { ...gear('bow'), key: '-2,4' }, foe: { key: '10,4' } }).act.reason, `цель дальше ${RANGE} гексов`);
  assert.equal(shoot({ hero: { ...gear('bow'), key: '-1,4' }, foe: { key: out }, plan: [step('0,4'), step('1,4'), hit()] }).lost, BOW);
  // The movement of the same slot is done before the blow.
  assert.equal(shoot({ hero: gear('blade'), foe: { key: '5,4', plan: [...wait(1), step('6,4')] } }).act.reason, 'цель дальше 1 гекса');
  assert.equal(shoot({ hero: gear('blade'), foe: { key: '6,4', plan: [...wait(1), step('5,4')] } }).lost, BLADE);
  // The attacker turns to the target even when it misses.
  const turned = shoot({ hero: { ...gear('blade'), facing: W }, foe: { key: '7,4' } });
  assert.deepEqual([turned.act.facing, after(turned.r, 'h1').facing], [E, E]);
});

test('a target that died earlier is not replaced', () => {
  const b = arena({ foes: [{ hp: BLADE }, { key: '5,3' }] });
  must(B.setPlan(b, 'h1', [hit(), hit()]));
  const r = B.resolve(b);
  assert.equal(of(r, 'miss')[0].reason, 'цель уже повержена');
  assert.equal(after(r, 'v2').hp, 100 - BLADE);
});

test('weapon shapes follow the target', () => {
  const keys6 = ['5,4', '5,3', '4,5', '6,4', '3,4'];
  const { geo } = B;
  const foes = keys6.map((key) => ({ key, facing: geo.dir[geo.index.get(key) * geo.n + geo.index.get('4,4')] }));
  const hurt = (weapon, action, skill = 'red') => {
    const b = arena({ hero: gear(weapon, skill), foes });
    must(B.setPlan(b, 'h1', [action]));
    return B.resolve(b).after.filter((u) => u.hp < 100).map((u) => u.key).sort();
  };
  assert.deepEqual(hurt('blade', hit('v1')), ['4,5', '5,3', '5,4']);
  assert.deepEqual(hurt('blade', hit('v4')), [], 'two steps are too far for a blade');
  assert.deepEqual(hurt('blade', lens('v4'), 'violet'), ['4,5', '5,3', '5,4', '6,4']);
  assert.deepEqual(hurt('spear', hit('v4')), ['5,4', '6,4']);
  assert.deepEqual(hurt('bow', hit('v4')), ['6,4']);
  assert.deepEqual(hurt('blade', { type: 'skill' }), ['3,4', '4,5', '5,3', '5,4']);
  assert.deepEqual(hurt('bow', lens('v1')), ['4,5', '5,3', '5,4', '6,4']);
  // A diagonal hex two steps away is not on a line of the spear.
  const b = arena({ hero: gear('spear'), foes: [{ key: '5,5' }] });
  must(B.setPlan(b, 'h1', [hit()]));
  assert.equal(of(B.resolve(b), 'miss')[0].reason, 'цель не на прямой');
});

test('mutual kill in one slot is a draw', () => {
  const b = arena({ hero: { hp: 10 }, foes: [{ hp: 10, plan: [hit('h1')] }] });
  must(B.setPlan(b, 'h1', [hit()]));
  const r = B.resolve(b);
  assert.equal(of(r, 'death').length, 2);
  assert.equal(b.status, 'draw');
  const early = arena({ hero: { hp: 10 }, foes: [{ hp: 10, plan: [...wait(1), hit('h1')] }] });
  must(B.setPlan(early, 'h1', [hit()]));
  B.resolve(early);
  assert.equal(early.status, 'won');
});

test('stun delays the rest of the plan and can carry over', () => {
  const b = arena({ hero: gear('blade', 'yellow'), foes: [{ plan: [...wait(5), { type: 'guard' }] }] });
  must(B.setPlan(b, 'h1', [lens()]));
  const r = B.resolve(b);
  assert.equal(of(r, 'guard')[0].slot, 7 + R.stunSlots);
  const late = arena({ hero: gear('blade', 'yellow'), foes: [{}] });
  must(B.setPlan(late, 'h1', [...wait(5), lens()]));
  B.resolve(late);
  const foe = by(late, 'v1');
  assert.equal(foe.effects.find((e) => e.type === 'stun').slots, R.stunSlots - 1);
  assert.equal(B.preview(late, 'v1', [{ type: 'guard' }]).steps[0].startSlot, R.stunSlots);
  assert.equal(B.preview(late, 'v1', wait(R.slots - R.stunSlots + 2)).valid, false);
});

test('movement conflicts: occupied, same hex, swap; followers may pass', () => {
  const spots = (b) => { const r = B.resolve(b); return [after(r, 'h1').key, after(r, 'v1').key, of(r, 'bounce').length]; };
  const occupied = arena({}); must(B.setPlan(occupied, 'h1', [step('5,4')]));
  assert.deepEqual(spots(occupied), ['4,4', '5,4', 1]);
  const same = arena({ foes: [{ key: '6,4', plan: [step('5,4')] }] }); must(B.setPlan(same, 'h1', [step('5,4')]));
  assert.deepEqual(spots(same), ['4,4', '6,4', 2]);
  const swap = arena({ foes: [{ plan: [step('4,4')] }] }); must(B.setPlan(swap, 'h1', [step('5,4')]));
  assert.deepEqual(spots(swap), ['4,4', '5,4', 2]);
  const follow = arena({ foes: [{ plan: [step('6,4')] }] }); must(B.setPlan(follow, 'h1', [step('5,4')]));
  assert.deepEqual(spots(follow), ['5,4', '6,4', 0]);
  // After a bounce unreachable moves are skipped, but the attack still happens on time.
  const chain = arena({ foes: [{}, { key: '4,3' }] });
  must(B.setPlan(chain, 'h1', [step('5,4'), step('6,4'), hit('v2')]));
  const r = B.resolve(chain);
  assert.equal(of(r, 'skip').length, 1);
  assert.equal(of(r, 'attack')[0].slot, 7);
  assert.equal(after(r, 'h1').key, '4,4');
  assert.ok(after(r, 'v2').hp < 100);
});

const strike = ({ hero, foe = {}, action = hit(), tiles }) => {
  const b = arena({ hero, foes: [foe], tiles });
  must(B.setPlan(b, 'h1', [...wait(3), action]));
  const r = B.resolve(b);
  return { lost: (foe.hp ?? 100) - after(r, 'v1').hp, mods: of(r, 'hit').flatMap((e) => e.mods ?? []), r, b };
};

test('damage modifiers', () => {
  assert.equal(strike({}).lost, BLADE);
  assert.equal(strike({ foe: { facing: E } }).lost, Math.round(BLADE * R.back));
  assert.equal(strike({ foe: { facing: NE } }).lost, Math.round(BLADE * R.back));
  assert.equal(strike({ foe: { facing: 2 } }).lost, BLADE);
  assert.equal(strike({ foe: { resist: 'red' } }).lost, Math.round(BLADE * R.resist));
  assert.equal(strike({ foe: { weak: 'red' } }).lost, Math.round(BLADE * R.weak));
  assert.equal(strike({ foe: { plan: [{ type: 'guard' }] } }).lost, Math.round(BLADE * R.guard));
  assert.equal(strike({ foe: { plan: [{ type: 'jacket' }], loadout: gear('blade', 'red', 'red', 'blue').loadout } }).lost, Math.max(0, BLADE - R.shield));
  assert.equal(strike({ foe: { plan: [{ type: 'jacket' }] } }).lost, Math.round(BLADE * R.rageTaken));
  assert.ok(strike({ foe: { facing: E } }).mods.some((m) => /спин/.test(m)));
  const rage = arena({}); must(B.setPlan(rage, 'h1', [{ type: 'jacket' }, hit()]));
  assert.equal(after(B.resolve(rage), 'v1').hp, 100 - Math.round(BLADE * R.rageDealt));
  // Running makes vulnerable until the next other action.
  const runner = arena({ foes: [{ key: '6,4', plan: [run('5,4')] }] });
  must(B.setPlan(runner, 'h1', [hit()]));
  assert.equal(after(B.resolve(runner), 'v1').hp, 100 - BLADE, 'one run, then idle: no longer running');
  const running = arena({ foes: [{ key: '7,4', plan: [...wait(1), run('6,4'), run('5,4')] }] });
  must(B.setPlan(running, 'h1', [hit()]));
  assert.equal(after(B.resolve(running), 'v1').hp, 100 - Math.round(BLADE * R.runVulnerable));
});

test('cover works only while guarding and only from its side; moving breaks guard', () => {
  const bow = gear('bow');
  const shot = hit();
  const guard = { type: 'guard' };
  const foe = { key: '7,4', plan: [guard] };
  assert.equal(strike({ hero: bow, foe, action: shot, tiles: { '6,4': 'cover' } }).lost, Math.round(BOW * R.guardCover));
  assert.equal(strike({ hero: bow, foe, action: shot, tiles: { '8,4': 'cover' } }).lost, Math.round(BOW * R.guard));
  assert.equal(strike({ hero: bow, foe: { key: '7,4' }, action: shot, tiles: { '6,4': 'cover' } }).lost, BOW);
  const moved = { key: '8,4', plan: [guard, step('7,4')] };
  assert.equal(strike({ hero: bow, foe: moved, action: shot }).lost, BOW);
  assert.equal(strike({ foe: { plan: [guard, hit('h1')] } }).lost, BLADE, 'attacking opens up');
});

test('violet skill ignores walls, cover and guard, and reaches farther', () => {
  const power = Math.round(BOW * R.skillPower.violet);
  const violet = gear('bow', 'violet');
  const skill = lens();
  assert.equal(strike({ hero: violet, foe: { key: '7,4', plan: [{ type: 'guard' }] }, action: skill, tiles: { '6,4': 'cover', '5,4': 'wall' } }).lost, power);
  // One step farther than the plain bow reaches.
  assert.equal(strike({ hero: { ...violet, key: `${RANGE - 1},4` }, foe: { key: '-2,4', facing: E }, action: skill }).lost, power);
  const spear = gear('spear', 'violet');
  assert.equal(strike({ hero: spear, foe: { key: '7,4' }, action: lens(), tiles: { '5,4': 'wall' } }).lost, Math.round(20 * R.skillPower.violet));
  assert.equal(strike({ hero: spear, foe: { key: '6,4' }, action: hit(), tiles: { '5,4': 'wall' } }).lost, 0);
});

test('control ignores resists, steadfast blocks it, slow makes moves dearer', () => {
  const stun = { hero: gear('blade', 'yellow'), action: lens() };
  assert.equal(of(strike({ ...stun, foe: { resist: 'red' } }).r, 'stun').length, 1);
  const tough = { loadout: gear('blade', 'red', 'red', 'yellow').loadout, plan: [{ type: 'jacket' }] };
  assert.equal(of(strike({ ...stun, foe: tough }).r, 'stun').length, 0);
  const { b } = strike({ hero: gear('blade', 'blue'), action: lens() });
  assert.equal(B.cost(b, by(b, 'v1'), step('6,4')), 3);
  const idle = () => { by(b, 'v1').plan = []; B.resolve(b); };
  idle();
  assert.equal(B.cost(b, by(b, 'v1'), step('6,4')), 2);
  assert.deepEqual([by(b, 'h1').cooldowns.skill, b.turn], [1, 3]);
  idle();
  assert.equal(by(b, 'h1').cooldowns.skill, 0);
});

test('dash jumps over walls and units; heal is limited', () => {
  const b = arena({ hero: { ...gear('blade', 'red', 'red', 'violet'), hp: 20 }, tiles: { '6,4': 'wall' } });
  must(B.setPlan(b, 'h1', [{ type: 'jacket', to: '7,4' }, { type: 'heal' }, { type: 'heal' }]));
  const r = B.resolve(b);
  assert.equal(after(r, 'h1').key, '7,4');
  assert.deepEqual([after(r, 'h1').hp, after(r, 'h1').healLeft], [80 - Math.round(BLADE * R.opportunity), 0]);
  assert.equal(B.setPlan(b, 'h1', [{ type: 'heal' }]).ok, false);
});

test('bots never read the plan of the player', () => {
  for (const scenario of ['duel', 'hunt', 'beacon']) for (let seed = 1; seed <= 5; seed++) {
    const a = B.create({ scenario, seed });
    const b = clone(a);
    must(B.setPlan(a, 'h1', B.botPlan(a, 'h1')));
    must(B.setPlan(b, 'h1', [{ type: 'guard' }]));
    for (const u of a.units) if (u.id !== 'h1') {
      assert.deepEqual(u.plan, by(b, u.id).plan);
      assert.deepEqual(B.botPlan(a, u.id), B.botPlan(b, u.id), `${scenario} ${seed} ${u.id}`);
    }
    if (a.units[1].team === 'hero') must(B.control(a, 'h2'));
    for (const u of a.units) if (u.team === 'void') assert.deepEqual(u.plan, by(b, u.id).plan);
  }
});

test('switching control: the released hero gets a bot plan, no stale actions', () => {
  const b = B.create({ scenario: 'hunt', seed: 2 });
  must(B.setPlan(b, 'h1', [{ type: 'wait' }]));
  must(B.control(b, 'h2'));
  assert.equal(b.controlled, 'h2');
  assert.deepEqual(by(b, 'h2').plan, []);
  assert.notDeepEqual(by(b, 'h1').plan, [{ type: 'wait' }]);
  assert.equal(B.preview(b, 'h1', by(b, 'h1').plan).valid, true);
  assert.equal(B.setPlan(b, 'h1', []).ok, false);
  by(b, 'h3').alive = false; by(b, 'h3').hp = 0;
  assert.equal(B.control(b, 'h3').ok, false);
  B.resolve(b);
  assert.equal(b.turn, 2);
  assert.deepEqual(by(b, 'h2').plan, []);
  assert.ok(by(b, 'h1').plan.length > 0);
});

test('the battle goes on when the controlled hero dies, and resolve after the end is a no-op', () => {
  const b = B.create({ scenario: 'hunt', seed: 3 });
  Object.assign(by(b, 'h1'), { hp: 0, alive: false });
  for (let i = 0; i < 25 && b.status === 'planning'; i++) B.resolve(b);
  assert.notEqual(b.status, 'planning');
  const before = JSON.stringify(b);
  assert.deepEqual(B.resolve(b), b.log.at(-1));
  assert.equal(B.setPlan(b, 'h1', []).ok, false);
  assert.equal(B.control(b, 'h2').ok, false);
  assert.equal(JSON.stringify(b), before);
});

test('beacon: falls = lost, all heroes dead = lost, waves cleared = won, holding out = won', () => {
  const make = () => B.create({ scenario: 'beacon', seed: 4 });
  const kill = (b, team) => { for (const u of b.units) if (u.team === team) { u.hp = 0; u.alive = false; } };
  const fall = make();
  const foe = fall.units.find((u) => u.team === 'void');
  fall.beacon.hp = 1;
  foe.key = VS.neighbor(fall.beacon.key, 0); foe.kind = 'hound'; foe.plan = [hit('beacon')];
  for (const u of fall.units) if (u !== foe) u.plan = [];
  for (const u of fall.units) if (u !== foe && u.key === foe.key) u.key = VS.neighbor(foe.key, 0);
  B.resolve(fall);
  assert.deepEqual([fall.status, fall.beacon.hp], ['lost', 0]);
  const dead = make(); kill(dead, 'hero'); B.resolve(dead);
  assert.equal(dead.status, 'lost');
  const waves = make();
  const total = waves.wavesLeft;
  assert.ok(total >= 1);
  for (let i = 0; i < total; i++) { kill(waves, 'void'); B.resolve(waves); assert.equal(waves.status, 'planning'); assert.ok(waves.units.some((u) => u.team === 'void' && u.alive)); }
  assert.equal(waves.wavesLeft, 0);
  kill(waves, 'void'); B.resolve(waves);
  assert.equal(waves.status, 'won');
  const hold = make(); hold.turn = R.maxTurns; hold.wavesLeft = 0;
  for (const u of hold.units) u.plan = [];
  B.resolve(hold);
  assert.equal(hold.status, 'won');
});

test('summary explains the outcome in Russian', () => {
  for (const { id } of B.SCENARIOS) for (const seed of [1, 2, 3]) {
    const b = play(B.create({ scenario: id, seed }));
    const s = B.summary(b);
    assert.match(s.headline, /[а-яё]/i);
    assert.ok(s.reasons.length >= 2 && s.reasons.every((x) => /[а-яё]/i.test(x)));
    const hero = s.damage.find((d) => d.unit === 'h1');
    assert.ok(hero.dealt >= 0 && hero.taken >= 0 && hero.wasted >= 0);
    const lost = b.log.flatMap((t) => t.events).filter((e) => ['hit', 'opportunity'].includes(e.type) && e.unit === 'h1').reduce((x, e) => x + e.amount, 0);
    assert.equal(hero.dealt, lost);
  }
});

test('random legal play and control switches never break a battle', () => {
  let x = 12345;
  const rnd = (n) => { x = (Math.imul(x, 1103515245) + 12345) & 0x7fffffff; return (x >> 8) % n; };
  for (const { id } of B.SCENARIOS) for (let seed = 1; seed <= 12; seed++) {
    const b = B.create({ scenario: id, seed, loadout: B.PRESETS[seed % 8] });
    while (b.status === 'planning') {
      const mates = b.units.filter((u) => u.team === 'hero' && u.alive);
      const other = mates[rnd(mates.length)];
      if (other.id !== b.controlled) must(B.control(b, other.id));
      const plan = [];
      for (let i = 0; i < 6; i++) {
        const o = B.options(b, b.controlled, plan);
        const list = [
          ...o.moves.map((to) => ({ type: 'step', to })), ...o.runs.map((to) => ({ type: 'run', to })),
          ...o.attacks.map(({ target }) => hit(target)), ...o.skills.map(({ target }) => ({ type: 'skill', ...(target && { target }) })), ...o.dashes.map((to) => ({ type: 'jacket', to })),
          ...o.rush.map(({ target }) => rush(target)), ...o.retreats.map(retreat),
          ...['guard', 'heal', 'wait'].filter((t) => o.actions[t].ok).map((type) => ({ type })),
          ...(o.actions.jacket.ok && by(b, b.controlled).loadout.jacket !== 'violet' ? [{ type: 'jacket' }] : []),
        ];
        if (!list.length) break;
        plan.push(list[rnd(list.length)]);
        // Everything offered must be accepted.
        assert.deepEqual(B.preview(b, b.controlled, plan).reason, null);
      }
      must(B.setPlan(b, b.controlled, plan));
      B.resolve(b);
      assertSound(b);
    }
    assert.ok(b.log.length <= R.maxTurns);
  }
});

test('the battle works without the world engine', () => {
  const fs = require('node:fs');
  const vm = require('node:vm');
  const path = require('node:path');
  const ctx = vm.createContext({});
  for (const f of ['hex', 'battle/rules', 'battle/ai', 'battle/engine']) vm.runInContext(fs.readFileSync(path.join(__dirname, `../src/${f}.js`), 'utf8'), ctx);
  const alone = vm.runInContext('JSON.stringify([VoidSim.LENSES, VoidSim.battle.SCENARIOS.map((s) => VoidSim.battle.autoplay({ scenario: s.id, seed: 3 }))])', ctx);
  assert.equal(alone, JSON.stringify([VS.LENSES, B.SCENARIOS.map((s) => B.autoplay({ scenario: s.id, seed: 3 }))]));
});

test('options list every living enemy, warn about misses and agree with resolve', () => {
  const tiles = { '6,4': 'wall' };
  const b = arena({ hero: gear('bow', 'violet'), foes: [{ key: '7,4' }, { key: '4,6' }, { key: '11,2' }, { key: '3,4', hp: 0, alive: false }], tiles });
  const entry = (plan, id, kind = 'attacks') => B.options(b, 'h1', plan)[kind].find((a) => a.target === id);
  assert.deepEqual(B.options(b, 'h1', []).attacks.map((a) => a.target), ['v1', 'v2', 'v3']);
  assert.equal(entry([], 'v1').problem, 'цель за стеной');
  assert.deepEqual(entry([], 'v1').area, ['7,4']);
  assert.equal(Object.hasOwn(entry([], 'v1', 'skills'), 'problem'), false, 'violet sees through walls');
  assert.equal(Object.hasOwn(entry([], 'v2'), 'problem'), false);
  assert.match(entry([], 'v3').problem, /цель дальше/);
  assert.equal(Object.hasOwn(entry([step('5,4'), step('6,3')], 'v1'), 'problem'), false);
  const p = B.preview(b, 'h1', [hit('v3')]);
  assert.deepEqual([p.valid, p.steps[0].target, p.steps[0].area], [true, 'v3', ['11,2']]);
  for (const plan of [[], [step('5,4')], [step('5,4'), step('6,3')], [step('3,5')]]) {
    for (const [type, kind] of [['attack', 'attacks'], ['skill', 'skills']]) for (const a of B.options(b, 'h1', plan)[kind]) {
      const c = clone(b);
      must(B.setPlan(c, 'h1', [...plan, { type, target: a.target }]));
      assert.equal(of(B.resolve(c), 'miss')[0]?.reason, a.problem, `${plan.length} ${type} ${a.target}`);
      const f = B.forecast(b, 'h1', plan, { type, target: a.target }).find((x) => x.target === a.target);
      assert.deepEqual([f.problem, f.amount > 0], [a.problem, !a.problem]);
    }
  }
});

test('forecast knows the red jacket, ice shield, dropping run, guard, cover and back', () => {
  const see = (over, plan = [], action = hit(), hero = {}) => {
    const b = arena({ hero, foes: [over], tiles: { '7,4': 'cover' } });
    const before = JSON.stringify(b);
    const r = B.forecast(b, 'h1', plan, action);
    assert.equal(JSON.stringify(b), before);
    return r;
  };
  assert.deepEqual(see({}), [{ target: 'v1', amount: BLADE, mods: [] }]);
  assert.equal(see({}, [{ type: 'jacket' }])[0].amount, Math.round(BLADE * R.rageDealt));
  assert.equal(see({ shield: 10, effects: [{ type: 'armor', until: 2 }] })[0].amount, BLADE - 10);
  assert.equal(see({ shield: 30, effects: [{ type: 'armor', until: 2 }] }, [hit()])[0].amount, 2 * BLADE - 30, 'the first blow already ate the shield');
  assert.equal(see({ effects: [{ type: 'run', until: 2 }] })[0].amount, BLADE);
  assert.equal(see({ effects: [{ type: 'run', until: 2 }, { type: 'stun', until: 2, slots: 3 }] })[0].amount, Math.round(BLADE * R.runVulnerable));
  assert.equal(see({ effects: [{ type: 'guard', until: null }] })[0].amount, Math.round(BLADE * R.guard));
  assert.equal(see({ key: '8,4', effects: [{ type: 'guard', until: null }] }, [], hit(), gear('bow'))[0].amount, Math.round(BOW * R.guardCover));
  assert.deepEqual(see({ facing: E })[0].mods, ['в спину']);
  assert.deepEqual(see({ key: '7,7' }), [{ target: 'v1', amount: 0, mods: [], problem: 'цель дальше 1 гекса' }]);
  assert.equal(see({ hp: 20 }, [hit()])[0].problem, 'цель уже повержена');
  assert.deepEqual(see({}, [], { type: 'guard' }), []);
  assert.deepEqual(see({}, wait(9), hit()), []);
  // Planning into a hex the enemy is expected to leave still shows the blow from there.
  const two = arena({ foes: [{}, { key: '6,4' }] });
  assert.deepEqual(B.forecast(two, 'h1', [step('5,4')], hit('v2')).map((f) => f.target), ['v2']);
});

test('options and forecast agree with resolve against idle targets', () => {
  let compared = 0;
  for (let seed = 1; seed <= 24; seed++) {
    const b = B.create({ scenario: 'hunt', seed, loadout: B.PRESETS[seed % 8] });
    for (let i = 0; i < 2; i++) { must(B.setPlan(b, 'h1', B.botPlan(b, 'h1'))); B.resolve(b); }
    if (b.status !== 'planning' || !by(b, 'h1').alive) continue;
    b.units = b.units.filter((u) => u.team === 'void' || u.id === 'h1');
    for (const u of b.units) u.plan = [];
    const o0 = B.options(b, 'h1', []);
    const prefixes = [[], ...o0.moves.filter((k) => !b.units.some((u) => u.alive && u.key === k)).map((k) => [step(k)])];
    for (const plan of prefixes) {
      const o = B.options(b, 'h1', plan);
      const list = [...o.attacks.map((a) => ['attack', a]), ...o.skills.map((a) => ['skill', a])];
      for (const [type, { area, target, problem }] of list) {
        const foes = b.units.filter((u) => u.alive && u.team === 'void' && area.includes(u.key)).map((u) => u.id).sort();
        const action = { type, ...(target && { target }) };
        const f = B.forecast(b, 'h1', plan, action);
        if (problem) { assert.deepEqual(f, [{ target, amount: 0, mods: [], problem }]); continue; }
        assert.deepEqual(f.map((x) => x.target).sort(), foes);
        if (!foes.length) continue;
        const c = clone(b);
        must(B.setPlan(c, 'h1', [...plan, action]));
        const hits = of(B.resolve(c), 'hit').filter((e) => e.unit === 'h1');
        assert.deepEqual(f, hits.map((e) => ({ target: e.target, amount: e.amount, mods: e.mods })));
        compared++;
      }
    }
  }
  assert.ok(compared > 40, String(compared));
});

test('the duel opponent depends on the seed, not on the player build', () => {
  let bumped = 0;
  for (let seed = 1; seed <= 30; seed++) {
    const rivals = B.PRESETS.map((p) => B.create({ scenario: 'duel', seed, loadout: p }).units[1].loadout);
    const same = (l, p) => ['weapon', 'skill', 'damage', 'jacket'].every((s) => l[s] === p[s]);
    const ids = rivals.map((l) => B.PRESETS.findIndex((p) => same(l, p)));
    const main = ids[(ids.findIndex((x, i) => ids.filter((y) => y === x).length > 1))];
    ids.forEach((x, i) => {
      if (i === main) { assert.equal(x, (main + 1) % 8); bumped++; } else assert.equal(x, main);
    });
  }
  assert.equal(bumped, 30);
});

test('simultaneous damage is credited fairly; overkill and blocked shots are not misses', () => {
  const b = arena({ hero: { hp: 100 }, foes: [{ hp: BLADE }] });
  b.units.push({ ...clone(b.units[0]), id: 'h2', name: 'Второй', key: '6,4', facing: W, plan: [hit()] });
  by(b, 'v1').facing = 2;
  must(B.setPlan(b, 'h1', [hit()]));
  const r = B.resolve(b);
  const rows = Object.fromEntries(B.summary(b).damage.map((d) => [d.unit, d]));
  assert.equal(rows.h1.dealt + rows.h2.dealt, BLADE);
  assert.ok(rows.h1.dealt > 0 && rows.h2.dealt > 0);
  const thrown = rows.h1.dealt + rows.h1.overkill + rows.h2.dealt + rows.h2.overkill;
  assert.ok(thrown >= 44);
  assert.deepEqual([rows.h1.wasted, rows.h2.wasted], [0, 0]);
  assert.equal(of(r, 'hit').at(-1).hp, 0);
  assert.ok(!B.summary(b).reasons.some((x) => /[Мм]имо/.test(x)));
  assert.ok(B.summary(b).reasons.some((x) => /лишн/i.test(x)));

  const wall = arena({ hero: gear('bow'), foes: [{ key: '7,4' }], tiles: { '6,4': 'wall' } });
  must(B.setPlan(wall, 'h1', [hit()]));
  B.resolve(wall);
  const text = B.summary(wall).reasons.join(' ');
  assert.doesNotMatch(text, /далеко/);
  assert.match(text, /за стеной/);
});

test('turn results remember who was controlled and how many waves were left', () => {
  const b = B.create({ scenario: 'beacon', seed: 2 });
  must(B.control(b, 'h2'));
  const left = b.wavesLeft;
  for (const u of b.units) if (u.team === 'void') { u.hp = 0; u.alive = false; }
  const r = B.resolve(b);
  assert.deepEqual([r.controlled, r.wavesLeft, b.wavesLeft], ['h2', left, left - 1]);
  const d = B.resolve(B.create({ scenario: 'duel', seed: 2 }));
  assert.deepEqual([d.controlled, d.wavesLeft], ['h1', 0]);
});

test('steadfast text and the intent of a lone red jacket', () => {
  assert.doesNotMatch(B.JACKETS.yellow.text, /Снимает оглушение/);
  const intent = (jacket, plan) => { const b = arena({ hero: gear('blade', 'red', 'red', jacket) }); must(B.setPlan(b, 'h1', plan)); return by(b, 'h1').intent; };
  assert.equal(intent('red', [{ type: 'jacket' }]), 'skill');
  assert.equal(intent('blue', [{ type: 'jacket' }]), 'guard');
  assert.equal(intent('red', [{ type: 'jacket' }, step('4,3')]), 'move');
});

test('melee "Рассечение" has no direction and keeps the facing', () => {
  const b = arena({ hero: { ...gear('spear', 'red'), facing: 2 } });
  const [o] = B.options(b, 'h1', []).skills;
  assert.deepEqual(Object.keys(o), ['area']);
  for (const action of [{ type: 'skill' }, lens()]) {
    const c = clone(b);
    must(B.setPlan(c, 'h1', [action]));
    assert.equal(after(B.resolve(c), 'h1').facing, 2);
  }
});

test('bots ignore the plan of the player on later turns too', () => {
  for (const scenario of ['duel', 'hunt', 'beacon']) for (let seed = 1; seed <= 4; seed++) {
    const b = B.create({ scenario, seed });
    for (let turn = 1; turn <= 5 && b.status === 'planning' && by(b, 'h1').alive; turn++) {
      const real = B.botPlan(b, 'h1');
      const plans = [real, [], [{ type: 'guard' }], B.options(b, 'h1', []).moves.slice(0, 1).map(step)].map((plan) => {
        must(B.setPlan(b, 'h1', plan));
        return b.units.filter((u) => u.id !== 'h1').map((u) => B.botPlan(b, u.id));
      });
      for (const p of plans) assert.deepEqual(p, plans[0], `${scenario} ${seed} ${turn}`);
      must(B.setPlan(b, 'h1', real));
      B.resolve(b);
    }
  }
});

test('the order of units does not matter', () => {
  const sorted = (list) => [...list].sort((a, c) => (a.id < c.id ? -1 : 1));
  for (const { id } of B.SCENARIOS) for (let seed = 1; seed <= 6; seed++) {
    const a = B.create({ scenario: id, seed });
    for (let i = 0; i < 6 && a.status === 'planning'; i++) {
      if (by(a, 'h1').alive) must(B.setPlan(a, 'h1', B.botPlan(a, 'h1')));
      const c = clone(a);
      c.units.reverse();
      const [ra, rc] = [B.resolve(a), B.resolve(c)];
      assert.deepEqual(rc.events, ra.events);
      assert.deepEqual(sorted(c.units), sorted(a.units));
      assert.deepEqual([c.stats, c.beacon, c.status, c.rng], [a.stats, a.beacon, a.status, a.rng]);
    }
  }
});

// --- Rush, opportunity attacks, careful step ---------------------------------

const rush = (target = 'v1') => ({ type: 'rush', target });
const retreat = (to) => ({ type: 'retreat', to });
const HALF = R.opportunity;
// Plays one turn and returns the result with a few shortcuts.
const turnOf = ({ hero, foes, tiles, plan = [], reversed = false }) => {
  const b = arena({ hero, foes, tiles });
  must(B.setPlan(b, 'h1', plan));
  if (reversed) b.units.reverse();
  const r = B.resolve(b);
  return { b, r, h: after(r, 'h1'), v: after(r, 'v1'), chance: of(r, 'opportunity'), ran: r.events.filter((e) => e.unit === 'h1' && e.type === 'step' && e.rush) };
};

test('rush closes in during the wind-up and follows a target that steps away', () => {
  const near = turnOf({ foes: [{ key: '8,4' }], plan: [rush(), hit()] });
  assert.deepEqual([near.h.key, near.v.hp, near.ran.map((e) => e.slot)], ['7,4', 100 - BLADE, [1, 2, 3]]);
  const away = { foes: [{ plan: [step('6,4'), step('7,4')] }] };
  const chase = turnOf({ ...away, plan: [rush(), hit()] });
  assert.equal(chase.v.hp, 100 - Math.round(BLADE * R.back), 'it turned its back');
  assert.deepEqual(chase.ran.map((e) => [e.slot, e.from, e.to]), [[2, '4,4', '5,4'], [4, '5,4', '6,4']]);
  assert.equal(of(chase.r, 'rush')[0].target, 'v1');
  assert.ok(of(turnOf({ ...away, plan: [hit()] }).r, 'miss').length, 'without a rush the same blow misses');
  // The spear stops as soon as the target is on a line within reach.
  const spear = turnOf({ hero: gear('spear'), foes: [{ key: '7,4' }], plan: [rush(), hit()] });
  assert.deepEqual([spear.h.key, spear.v.hp], ['5,4', 80]);
  const bent = turnOf({ hero: gear('spear'), foes: [{ key: '5,5' }], plan: [rush(), hit()] });
  assert.deepEqual([bent.ran.length, bent.v.hp], [1, 80]);
  // "Рассечение" of a spear strikes neighbors only, so the rush comes closer for it.
  const sweep = turnOf({ hero: gear('spear'), foes: [{ key: '7,4' }], plan: [rush(), { type: 'skill' }] });
  assert.deepEqual([sweep.h.key, sweep.v.hp], ['6,4', 80]);
  assert.ok(!near.h.effects.some((e) => e.type === 'run'), 'a rush is not a run');
});

test('rush is limited to its hexes and a faster target is missed', () => {
  const far = turnOf({ foes: [{ plan: ['6,4', '7,4', '8,4', '9,4', '10,4'].map(run) }], plan: [rush(), ...wait(2), hit()] });
  assert.equal(far.ran.length, R.rushHexes);
  assert.match(of(far.r, 'miss')[0].reason, /дальше/);
  const idle = turnOf({ foes: [{ key: '10,4' }], plan: [rush()] });
  assert.equal(idle.h.key, '7,4', 'a rush at the end of a plan still runs');
});

test('stun and slow stop a rush, and it cannot start while slowed', () => {
  for (const [skill, word] of [['yellow', /оглушен/], ['blue', /замедл/]]) {
    const t = turnOf({ foes: [{ key: '10,4' }, { key: '4,7', ...gear('bow', skill), plan: [lens('h1')] }], plan: [...wait(3), rush(), ...wait(6)] });
    assert.equal(t.h.key, '5,4', skill);
    const [stop] = of(t.r, 'skip').filter((e) => e.rush);
    assert.match(stop.text, word);
    assert.equal(stop.slot, 5);
  }
  const slowed = { effects: [{ type: 'slow', until: 1 }], ...gear('blade', 'red', 'red', 'yellow') };
  const b = arena({ hero: slowed, foes: [{ key: '8,4' }] });
  const o = B.options(b, 'h1', []);
  assert.deepEqual([o.rush, o.actions.rush.ok], [[], false]);
  assert.match(o.actions.rush.reason, /[Зз]амедл/);
  assert.equal(B.preview(b, 'h1', [{ type: 'jacket' }, rush(), hit()]).valid, true);
});

test('a blocked rush keeps its hexes and goes on when the way is free', () => {
  const tiles = Object.fromEntries(['5,3', '4,3', '3,4', '3,5', '4,5'].map((k) => [k, 'wall']));
  const t = turnOf({ foes: [{ key: '9,4' }, { key: '5,4', plan: [...wait(3), step('6,3')] }], tiles, plan: [rush(), ...wait(9)] });
  assert.deepEqual(t.ran.map((e) => [e.slot, e.to]), [[5, '5,4'], [6, '6,4'], [7, '7,4']]);
  assert.equal(of(t.r, 'skip').filter((e) => e.rush).length, 1);
});

test('rush rules: weapon, once per turn, no guard, a free slot, a living enemy', () => {
  const b = arena({ foes: [{ key: '8,4' }, { key: '9,4', alive: false, hp: 0 }] });
  const bow = arena({ hero: gear('bow') });
  const guard = { type: 'guard' };
  for (const [battle, plan] of [[bow, [rush()]], [b, [rush(), rush()]], [b, [rush(), guard]], [b, [guard, rush()]], [b, [...wait(10), rush()]], [b, [rush('v2')]], [b, [rush('h1')]], [b, [{ type: 'rush' }]]]) {
    const p = B.preview(battle, 'h1', plan);
    assert.equal(p.valid, false, JSON.stringify(plan));
    assert.match(p.reason, /[а-яё]/i);
  }
  assert.deepEqual(B.options(b, 'h1', []).rush, [{ target: 'v1' }]);
  assert.deepEqual(B.options(b, 'h1', []).actions.rush, { ok: true, reason: null, cost: 0 });
  assert.deepEqual(B.options(b, 'h1', [guard]).rush, []);
  assert.equal(B.options(b, 'h1', [rush()]).actions.guard.ok, false);
  assert.deepEqual([B.options(bow, 'h1', []).rush, B.options(bow, 'h1', []).actions.rush.ok], [[], false]);
});

test('preview, options and forecast include the approach of a planned rush', () => {
  const b = arena({ foes: [{ key: '8,4' }, { key: '10,4' }] });
  const p = B.preview(b, 'h1', [{ type: 'wait' }, rush(), hit()]);
  assert.deepEqual([p.used, p.steps[1].startSlot, p.steps[1].endSlot, p.steps[1].target, p.steps[1].path], [4, 2, 2, 'v1', ['5,4', '6,4', '7,4']]);
  assert.deepEqual([p.steps[1].at, p.steps[2].at, p.end], ['4,4', '7,4', '7,4']);
  const problem = (plan, id) => B.options(b, 'h1', plan).attacks.find((a) => a.target === id).problem;
  assert.match(problem([], 'v1'), /дальше/);
  assert.equal(problem([rush()], 'v1'), undefined);
  assert.match(problem([rush()], 'v2'), /дальше/);
  assert.deepEqual(B.forecast(b, 'h1', [rush()], hit()), [{ target: 'v1', amount: BLADE, mods: [] }]);
  assert.match(B.forecast(b, 'h1', [rush('v2')], hit('v2'))[0].problem, /дальше/);
});

test('an own step goes first, the rush waits for it', () => {
  const t = turnOf({ foes: [{ key: '7,4' }], plan: [rush(), step('4,3'), hit()] });
  assert.deepEqual(t.ran.map((e) => e.slot), [3, 4, 5]);
  assert.equal(t.r.events.find((e) => e.type === 'step').to, '4,3');
  assert.equal(t.v.hp, 100 - BLADE);
});

test('two rushes toward each other meet instead of blocking each other', () => {
  for (const reversed of [false, true]) {
    const t = turnOf({ foes: [{ key: '6,4', plan: [rush('h1'), hit('h1')] }], plan: [rush(), hit()], reversed });
    assert.equal(VS.distance(t.h.key, t.v.key), 1);
    assert.deepEqual([t.h.hp, t.v.hp], [100 - BLADE, 100 - BLADE]);
    assert.equal(of(t.r, 'bounce').length, 1);
  }
});

test('leaving contact provokes one blow per attacker and turn', () => {
  const t = turnOf({ hero: { facing: W }, foes: [{ facing: E, plan: [step('6,4'), step('5,4'), step('6,4')] }] });
  assert.equal(t.chance.length, 1);
  assert.deepEqual([t.chance[0].slot, t.chance[0].unit, t.chance[0].target, t.chance[0].amount], [2, 'h1', 'v1', Math.round(BLADE * HALF)], 'no back bonus');
  assert.equal(t.v.key, '6,4');
  assert.equal(t.h.facing, W);
  assert.deepEqual([t.b.stats.h1.dealt, t.b.stats.h1.opportunity], [Math.round(BLADE * HALF), Math.round(BLADE * HALF)]);
  const lost = (foe, hero) => 100 - turnOf({ hero, foes: [foe] }).v.hp;
  assert.equal(lost({ weak: 'red', plan: [step('6,4')] }), Math.round(BLADE * HALF * R.weak));
  assert.equal(lost({ shield: 25, effects: [{ type: 'armor', until: 2 }], plan: [step('6,4')] }), 0);
  assert.equal(lost({ ...gear('bow', 'red', 'red', 'violet'), plan: [{ type: 'jacket', to: '7,4' }] }), Math.round(BLADE * HALF), 'a jump');
  assert.equal(lost({ plan: [step('5,3')] }), 0, 'still in contact');
  assert.equal(lost({ plan: [retreat('6,4')] }), 0, 'careful step');
  assert.equal(lost({ plan: [step('6,4')] }, gear('bow')), 0, 'bows do not strike');
  assert.equal(lost({ plan: [step('6,4')] }, { effects: [{ type: 'stun', until: 1, slots: 2 }] }), 0, 'stunned, last slot included');
  assert.equal(lost({ key: '6,4', plan: [step('7,4')] }, gear('spear')), 0, 'the spear needs contact too');
  assert.equal(lost({ plan: [step('6,4')] }, gear('spear')), Math.round(20 * HALF));
  for (const kind of ['hound', 'brute']) {
    const c = turnOf({ foes: [{ kind, loadout: null }], plan: [step('3,4')] });
    assert.equal(100 - c.h.hp, Math.round(B.KINDS[kind].weapon.damage * HALF), kind);
  }
  assert.equal(turnOf({ foes: [{ kind: 'spitter', loadout: null }], plan: [step('3,4')] }).chance.length, 0);
});

test('a rush past an enemy provokes; bounces and mutual parting do not', () => {
  const past = turnOf({ foes: [{ key: '8,4' }, { key: '3,4' }], plan: [rush()] });
  assert.deepEqual(past.chance.map((e) => [e.unit, e.target]), [['v2', 'h1']]);
  const bounce = turnOf({ foes: [{ plan: [step('6,4')] }, { key: '7,4', plan: [step('6,4')] }] });
  assert.deepEqual([of(bounce.r, 'bounce').length, bounce.chance.length], [2, 0]);
  const apart = turnOf({ foes: [{ plan: [step('6,4')] }], plan: [step('3,4')] });
  assert.equal(apart.chance.length, 0);
  // The attacker sidesteps and stays next to the old place; only the other one left.
  const side1 = turnOf({ foes: [{ plan: [step('6,4')] }], plan: [step('4,5')] });
  assert.deepEqual(side1.chance.map((e) => [e.unit, e.target]), [['h1', 'v1']]);
  // Following in the same slot keeps contact.
  assert.equal(turnOf({ foes: [{ plan: [step('6,4')] }], plan: [step('5,4')] }).chance.length, 0);
});

test('an opportunity blow can kill in the middle of a walk', () => {
  const t = turnOf({ foes: [{ hp: 5, plan: [step('6,4'), step('7,4'), step('8,4')] }, { key: '9,4' }] });
  assert.deepEqual([t.v.alive, t.v.key, t.chance[0].amount, t.chance[0].hp], [false, '6,4', 5, 0]);
  assert.equal(of(t.r, 'step').length, 1);
  // The blow comes before strikes: a rusher killed on the way does not strike in that slot.
  const r = turnOf({ hero: { hp: 5 }, foes: [{ key: '5,3' }, { key: '3,5' }], plan: [...wait(1), rush(), hit()] });
  assert.equal(r.h.alive, true, 'no move is needed, nothing provokes');
  // An order at someone already dead stays a miss, also after a rush.
  const dead = turnOf({ foes: [{ hp: BLADE }, { key: '5,3' }], plan: [rush(), hit(), hit()] });
  assert.equal(of(dead.r, 'miss')[0].reason, 'цель уже повержена');
  assert.equal(after(dead.r, 'v2').hp, 100 - BLADE);
});

test('careful step costs three slots for every weapon', () => {
  for (const weapon of ['blade', 'spear', 'bow']) {
    const b = arena({ hero: gear(weapon), tiles: { '3,4': 'wall' } });
    const o = B.options(b, 'h1', []);
    assert.deepEqual([o.actions.retreat.cost, o.retreats.includes('3,4'), o.retreats.includes('3,5')], [3, false, true]);
    must(B.setPlan(b, 'h1', [retreat('3,5')]));
    const r = B.resolve(b);
    assert.deepEqual([of(r, 'retreat')[0].slot, after(r, 'h1').key, of(r, 'opportunity').length], [3, '3,5', 0]);
  }
});

test('rushes and opportunity blows do not depend on the order of units', () => {
  const setup = (reversed) => turnOf({
    hero: gear('spear'), reversed,
    foes: [{ key: '7,4', plan: [rush('h1'), hit('h1')] }, { key: '5,3', plan: [step('6,2'), rush('h1'), hit('h1')] }, { key: '3,4', plan: [step('2,4'), rush('h1'), hit('h1')] }, { key: '4,6', plan: [rush('h1'), hit('h1')] }],
    plan: [step('4,3'), rush(), hit()],
  });
  const [a, c] = [setup(false), setup(true)];
  assert.deepEqual(c.r.events, a.r.events);
  assert.ok(a.r.events.some((e) => e.rush));
});

test('turn results time every action of every unit', () => {
  const acts = (r, id) => r.actions.filter((a) => a.unit === id).map(({ unit, ...a }) => a);
  const t = turnOf({ hero: gear('blade', 'yellow'), foes: [{ plan: [...wait(3), { type: 'guard' }] }, { key: '10,4', plan: [step('9,4')] }], plan: [rush(), lens(), step('4,3'), hit(), wait(1)[0]] });
  assert.deepEqual(acts(t.r, 'h1'), [
    { type: 'rush', target: 'v1', start: 1, end: 10, done: true },
    { type: 'skill', target: 'v1', start: 1, end: 4, done: true },
    { type: 'step', to: '4,3', start: 5, end: 6, done: true },
    { type: 'attack', target: 'v1', start: 7, end: 9, done: true },
    { type: 'wait', start: 10, end: 10, done: true },
  ]);
  // The stun lands in slot 4 and holds the guard that began there.
  assert.deepEqual(acts(t.r, 'v1').at(-1), { type: 'guard', start: 4, end: 5 + R.stunSlots, done: true, paused: Array.from({ length: R.stunSlots }, (_, i) => 5 + i) });
  assert.deepEqual(acts(t.r, 'v2'), [{ type: 'step', to: '9,4', start: 1, end: 2, done: true }]);
  // Death breaks an action off; what never began is absent.
  const dead = turnOf({ foes: [{ hp: 5, plan: [...wait(1), hit('h1'), { type: 'guard' }] }, { key: '10,4' }], plan: [hit()] });
  assert.deepEqual(acts(dead.r, 'v1').at(-1), { type: 'attack', target: 'h1', start: 2, end: 3, done: false });
  // The end of the turn does too, and a rush ends when its hexes are spent.
  const late = turnOf({ foes: [{ key: '10,4' }, { key: '4,7', ...gear('bow', 'yellow'), plan: [lens('h1')] }], plan: [rush(), ...wait(8), step('7,3')] });
  assert.deepEqual(acts(late.r, 'h1')[0], { type: 'rush', target: 'v1', start: 1, end: 3, done: true });
  assert.equal(late.r.actions.some((a) => a.type === 'step' && a.unit === 'h1'), false);
  for (const { id } of B.SCENARIOS) for (const r of play(B.create({ scenario: id, seed: 2 })).log) for (const a of r.actions) {
    assert.ok(a.start >= 1 && a.end >= a.start && a.end <= R.slots && (a.paused ?? []).every((s) => s >= a.start && s <= a.end));
  }
});

test('every bot plan is legal', () => {
  for (const { id } of B.SCENARIOS) for (let seed = 1; seed <= 12; seed++) {
    const b = B.create({ scenario: id, seed, loadout: B.PRESETS[seed % 8] });
    const check = () => { for (const u of b.units) if (u.alive && u.id !== b.controlled) assert.equal(B.preview(b, u.id, u.plan).reason, null, `${id} ${seed} ${b.turn} ${JSON.stringify(u.plan)}`); };
    check();
    play(b, check);
  }
});
