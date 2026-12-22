// Invasions: pressure on inactive portals, omens, marching, sieges and combat.
(() => {
  const VS = (globalThis.VoidSim ??= {});
  const TPD = 10; // ticks per day

  const T = {
    omenTicks: 10,
    siegeTicks: 20,
    marchSpeed: 0.15, // hexes per tick
    pressurePerDay: 1.1,
    defenderPower: 0.42, // strength removed per tick by the first defender
  };

  const invasions = (VS.invasions = { T });

  // Target choice: development attracts, distance deters.
  function pickTarget(world, from) {
    const core = VS.core;
    const dist = core.distancesFrom(world, from);
    const topo = core.topo(world);
    const weights = topo.keys.map((key, i) => {
      if (dist[i] < 0) return 0;
      return (4 + world.hexes[key].development) ** 1.5 / (1 + 0.15 * dist[i]);
    });
    return topo.keys[core.pickWeighted(world, weights)];
  }

  // Keeps the target when it is still reachable, otherwise picks another one.
  // The current hex is always reachable, so a cut-off invasion besieges it.
  // In the middle of a crossing the route starts from the hex being entered.
  invasions.reroute = (world, inv) => {
    const { findPath } = VS.core;
    const start = inv.to ?? inv.at;
    let path = findPath(world, start, inv.target);
    if (!path) {
      inv.target = pickTarget(world, start);
      path = findPath(world, start, inv.target);
    }
    inv.path = inv.to === null ? path : [inv.at, ...path];
  };

  invasions.spawn = (world, edgeKey, at) => {
    const core = VS.core;
    const hex = world.hexes[at];
    let total = 0;
    for (const h of core.livingHexes(world)) total += h.development;
    const base = 7 + hex.voidInfluence * 0.08 + Math.min(20, total * 0.015);
    const strength = base * world.params.invasionStrength * (0.6 + 0.8 * core.rand(world));
    world.edges[edgeKey].pressure = 0;
    const inv = {
      id: core.nextId(world), from: edgeKey, at, to: null, progress: 0, target: at, path: [at],
      strength, initial: strength, phase: 'omen', ticksLeft: T.omenTicks,
    };
    inv.target = pickTarget(world, at);
    inv.path = core.findPath(world, at, inv.target);
    world.invasions.push(inv);
    core.log(world, 'omen', at, `Предвестие вторжения у гекса «${hex.name}»: сила ${Math.round(strength)}, цель «${world.hexes[inv.target].name}»`);
    // Defenders drop their patrols and react at once.
    for (const bot of world.bots) if (bot.role === 'defender') bot.wait = 0;
    return inv;
  };

  invasions.buildPressure = (world) => {
    const core = VS.core;
    const rate = world.params.invasionRate;
    if (rate <= 0) return;
    const limit = Math.max(2, Math.ceil(core.topo(world).keys.length / 8));
    for (const edgeKey in world.edges) {
      const edge = world.edges[edgeKey];
      if (edge.active) continue;
      const a = core.alive(world, edge.a);
      const b = core.alive(world, edge.b);
      const danger = a && b
        ? (world.hexes[edge.a].voidInfluence + world.hexes[edge.b].voidInfluence) / 200
        : world.hexes[a ? edge.a : edge.b].voidInfluence / 100;
      const gain = (T.pressurePerDay / TPD) * rate * (0.5 + danger) * (a && b ? 0.6 : 1) * 2 * core.rand(world);
      edge.pressure = Math.min(100, edge.pressure + gain);
      if (edge.pressure >= 100 && world.invasions.length < limit && core.rand(world) < 0.05) {
        invasions.spawn(world, edgeKey, a && b ? (core.rand(world) < 0.5 ? edge.a : edge.b) : a ? edge.a : edge.b);
      }
    }
  };

  function defendersAt(world, key) {
    let n = 0;
    for (const bot of world.bots) if (bot.role === 'defender' && bot.at === key && bot.to === null) n++;
    return n;
  }

  // Strength lost per tick on a hex: defenders with diminishing returns, plus the settlement itself.
  function resistance(hex, n) {
    return T.defenderPower * n ** 0.9 + hex.stage * 0.07 + (hex.beacon ? 0.1 : 0);
  }

  // Advances all invasions. Returns stability damage per day by hex key.
  invasions.step = (world) => {
    const core = VS.core;
    const damage = {};
    for (const inv of [...world.invasions]) {
      const hex = world.hexes[inv.at];
      const finish = () => { world.invasions = world.invasions.filter((x) => x !== inv); };

      if (inv.phase === 'omen') {
        if (--inv.ticksLeft <= 0) startMove(world, inv);
        continue;
      }

      const guards = defendersAt(world, inv.at);
      inv.strength -= resistance(hex, guards);
      if (inv.strength <= 0) {
        finish();
        core.log(world, 'defended', inv.at, `Вторжение остановлено у гекса «${hex.name}»`);
        continue;
      }

      if (inv.phase === 'siege') {
        const force = Math.min(1, inv.strength / 25);
        const shield = 1 / (1 + 0.5 * guards); // defenders on the walls soften the blow
        damage[inv.at] = { delta: (damage[inv.at]?.delta ?? 0) - (6 + 9 * force) * shield, label: 'Осада вторжения' };
        hex.development *= 1 - 0.02 * (0.4 + 0.6 * force) * shield;
        if (--inv.ticksLeft <= 0) {
          finish();
          core.log(world, 'breach', inv.at, `Прорыв: вторжение разорило гекс «${hex.name}», развитие упало до ${Math.round(hex.development)}`);
        }
        continue;
      }

      damage[inv.at] ??= { delta: 0, label: 'Проход вторжения' };
      damage[inv.at].delta -= 4;
      hex.development *= 0.998;
      inv.progress += T.marchSpeed;
      if (inv.progress >= 1) {
        inv.at = inv.to;
        inv.path = inv.path.slice(1);
        startMove(world, inv);
      }
    }
    return damage;
  };

  function startMove(world, inv) {
    inv.to = null;
    inv.progress = 0;
    invasions.reroute(world, inv);
    if (inv.path.length > 1) {
      inv.phase = 'march';
      inv.to = inv.path[1];
      inv.ticksLeft = 0;
    } else {
      inv.phase = 'siege';
      inv.ticksLeft = T.siegeTicks;
    }
  }

  // Called after any portal or hex closes: repairs or ends affected invasions.
  invasions.repair = (world) => {
    const core = VS.core;
    for (const inv of [...world.invasions]) {
      if (!core.alive(world, inv.at)) {
        // Past the middle of the crossing it lands on the next hex, otherwise it dies with its own.
        if (inv.to !== null && inv.progress >= 0.5 && core.alive(world, inv.to)) {
          inv.at = inv.to;
          inv.path = [inv.at];
          startMove(world, inv);
        } else {
          world.invasions = world.invasions.filter((x) => x !== inv);
          const name = world.hexes[inv.at].name;
          if (inv.phase !== 'omen') core.log(world, 'breach', inv.at, `Прорыв: гекс «${name}» пал вместе с вторжением`);
        }
        continue;
      }
      const broken = inv.path.some((key, i) => i > 0 && !core.joined(world, inv.path[i - 1], key));
      if (!broken) continue;
      // Only a cut under its feet throws it back; a distant one just changes the route.
      if (inv.to !== null && !core.joined(world, inv.at, inv.to)) startMove(world, inv);
      else invasions.reroute(world, inv);
    }
  };
})();
