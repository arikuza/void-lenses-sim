// Bot decisions: each role picks a hex by local need, walks there and works a short stint.
(() => {
  const VS = (globalThis.VoidSim ??= {});
  const TPD = 10;

  const T = {
    cargo: 14, // supplies per trip
    openCost: 12, // supplies spent on the source hex to open land
    linkCost: 3,
    openStability: 55, // average stability required before bots expand
    maxLiving: 300, // safety cap for extreme slider positions
  };

  const bots = (VS.bots = { T });

  const jitter = (world) => 0.8 + 0.4 * VS.core.rand(world);

  // How many bots of a group are already on or heading to each hex, by hex index.
  function crowd(world, self, role, role2) {
    const { index } = VS.core.topo(world);
    const count = new Uint16Array(index.size);
    for (const bot of world.bots) {
      if (bot === self || (bot.role !== role && bot.role !== role2)) continue;
      count[index.get(bot.goal ?? bot.at)]++;
    }
    return count;
  }

  // Highest score among reachable hexes; the current hex is always reachable.
  function bestHex(world, bot, score) {
    const core = VS.core;
    const topo = core.topo(world);
    const dist = core.distancesFrom(world, bot.at);
    let best = null;
    let top = 0;
    for (let i = 0; i < topo.keys.length; i++) {
      if (dist[i] < 0) continue;
      const value = score(world.hexes[topo.keys[i]], dist[i], i) * jitter(world);
      if (value > top) { top = value; best = topo.keys[i]; }
    }
    return best;
  }

  function assign(bot, goal, wait, task) {
    bot.goal = goal;
    bot.wait = wait;
    bot.task = task;
  }

  // Weak land calls for help, but nearly lost land without a settlement is given up:
  // otherwise dying hexes are propped up forever and the world stops breathing.
  const urgency = (hex) => (hex.stability < 15 && hex.development < 20 ? 0.1 : Math.max(0, 75 - hex.stability) / 75);

  // A camp far from every city may become a new one, so all trades favor it.
  const isFrontier = (world, topo, i) => world.params.autoFound === 1 && topo.centerDist[i] >= 4;

  function chooseBuilder(world, bot) {
    const core = VS.core;
    const topo = core.topo(world);
    const taken = crowd(world, bot, 'builder', 'scout');
    const goal = bestHex(world, bot, (hex, d, i) => {
      const cap = core.developmentCap(topo.centerDist[i]);
      const room = Math.max(0, cap - hex.development) / 100;
      const frontier = isFrontier(world, topo, i) ? 1.5 : 0;
      const value = 1 + hex.development / 50 + (hex.center ? 1 : 0);
      return (value * (0.1 + 1.6 * urgency(hex) + 0.7 * room + frontier)) / (1 + taken[i]) ** 1.3 / (1 + 0.2 * d);
    }) ?? bot.at;
    const hex = world.hexes[goal];
    assign(bot, goal, 15 + Math.floor(core.rand(world) * 10), hex.stability < 40 ? `Укрепляет гекс «${hex.name}»` : `Строит в гексе «${hex.name}»`);
  }

  function chooseScout(world, bot) {
    const core = VS.core;
    const topo = core.topo(world);
    const taken = crowd(world, bot, 'scout', 'builder');
    const goal = bestHex(world, bot, (hex, d, i) => {
      const wild = topo.centerDist[i] >= 2 ? 1 : 0.5;
      const ready = hex.supplies >= T.openCost && topo.openSides[i] > 0 ? 0.5 : 0;
      return (wild * (0.2 + 1.5 * urgency(hex) + ready)) / (1 + taken[i]) ** 1.3 / (1 + 0.15 * d);
    }) ?? bot.at;
    assign(bot, goal, 10 + Math.floor(core.rand(world) * 10), `Разведывает гекс «${world.hexes[goal].name}»`);
  }

  function chooseSupplier(world, bot) {
    const core = VS.core;
    const topo = core.topo(world);
    const taken = crowd(world, bot, 'supplier');
    if (bot.cargo > 0) {
      const goal = bestHex(world, bot, (hex, d, i) => {
        const wanted = hex.center ? 25 : 18;
        const lack = Math.max(0, wanted - hex.supplies) / wanted;
        const value = 1 + hex.development / 60 + (topo.centerDist[i] <= 1 ? 0.4 : 0) + (isFrontier(world, topo, i) ? 1 : 0);
        return (value * lack * (0.6 + urgency(hex))) / (1 + taken[i]) ** 1.5 / (1 + 0.25 * d);
      });
      if (goal) return assign(bot, goal, 2, `Везёт припасы в гекс «${world.hexes[goal].name}»`);
      return assign(bot, bot.at, 10, 'Ждёт, где понадобятся припасы');
    }
    const source = bestHex(world, bot, (hex, d, i) => {
      const spare = hex.supplies - taken[i] * 6 - 25;
      return spare < T.cargo ? 0 : Math.min(3, spare / 30) / (1 + 0.3 * d);
    });
    if (source) return assign(bot, source, 3, `Идёт за припасами в гекс «${world.hexes[source].name}»`);
    return assign(bot, bot.at, 10, 'Ждёт припасов');
  }

  // Meets an invasion on the earliest path hex it can reach in time.
  function intercept(world, bot) {
    const core = VS.core;
    const topo = core.topo(world);
    const dist = core.distancesFrom(world, bot.at);
    const speed = world.params.botSpeed / TPD;
    let best = null;
    let top = 0;
    for (const inv of world.invasions) {
      let committed = 0;
      for (const other of world.bots) {
        if (other !== bot && other.role === 'defender' && other.goal !== null && inv.path.includes(other.goal)) committed++;
      }
      let post = null;
      let walk = 0;
      for (let i = 0; i < inv.path.length; i++) {
        const d = dist[topo.index.get(inv.path[i])];
        if (d < 0) continue;
        const eta = (inv.phase === 'omen' ? inv.ticksLeft : 0) + i / VS.invasions.T.marchSpeed;
        post = inv.path[i];
        walk = d;
        if (d / speed <= eta) break;
      }
      if (post === null || walk > 8) continue;
      const need = inv.strength / (VS.invasions.T.defenderPower * 18);
      const value = (1 + world.hexes[inv.target].development / 40) * Math.max(0.05, need - committed) / (1 + 0.3 * walk);
      if (value > top && committed < need * 1.5 + 1) { top = value; best = post; }
    }
    return best;
  }

  function chooseDefender(world, bot) {
    const core = VS.core;
    const topo = core.topo(world);
    const post = world.invasions.length ? intercept(world, bot) : null;
    if (post) return assign(bot, post, 3, `Выступает против вторжения к гексу «${world.hexes[post].name}»`);
    const taken = crowd(world, bot, 'defender');
    const goal = bestHex(world, bot, (hex, d, i) =>
      ((15 + hex.development) * (0.2 + hex.voidInfluence / 100 + topo.pressure[i] / 200)) / (1 + taken[i]) ** 2 / (1 + 0.2 * d)) ?? bot.at;
    assign(bot, goal, 25, `Охраняет гекс «${world.hexes[goal].name}»`);
  }

  const choose = { builder: chooseBuilder, scout: chooseScout, supplier: chooseSupplier, defender: chooseDefender };

  // The director's decision to close a portal stands for a while.
  const held = (world, key, other) => world.edges[VS.edgeKey(key, other)]?.heldUntil > world.tick;

  // Restores a closed portal between two living hexes when it is cheap.
  function tryLink(world, hex) {
    const core = VS.core;
    if (hex.supplies < T.linkCost) return false;
    for (let dir = 0; dir < 6; dir++) {
      const other = VS.neighbor(hex.key, dir);
      if (!core.alive(world, other) || core.joined(world, hex.key, other) || held(world, hex.key, other)) continue;
      hex.supplies -= T.linkCost;
      core.openPortal(world, hex.key, dir, null, null, false);
      return true;
    }
    return false;
  }

  function tryOpen(world, hex) {
    const core = VS.core;
    const topo = core.topo(world);
    const { growthAppetite } = world.params;
    if (hex.supplies < T.openCost || hex.stability < 45 || topo.keys.length >= T.maxLiving) return false;
    if (topo.avgStability <= T.openStability || topo.weakened > topo.keys.length * 0.2) return false;
    if (core.rand(world) >= Math.min(1, 0.3 * growthAppetite)) return false;
    const preferRuins = core.rand(world) < 0.4;
    const weights = VS.DIRS.map((_, dir) => {
      const key = VS.neighbor(hex.key, dir);
      if (core.alive(world, key) || held(world, hex.key, key)) return 0;
      let around = 0;
      for (let d = 0; d < 6; d++) if (core.alive(world, VS.neighbor(key, d))) around++;
      const ruins = core.known(world, key) ? (preferRuins ? 12 : 1) : 1;
      return ruins * around;
    });
    if (!weights.some((w) => w > 0)) return false;
    const dir = core.pickWeighted(world, weights);
    const lenses = Object.keys(VS.LENSES);
    const lens = () => lenses[Math.floor(core.rand(world) * lenses.length)];
    hex.supplies -= T.openCost;
    core.openPortal(world, hex.key, dir, lens(), lens(), false);
    return true;
  }

  function tryFound(world, hex) {
    const core = VS.core;
    if (!world.params.autoFound || hex.status !== 'stable' || hex.center || hex.development < 30) return false;
    if (core.centerDistance(world, hex.key) < 4 || !core.connectedSet(world).has(hex.key)) return false;
    if (core.rand(world) >= 0.5) return false;
    core.foundCity(world, hex.key, false);
    return true;
  }

  // Result of a finished stint at the goal hex.
  function finish(world, bot) {
    const hex = world.hexes[bot.at];
    if (bot.role === 'supplier') {
      if (bot.cargo > 0) {
        if (hex.supplies < 30) { hex.supplies += bot.cargo; bot.cargo = 0; }
      } else if (hex.supplies - T.cargo >= 15) {
        hex.supplies -= T.cargo;
        bot.cargo = T.cargo;
      }
    } else if (bot.role === 'scout') {
      if (!tryLink(world, hex)) tryOpen(world, hex);
    } else if (bot.role === 'builder') {
      if (!tryFound(world, hex)) tryLink(world, hex);
    }
  }

  bots.step = (world) => {
    const core = VS.core;
    const speed = world.params.botSpeed / TPD;
    for (const bot of world.bots) {
      let carry = 0; // distance left over from the finished hop
      if (bot.to !== null) {
        bot.progress += speed;
        if (bot.progress < 1) continue;
        carry = bot.progress - 1;
        bot.at = bot.to;
        bot.to = null;
        bot.progress = 0;
      }
      if (bot.goal !== null && bot.goal !== bot.at) {
        // A defender re-plans on the way: the invasion may have moved or ended.
        if (bot.role === 'defender' && world.invasions.length) chooseDefender(world, bot);
        const next = core.nextHop(world, bot.at, bot.goal);
        if (next !== null) { bot.to = next; bot.progress = carry; continue; }
        if (bot.goal !== bot.at) bot.goal = null;
      }
      if (bot.goal !== null && bot.wait > 0) { bot.wait--; continue; }
      if (bot.goal !== null) finish(world, bot);
      choose[bot.role](world, bot);
    }
  };

  // Called after any portal or hex closes.
  bots.repair = (world) => {
    const core = VS.core;
    for (const bot of world.bots) {
      if (!core.alive(world, bot.at)) {
        bot.at = core.nearestCenter(world, bot.at);
        bot.to = null;
        bot.goal = null;
        bot.progress = 0;
        bot.wait = 0;
        bot.task = `Эвакуирован в гекс «${world.hexes[bot.at].name}»`;
        continue;
      }
      if (bot.to !== null && !core.joined(world, bot.at, bot.to)) { bot.to = null; bot.progress = 0; }
      if (bot.goal !== null && !core.alive(world, bot.goal)) { bot.goal = null; bot.wait = 0; bot.task = 'Ищет новое дело'; }
    }
  };
})();
