// Ready-made situations. Each create(seed) returns a fresh world at tick 0.
(() => {
  const VS = (globalThis.VoidSim ??= {});

  // Creates or updates a hex and joins it to all its living neighbors.
  function place(world, key, values = {}) {
    const core = VS.core;
    const biomes = Object.keys(VS.BIOMES);
    const hex = world.hexes[key] ?? core.addHex(world, key, biomes[Math.floor(core.rand(world) * biomes.length)], ['red', 'blue']);
    Object.assign(hex, values);
    hex.stage = core.stageOf(hex.development);
    for (let d = 0; d < 6; d++) {
      const other = VS.neighbor(key, d);
      if (!core.alive(world, other)) continue;
      Object.assign(world.edges[VS.edgeKey(key, other)], { active: true, pressure: 0 });
    }
    core.touch(world);
    return hex;
  }

  const ring = (key) => VS.DIRS.map((_, d) => VS.neighbor(key, d));

  // Spreads bots over hexes so that a prepared world does not start with a rush from the origin.
  function scatter(world, keys) {
    world.bots.forEach((bot, i) => { bot.at = keys[i % keys.length]; });
  }

  // Makes the current state the beginning of time.
  function rebase(world, text) {
    world.tick = 0;
    world.chronicle = [];
    world.statStep = VS.core.T.statStep;
    for (const hex of Object.values(world.hexes)) {
      hex.openedTick = 0;
      if (hex.closedTick !== null) hex.closedTick = 0;
      hex.history = [];
    }
    VS.core.log(world, 'director', world.origin, text);
    world.stats = [VS.core.makeStat(world)];
    return world;
  }

  VS.SCENARIOS = [
    {
      id: 'growth',
      name: 'Рост',
      description: 'Один Исток и 40 ботов. Мир начинается с нуля.',
      watch: 'Смотрите, как боты открывают соседние земли, пока хватает рук и припасов, а затем рост упирается в предел: дальние гексы слабеют, часть закрывается, руины открывают снова.',
      create: (seed) => VS.createWorld({ seed, bots: 40 }),
    },
    {
      id: 'exodus',
      name: 'Исход 50%',
      description: 'Выросший мир, из которого на 10-й день уходит половина ботов.',
      watch: 'Смотрите, как после 10-го дня мир сжимается неравномерно: одни гексы гаснут, а обжитые земли вокруг городов держатся.',
      create(seed) {
        const world = VS.createWorld({ seed, bots: 80 });
        for (let i = 0; i < 2500; i++) VS.tick(world);
        rebase(world, 'Режиссёр: выросший мир накануне исхода');
        world.scheduled.push({ tick: 100, action: 'removeBots', args: [0.5] });
        return world;
      },
    },
    {
      id: 'two-cities',
      name: 'Два города',
      description: 'Два города на расстоянии 4 шагов, между ними одна общая свободная земля.',
      watch: 'Смотрите на гекс посередине: он в двух шагах от обоих городов. Распустите второй город и увидите, как его пригороды станут дикими и начнут слабеть.',
      create(seed) {
        const world = VS.createWorld({ seed, bots: 34, params: { growthAppetite: 0.3, autoFound: 0 } });
        const east = '4,0';
        const settled = { stability: 75, development: 35, voidInfluence: 25, supplies: 15 };
        place(world, world.origin, { development: 60 });
        for (const key of ['1,0', '2,0', '3,0', east]) place(world, key, settled);
        for (const key of [...ring(world.origin), ...ring(east)]) place(world, key, settled);
        Object.assign(world.hexes[east], { center: true, beacon: true, development: 60, stage: 2, supplies: 60 });
        VS.core.touch(world);
        scatter(world, [world.origin, east]);
        return rebase(world, 'Режиссёр: два города делят землю между ними');
      },
    },
    {
      id: 'compact-vs-chain',
      name: 'Район и цепь',
      description: 'Слева плотный район из 7 гексов, от него вправо тянется цепь ещё из 7.',
      watch: 'Смотрите, как цепь теряет дальние гексы, а плотный район держится: у цепи больше открытых сторон, а каждый шаг от города стоит устойчивости.',
      create(seed) {
        const world = VS.createWorld({ seed, bots: 28, params: { growthAppetite: 0, autoFound: 0 } });
        const start = { stability: 70, development: 20, voidInfluence: 35, supplies: 12 };
        for (const key of ring(world.origin)) place(world, key, start);
        for (let q = 2; q <= 8; q++) place(world, VS.key(q, 0), start);
        scatter(world, Object.keys(world.hexes));
        return rebase(world, 'Режиссёр: плотный район и длинная цепь в равных начальных условиях');
      },
    },
    {
      id: 'defeats',
      name: 'Череда поражений',
      description: 'Развитый город, почти нет защитников, вторжения сильные и частые.',
      watch: 'Смотрите, как прорывы раз за разом отбрасывают развитие, но не обнуляют его, а окраины района не выдерживают и закрываются. Добавьте защитников и сравните, что изменится.',
      create(seed) {
        const world = VS.createWorld({ seed, bots: { scout: 5, builder: 12, supplier: 10, defender: 2 }, params: { invasionStrength: 2.5, invasionRate: 3, growthAppetite: 0, autoFound: 0 } });
        const rich = { stability: 85, development: 65, voidInfluence: 20, supplies: 20 };
        place(world, world.origin, { development: 90 });
        for (const key of ring(world.origin)) place(world, key, rich);
        for (const near of ring(world.origin)) {
          for (const key of ring(near)) if (!world.hexes[key]) place(world, key, { ...rich, stability: 70, development: 35 });
        }
        scatter(world, Object.keys(world.hexes));
        return rebase(world, 'Режиссёр: развитый город ждёт череда вторжений');
      },
    },
  ];
})();
