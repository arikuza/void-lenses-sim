// Battle catalog: every tunable number, the builds, the scenarios, and board geometry.
(() => {
  const VS = (globalThis.VoidSim ??= {});
  const B = (VS.battle ??= {});

  // The battle page does not load the world engine; both use the same four lenses.
  VS.LENSES ??= {
    red: { name: 'Красная', color: '#e0614f' },
    yellow: { name: 'Жёлтая', color: '#e8bd4e' },
    blue: { name: 'Синяя', color: '#5b93df' },
    violet: { name: 'Фиолетовая', color: '#a277dc' },
  };

  // mulberry32 over holder.rng, a plain number that is saved with the battle.
  B.rand = (holder) => {
    holder.rng = (holder.rng + 0x6d2b79f5) | 0;
    let t = holder.rng;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  B.RULES = {
    cols: 13,
    rows: 9,
    slots: 10,
    maxTurns: 20,
    // Slots per action; step and run of creatures are in KINDS, attack cost is in the weapon.
    cost: { skill: 4, guard: 2, jacket: 2, heal: 3, wait: 1, rush: 0, retreat: 3 },
    rushHexes: 3, // a rush runs beside other actions, one hex per slot, this many per turn
    opportunity: 0.5, // share of weapon damage dealt to an enemy who breaks contact
    slowExtra: 1,
    runVulnerable: 1.25,
    guard: 0.75,
    guardCover: 0.5,
    back: 1.5,
    resist: 0.6,
    weak: 1.5,
    stunSlots: 2,
    heal: 30,
    healLimit: 60,
    // A lens used on turn t with cooldown 2 is ready again on turn t + 3.
    cooldown: { skill: 2, jacket: 3 },
    skillPower: { red: 1, yellow: 1, blue: 1, violet: 1 },
    rageDealt: 1.5,
    rageTaken: 1.1,
    shield: 15,
    dash: 3,
    beaconHp: 150,
    waveEvery: 3, // the next wave comes this often, or at once when the field is clear
  };

  // Player texts quote the numbers above, so tuning never leaves a stale description.
  const R = B.RULES;
  const pct = (k) => `${Math.round((k - 1) * 100)}%`;

  // shape: arc = three hexes in front, line = straight hexes, front = one hex, shot = one hex at range.
  B.WEAPONS = {
    blade: { name: 'Клинок', shape: 'arc', damage: 22, range: 1, cost: 3, ranged: false, rush: true, text: '22 урона. Цель должна быть рядом, задевает и два гекса по бокам от неё' },
    spear: { name: 'Копьё', shape: 'line', damage: 20, range: 2, cost: 3, ranged: false, rush: true, text: '20 урона. Достаёт на два гекса по прямой и бьёт всех на ней' },
    bow: { name: 'Лук', shape: 'shot', damage: 17, range: 6, cost: 3, ranged: true, text: '17 урона. Попадает, если в миг выстрела цель не дальше 6 гексов и не за стеной' },
  };

  B.SKILLS = {
    red: { name: 'Рассечение', text: 'Бьёт все гексы вокруг. Лук накрывает цель и соседние с ней гексы.' },
    yellow: { name: 'Оглушение', text: `Удар оружием, цель теряет следующие ${R.stunSlots} слота. Сопротивление цвету не спасает от оглушения.` },
    blue: { name: 'Стужа', text: `Удар оружием, каждый шаг цели дороже на ${R.slowExtra} слот до конца следующего хода. Сопротивление цвету не спасает.` },
    violet: { name: 'Пронзание', text: 'Удар сквозь стены, укрытия и защиту, дальность больше на 1.' },
  };

  B.JACKETS = {
    red: { name: 'Ярость', text: `Свой урон +${pct(R.rageDealt)}, получаемый +${pct(R.rageTaken)} до конца следующего хода.` },
    yellow: { name: 'Стойкость', text: 'Снимает замедление и до конца следующего хода не даёт себя оглушить или замедлить. Уже полученное оглушение не прерывает.' },
    blue: { name: 'Ледяной панцирь', text: `Поглощает ${R.shield} урона до конца следующего хода.` },
    violet: { name: 'Прыжок', text: `До ${R.dash} гексов сквозь стены и бойцов.` },
  };

  B.EFFECTS = {
    guard: { name: 'В укрытии' }, run: { name: 'Бежит, уязвим' }, stun: { name: 'Оглушён' }, slow: { name: 'Замедлен' },
    rage: { name: 'Ярость' }, steadfast: { name: 'Стойкость' }, armor: { name: 'Ледяной панцирь' },
  };

  B.KINDS = {
    hero: { name: 'Герой', hp: 100, step: 2, run: 1, weapon: null, text: 'Боец с линзами' },
    hound: {
      name: 'Гончая', hp: 58, step: 1, run: 1, text: 'Быстрая: шаг стоит 1 слот. Кусает соседнего и бросается в рывок.',
      weapon: { name: 'Укус', shape: 'front', damage: 13, range: 1, cost: 3, ranged: false, rush: true },
    },
    spitter: {
      name: 'Плевун', hp: 50, step: 2, run: 1, text: 'Стреляет до 5 гексов, прячется за укрытиями.',
      weapon: { name: 'Плевок', shape: 'shot', damage: 13, range: 5, cost: 4, ranged: true },
    },
    brute: {
      name: 'Громила', hp: 145, step: 3, run: 2, text: 'Медленный. Тяжёлый удар по трём гексам впереди стоит 5 слотов. Умеет рывок.',
      weapon: { name: 'Тяжёлый удар', shape: 'arc', damage: 30, range: 1, cost: 5, ranged: false, rush: true },
    },
  };

  B.PRESETS = [
    { id: 'butcher', name: 'Мясник', weapon: 'blade', skill: 'red', damage: 'red', jacket: 'red' },
    { id: 'warden', name: 'Страж', weapon: 'blade', skill: 'yellow', damage: 'yellow', jacket: 'blue' },
    { id: 'shade', name: 'Тень', weapon: 'blade', skill: 'blue', damage: 'violet', jacket: 'violet' },
    { id: 'icebreaker', name: 'Ледокол', weapon: 'spear', skill: 'blue', damage: 'blue', jacket: 'blue' },
    { id: 'duelist', name: 'Дуэлянт', weapon: 'spear', skill: 'yellow', damage: 'red', jacket: 'violet' },
    { id: 'piercer', name: 'Пронзатель', weapon: 'spear', skill: 'violet', damage: 'violet', jacket: 'red' },
    { id: 'hunter', name: 'Ловчий', weapon: 'bow', skill: 'blue', damage: 'yellow', jacket: 'yellow' },
    { id: 'storm', name: 'Гроза', weapon: 'bow', skill: 'red', damage: 'yellow', jacket: 'blue' },
  ];

  const packProfile = { resist: 'blue', weak: 'red' };
  const pack = ['hound', 'hound', 'hound', 'spitter', 'spitter', 'brute'];
  const allies = [
    { weapon: 'spear', skill: 'yellow', damage: 'yellow', jacket: 'blue' },
    { weapon: 'bow', skill: 'violet', damage: 'violet', jacket: 'violet' },
  ];

  B.SCENARIOS = [
    {
      id: 'duel', name: 'Дуэль', allies: [], enemies: ['hero'],
      description: 'Один на один против героя с другой сборкой.',
      watch: 'Оба хода исполняются одновременно. Удар идёт за соперником, но мимо, если в миг удара он далеко или за стеной.',
      loadout: { weapon: 'blade', skill: 'yellow', damage: 'yellow', jacket: 'violet' },
    },
    {
      id: 'hunt', name: 'Охота', allies, enemies: pack, profile: packProfile,
      description: 'Вы и двое союзников против стаи. Стая слаба к красному и сопротивляется синему.',
      watch: 'Красная линза урона бьёт по слабости стаи. Сравните с боем «Не те линзы»: там та же стая.',
      loadout: { weapon: 'blade', skill: 'yellow', damage: 'red', jacket: 'blue' },
    },
    {
      id: 'beacon', name: 'Защита маяка', allies, waves: [['hound', 'hound', 'spitter'], ['hound', 'hound', 'spitter'], ['hound', 'spitter', 'brute']],
      description: 'Вы и двое союзников держите маяк, пока из портала идут три волны.',
      watch: 'Маяк не лечится. Встречайте волны на подходе и не уходите от него далеко.',
      loadout: { weapon: 'spear', skill: 'blue', damage: 'yellow', jacket: 'blue' },
    },
    {
      id: 'mismatch', name: 'Не те линзы', allies, enemies: pack, profile: packProfile, mapOf: 'hunt',
      description: 'Те же место, стая и союзники, что в «Охоте», но ваш урон синий, а стая ему сопротивляется.',
      watch: 'Урон падает, но оглушение работает в полную силу. Выиграть можно, но труднее.',
      loadout: { weapon: 'blade', skill: 'yellow', damage: 'blue', jacket: 'blue' },
    },
  ];

  // --- Board geometry -------------------------------------------------------
  // Internally hexes are indices into fixed tables; the public API speaks in keys.
  const { cols, rows } = R;
  const n = cols * rows;
  const keys = [];
  const q = [];
  const r = [];
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      q.push(col - (row >> 1));
      r.push(row);
      keys.push(VS.key(q.at(-1), row));
    }
  }
  const index = new Map(keys.map((k, i) => [k, i]));
  const H = Math.sqrt(3) / 2;
  const unit = VS.DIRS.map(([dq, dr]) => [dq + dr / 2, dr * H]);
  const next = new Int16Array(n * 6);
  const dist = new Uint8Array(n * n);
  const dir = new Int8Array(n * n);
  const rear = new Uint8Array(n * n); // bit d: "to" lies behind a unit at "from" facing d
  const side = new Uint8Array(n * n); // bit d: direction d looks at "to" (two bits on a tie)
  for (let a = 0; a < n; a++) {
    VS.DIRS.forEach(([dq, dr], d) => { next[a * 6 + d] = index.get(VS.key(q[a] + dq, r[a] + dr)) ?? -1; });
    for (let b = 0; b < n; b++) {
      dist[a * n + b] = VS.axialDistance(q[a], r[a], q[b], r[b]);
      if (a === b) continue;
      const x = q[b] - q[a] + (r[b] - r[a]) / 2;
      const y = (r[b] - r[a]) * H;
      const len = Math.hypot(x, y);
      let best = -2;
      for (let d = 0; d < 6; d++) {
        const cos = (x * unit[d][0] + y * unit[d][1]) / len;
        if (cos > best + 1e-9) { best = cos; dir[a * n + b] = d; }
        if (cos < -1e-6) rear[a * n + b] |= 1 << d;
        if (cos > H - 1e-6) side[a * n + b] |= 1 << d;
      }
    }
  }

  // Straight line between hex centers, nudged to one side so that it never runs along a border.
  function lineClear(wall, a, b, nudge) {
    const steps = dist[a * n + b];
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      const fq = q[a] + (q[b] - q[a]) * t + nudge;
      const fr = r[a] + (r[b] - r[a]) * t + nudge / 2;
      const fs = -fq - fr;
      let rq = Math.round(fq);
      let rr = Math.round(fr);
      const rs = Math.round(fs);
      const dq = Math.abs(rq - fq);
      const dr = Math.abs(rr - fr);
      const ds = Math.abs(rs - fs);
      if (dq > dr && dq > ds) rq = -rr - rs;
      else if (dr > ds) rr = -rq - rs;
      const i2 = rr >= 0 && rr < rows ? rr * cols + rq + (rr >> 1) : -1;
      if (i2 < 0 || wall[i2]) return false;
    }
    return true;
  }

  const terrains = new WeakMap();

  B.geo = {
    n, keys, index, next, dist, dir, rear, side,
    // Lookup tables of one map. Cached by the tiles object: replace it, do not edit it in place.
    terrain(battle) {
      let t = terrains.get(battle.tiles);
      if (t) return t;
      const wall = new Uint8Array(n);
      const cover = new Uint8Array(n);
      const solid = new Uint8Array(n); // cannot be entered: walls, low cover, the beacon
      keys.forEach((k, i) => {
        wall[i] = battle.tiles[k] === 'wall' ? 1 : 0;
        cover[i] = battle.tiles[k] === 'cover' ? 1 : 0;
        solid[i] = wall[i] | cover[i];
      });
      if (battle.beacon) solid[index.get(battle.beacon.key)] = 1;
      const seen = new Int8Array(n * n);
      const sees = (a, b) => {
        const at = a < b ? a * n + b : b * n + a;
        if (!seen[at]) {
          const [x, y] = a < b ? [a, b] : [b, a];
          seen[at] = lineClear(wall, x, y, 1e-4) || lineClear(wall, x, y, -1e-4) ? 1 : -1;
        }
        return seen[at] === 1;
      };
      t = { wall, cover, solid, sees };
      terrains.set(battle.tiles, t);
      return t;
    },
  };
})();
