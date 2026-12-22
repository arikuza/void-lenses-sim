'use strict';
// DOM panels around the map. Structure is built once per selection and then
// updated in place, so buttons keep focus and never vanish under the cursor.
(() => {
  const VS = (globalThis.VoidSim ??= {});
  VS.ui ??= {};
  const { ROLE_NAMES, ROLE_COLORS, RAMPS, alive } = VS.ui;

  const STAGES = ['нет', 'лагерь', 'поселение', 'городок'];
  const TICKS_PER_DAY = 10;
  const LAYERS = [['normal', 'Обычный'], ['stability', 'Устойчивость'], ['development', 'Развитие'], ['void', 'Пустота'], ['roles', 'Роли земель']];
  const FILTERS = [
    ['all', 'Все', null],
    ['portals', 'Порталы', ['open', 'link', 'unlink', 'close', 'reopen']],
    ['cities', 'Города', ['found', 'dissolve', 'stage']],
    ['raids', 'Вторжения', ['omen', 'defended', 'breach']],
    ['stability', 'Устойчивость', ['weakened', 'recovered', 'close']],
    ['director', 'Режиссёр', ['director']],
  ];

  // One event may match several filters: a director's city is both a city and an intervention.
  const matches = (e, id, types) => !types || types.includes(e.type) || (id === 'director' && e.byDirector === true);

  // h('button.primary', {onclick}, 'text', child)
  function h(spec, props, ...children) {
    const [tag, ...classes] = spec.split('.');
    const el = document.createElement(tag || 'div');
    if (classes.length) el.className = classes.join(' ');
    for (const k in props) {
      if (k === 'style') el.style.cssText = props.style;
      else if (k in el && k !== 'list') el[k] = props[k];
      else el.setAttribute(k, props[k]);
    }
    el.append(...children.flat().filter((c) => c != null));
    return el;
  }
  const setText = (el, text) => { text = String(text); if (el.textContent !== text) el.textContent = text; };
  const day = (tick) => Math.floor(tick / TICKS_PER_DAY);
  const signed = (v) => (Math.abs(v) < 0.05 ? '0,0' : (v > 0 ? '+' : '−') + Math.abs(v).toFixed(1).replace('.', ','));
  const dot = (color) => h('span.dot', { style: `background:${color}` });

  // Direction labels come from geometry, so they hold for any order of VS.DIRS.
  function direction(dir) {
    const [dq, dr] = VS.DIRS[dir];
    const a = Math.atan2(1.5 * dr, Math.sqrt(3) * (dq + dr / 2));
    const i = (Math.round(a / (Math.PI / 3)) + 6) % 6;
    return [['→', 'восток'], ['↘', 'юго-восток'], ['↙', 'юго-запад'], ['←', 'запад'], ['↖', 'северо-запад'], ['↗', 'северо-восток']][i];
  }
  function dirTo(from, to) {
    for (let d = 0; d < 6; d++) if (VS.neighbor(from, d) === to) return d;
    return -1;
  }
  const livingNeighbors = (world, key) =>
    [0, 1, 2, 3, 4, 5].map((d) => VS.neighbor(key, d)).filter((k) => alive(world.hexes[k]));
  const edgeOf = (world, a, b) => world.edges[VS.edgeKey(a, b)];

  function bar(label, color) {
    const fill = h('div', { style: `background:${color}` });
    const num = h('span.num');
    const el = h('div.bar', null, h('span', null, label), h('div.track', null, fill), num);
    return { el, set(v) { fill.style.width = Math.max(0, Math.min(100, v)) + '%'; setText(num, Math.round(v)); } };
  }

  // A button that is disabled with the engine's reason shown next to it.
  function gated(app, label, action, args, opts = {}) {
    const button = h('button' + (opts.cls || ''), { type: 'button', onclick: () => (opts.run ? opts.run() : app.act(action, ...args())) }, label);
    const reason = h('p.reason', { hidden: true });
    return {
      button, reason,
      update() {
        const res = VS.can(app.world, action, ...args());
        button.disabled = !res.ok;
        reason.hidden = res.ok;
        if (!res.ok) setText(reason, res.reason);
      },
    };
  }

  function eventItem(app, e, withLink) {
    const body = withLink && e.key
      ? h('button.plain', { type: 'button', onclick: () => app.select(e.key, true) }, e.text)
      : h('span', null, e.text);
    return h('li.event', { 'data-id': e.id }, h('span.when', null, `день ${day(e.tick)}`), body);
  }

  // ---------- top bar ----------
  function topBar(app, root) {
    const pause = h('button', { id: 'pause', type: 'button', title: 'Пробел', onclick: () => app.setPaused(!app.paused) });
    const step = h('button', { id: 'step', type: 'button', title: 'Один такт, десятая часть дня', onclick: () => app.step() }, 'Шаг');
    const speeds = [1, 5, 20].map((x) => h('button', { type: 'button', 'data-speed': x, onclick: () => app.setSpeed(x) }, `×${x}`));
    const dayEl = h('span.day.num');
    const lands = h('b'), bots = h('b'), raids = h('b');
    const raidBox = h('button.plain', { type: 'button', title: 'Показать вторжение на карте', onclick: () => app.nextInvasion() }, 'Вторжения ', raids);
    const scenario = h('select', { id: 'scenario', 'aria-label': 'Ситуация', onchange: () => { app.restart(scenario.value); scenario.blur(); } },
      VS.SCENARIOS.map((s) => h('option', { value: s.id }, s.name)));
    const seed = h('input', { id: 'seed', type: 'text', inputMode: 'numeric', maxLength: 10, 'aria-label': 'Зерно мира', title: 'Одинаковое зерно даёт одинаковый мир',
      onkeydown: (e) => { if (e.key === 'Enter') app.restart(); } });
    const restart = h('button', { id: 'restart', type: 'button', onclick: () => app.restart() }, 'Заново');
    const toggle = (cls, label) => {
      const b = h('button.compact', { type: 'button', onclick: () => { document.body.classList.toggle(cls); app.layout(); sync(); } }, label);
      const sync = () => b.setAttribute('aria-pressed', String(!document.body.classList.contains(cls)));
      sync();
      return b;
    };
    root.append(
      h('h1', null, 'Линзы Пустоты'),
      h('div.row', null, pause, step, h('div.group', { role: 'group', 'aria-label': 'Скорость' }, speeds)),
      dayEl,
      h('div.facts', null, h('span', null, 'Земли ', lands), h('span', null, 'Боты ', bots), raidBox),
      scenario,
      h('label.seedbox', null, h('span', null, 'Зерно'), seed), restart,
      h('div.row', null, toggle('no-left', 'Пульт'), toggle('no-bottom', 'Хроника')));
    return {
      seed, scenario,
      update() {
        const w = app.world;
        setText(pause, app.paused ? 'Пуск' : 'Пауза');
        pause.classList.toggle('on', app.paused);
        for (const b of speeds) {
          const on = Number(b.dataset.speed) === app.speed;
          b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on));
        }
        setText(dayEl, `День ${day(w.tick)}`);
        setText(lands, Object.values(w.hexes).filter(alive).length);
        setText(bots, w.bots.length);
        setText(raids, w.invasions.length);
        raidBox.classList.toggle('alarm', w.invasions.length > 0);
        raidBox.disabled = !w.invasions.length;
      },
    };
  }

  // ---------- left: population and sliders ----------
  function leftPanel(app, root) {
    const pop = h('div.pop');
    const counts = {};
    for (const role in VS.ROLES) {
      const r = VS.ROLES[role];
      counts[role] = h('b.num');
      const add = (n) => h('button.compact', { type: 'button', 'aria-label': `Добавить: ${r.name}, ${n}`, 'data-add': `${role}:${n}`, onclick: () => app.act('addBots', role, n) }, `+${n}`);
      pop.append(dot(r.color), h('span', null, r.name), counts[role], add(1), add(10));
    }
    const removers = [[0.1, 'Убрать 10 %'], [0.5, 'Убрать 50 %']].map(([f, label]) => gated(app, label, 'removeBots', () => [f]));
    const params = h('div');
    const inputs = {};
    for (const id in VS.PARAMS) {
      const p = VS.PARAMS[id];
      const flag = p.min === 0 && p.max === 1 && p.step === 1;
      const out = h('output');
      const input = flag
        ? h('input', { type: 'checkbox', id: 'p-' + id, onchange: () => app.act('setParam', id, input.checked ? 1 : 0) })
        : h('input', { type: 'range', id: 'p-' + id, min: p.min, max: p.max, step: p.step, oninput: () => app.act('setParam', id, Number(input.value)) });
      inputs[id] = { input, out, flag };
      const label = h('label', { htmlFor: 'p-' + id }, h('span', null, p.name), flag ? input : out);
      params.append(h('div.param', null, label, flag ? null : input, p.hint ? h('small', null, p.hint) : null));
    }
    root.append(h('h3', null, 'Население'), pop,
      h('div.row', { style: 'margin-top:9px' }, removers.map((r) => { r.button.classList.add('grow', 'compact'); return r.button; })), removers[0].reason,
      h('h3', null, 'Законы мира'), params,
      h('button', { type: 'button', onclick: () => { for (const id in VS.PARAMS) if (app.world.params[id] !== app.initialParams[id]) app.act('setParam', id, app.initialParams[id]); } }, 'Вернуть исходные'));
    return {
      update() {
        const n = {};
        for (const b of app.world.bots) n[b.role] = (n[b.role] || 0) + 1;
        for (const role in counts) setText(counts[role], n[role] || 0);
        for (const r of removers) r.update();
        for (const id in inputs) {
          const { input, out, flag } = inputs[id], v = app.world.params[id];
          if (flag) { if (input.checked !== !!v) input.checked = !!v; } else {
            if (Number(input.value) !== v) input.value = v;
            setText(out, String(+Number(v).toFixed(2)).replace('.', ','));
          }
        }
      },
    };
  }

  // ---------- right: selection card ----------
  function worldCard(app) {
    const facts = {};
    const row = (id, label) => h('li.cause', null, h('span', null, label), (facts[id] = h('span.num')));
    const watch = h('p');
    const about = h('p.muted');
    const title = h('h2');
    const el = [title, about, h('h3', null, 'На что смотреть'), watch,
      h('h3', null, 'Мир сейчас'),
      h('ul.list', null, row('hexes', 'Живые земли'), row('cities', 'Города'), row('ruins', 'Руины'), row('weak', 'Слабеют'),
        row('cut', 'Отрезаны от Истока'), row('perim', 'Открытая граница, рёбер'), row('stab', 'Средняя устойчивость')),
      h('h3', null, 'Режиссёр может'),
      h('p.muted', null, 'Нажмите на землю, чтобы увидеть причины её изменений и вмешаться. Нажмите на пустую клетку рядом с землёй, чтобы открыть туда портал.')];
    return {
      el,
      update() {
        const w = app.world, s = app.scenario;
        setText(title, s.name); setText(about, s.description); setText(watch, s.watch);
        const all = Object.values(w.hexes), live = all.filter(alive), linked = VS.connected(w);
        setText(facts.hexes, live.length);
        setText(facts.cities, live.filter((x) => x.center).length);
        setText(facts.ruins, all.length - live.length);
        setText(facts.weak, live.filter((x) => x.status === 'weakened').length);
        setText(facts.cut, live.filter((x) => !linked.has(x.key)).length);
        setText(facts.perim, VS.perimeter(w));
        setText(facts.stab, live.length ? Math.round(live.reduce((a, x) => a + x.stability, 0) / live.length) : 0);
      },
    };
  }

  // Opening form, shared by Void cells and ruins.
  function openingForm(app, key, ruins) {
    const sources = h('select', { id: 'source', 'aria-label': 'Откуда открыть', onchange: () => { app.source = sources.value; app.refresh(); } });
    const odds = h('div');
    const pickers = [0, 1].map((i) => h('div.lenses', { role: 'radiogroup', 'aria-label': i ? 'Вторая линза' : 'Первая линза' },
      Object.entries(VS.LENSES).map(([id, l]) => h('button', { type: 'button', role: 'radio', 'data-lens': id, title: l.name,
        onclick: () => { app.lenses[i] = id; app.refresh(); } }, h('span.lens', { style: `background:${l.color}` }), l.name))));
    const open = gated(app, ruins ? 'Открыть руины заново' : 'Открыть портал', 'openPortal',
      () => [app.source, dirTo(app.source, key), ...app.lenses], { cls: '.primary' });
    open.button.id = 'open';
    const none = h('p.reason', null, 'Рядом нет живой земли: портал неоткуда открыть.');
    const form = h('div', null,
      h('h3', null, 'Откуда'), sources,
      // The engine keeps the biome of ruins, so lenses would be a fake choice there.
      ruins ? null : [h('h3', null, 'Первая линза'), pickers[0], h('h3', null, 'Вторая линза'), pickers[1]],
      h('h3', null, ruins ? 'Биом' : 'Что может оказаться за порталом'), odds,
      h('div', { style: 'margin-top:14px' }, open.button, open.reason));
    let srcSig = '', oddSig = '';
    return {
      el: [none, form],
      update() {
        const near = livingNeighbors(app.world, key);
        none.hidden = near.length > 0; form.hidden = !near.length;
        if (!near.length) { app.source = null; return; }
        if (!near.includes(app.source)) app.source = near[0];
        const sig = near.join();
        if (sig !== srcSig) {
          srcSig = sig;
          sources.replaceChildren(...near.map((k) => h('option', { value: k }, `${app.world.hexes[k].name}, портал на ${direction(dirTo(k, key))[1]}`)));
          sources.style.width = '100%';
        }
        sources.value = app.source;
        pickers.forEach((p, i) => {
          for (const b of p.children) {
            const on = b.dataset.lens === app.lenses[i];
            b.classList.toggle('on', on); b.setAttribute('aria-checked', String(on));
          }
        });
        const os = app.lenses.join();
        if (os !== oddSig) {
          oddSig = os;
          odds.replaceChildren(...(ruins
            ? [h('p.muted', null, `Руины помнят себя: вернётся биом «${VS.BIOMES[app.world.hexes[key].biome].name}», имя и история. Линзы здесь ничего не решают.`)]
            : VS.biomeOdds(...app.lenses).map(({ biome, p }) => h('div.odds', null, h('span', null, VS.BIOMES[biome].name),
              h('div.track', null, h('div', { style: `width:${p * 100}%;background:${VS.BIOMES[biome].color}` })), h('span.num', null, `${Math.round(p * 100)} %`)))));
        }
        open.update();
      },
    };
  }

  function historyList(app, key) {
    const list = h('ul.list');
    let last = null;
    return {
      el: [h('h3', null, 'История'), list],
      update() {
        const items = app.world.hexes[key].history;
        const id = items.length ? items[items.length - 1].id : 0;
        if (id === last) return;
        last = id;
        list.replaceChildren(...(items.length ? items.slice(-40).reverse().map((e) => eventItem(app, e, false)) : [h('li.muted', null, 'Пока ничего не случилось.')]));
      },
    };
  }

  const closeButton = (app) => h('button.plain', { type: 'button', 'aria-label': 'Снять выделение', title: 'Escape', onclick: () => app.select(null) }, '✕');
  const head = (app, title) => h('div.row', { style: 'align-items:flex-start' }, h('h2.grow', null, title), closeButton(app));

  function voidCard(app, key) {
    const form = openingForm(app, key, false);
    return { el: [head(app, 'Пустота'), h('p.muted', null, 'Здесь ещё нет земли. Две линзы задают шансы, а не точный результат.'), ...form.el], update: form.update };
  }

  function ruinsCard(app, key) {
    const hex = app.world.hexes[key];
    const info = h('p.muted');
    const form = openingForm(app, key, true), history = historyList(app, key);
    return {
      el: [head(app, hex.name), info, ...form.el, ...history.el],
      update() {
        const x = app.world.hexes[key];
        setText(info, `Руины. Связь с миром оборвалась в день ${day(x.closedTick ?? 0)}. После открытия развитие будет ${Math.round(x.development / 2)} из 100.`);
        form.update(); history.update();
      },
    };
  }

  function hexCard(app, key) {
    const hex = app.world.hexes[key];
    const sub = h('p.muted'), state = h('p');
    const stab = bar('Устойчивость', '#f0d9a0'), dev = bar('Развитие', RAMPS.development[1]), vi = bar('Пустота', RAMPS.void[1]);
    const causes = h('ul.list'), supplies = h('b.num'), bots = h('div.row.wrap');
    const history = historyList(app, key);
    const args = () => [key];
    const found = gated(app, 'Основать город', 'foundCity', args);
    const dissolve = gated(app, 'Распустить город', 'dissolveCity', args);
    const lit = () => app.world.hexes[key].beacon;
    const beacon = gated(app, 'Маяк', 'setBeacon', () => [key, !lit()]);
    const give = gated(app, '+50 припасов', 'giveSupplies', () => [key, 50]);
    found.button.id = 'found'; dissolve.button.id = 'dissolve'; beacon.button.id = 'beacon'; give.button.id = 'give';
    const foundBox = h('div', { onmouseenter: () => { app.preview = key; }, onmouseleave: () => { app.preview = null; } }, found.button, found.reason);
    found.button.addEventListener('focus', () => { app.preview = key; });
    found.button.addEventListener('blur', () => { app.preview = null; });
    const dissolveBox = h('div', null, dissolve.button, dissolve.reason);
    const all = [found, dissolve, beacon, give];

    const portals = VS.DIRS.map((_, d) => {
      const other = VS.neighbor(key, d);
      const [arrow, name] = direction(d);
      const label = h('button.plain', { type: 'button', onclick: () => app.select(other, true) });
      const stateEl = h('div.small.muted'), held = h('div.held.small.muted', { hidden: true });
      const close = gated(app, 'Закрыть', 'closePortal', () => [key, d], { cls: '.compact' });
      const raid = gated(app, 'Вторжение', 'triggerInvasion', () => [key, d], { cls: '.compact' });
      const link = gated(app, 'Соединить', 'openPortal', () => [key, d, ...app.lenses], { cls: '.compact' });
      const choose = h('button.compact', { type: 'button', onclick: () => { app.select(other, true); app.source = key; app.refresh(); } }, 'Открыть…');
      close.button.dataset.close = d; raid.button.dataset.raid = d; link.button.dataset.link = d; choose.dataset.choose = d;
      const el = h('li.portal', null, h('span.arrow', { title: name, 'aria-label': name }, arrow), h('div', { style: 'min-width:0' }, label, stateEl),
        h('div.row', { style: 'gap:4px' }, close.button, link.button, choose, raid.button), held, close.reason, link.reason, raid.reason);
      return {
        el,
        update() {
          const w = app.world, n = w.hexes[other], e = edgeOf(w, key, other), active = !!e?.active;
          const text = n ? n.name : 'Пустота';
          setText(label, text); label.title = `${text}, ${name}`;
          setText(stateEl, active ? 'портал активен' : `${n && !alive(n) ? 'руины, ' : ''}давление ${Math.round(e?.pressure || 0)}`);
          const left = active ? 0 : Math.ceil(((e?.heldUntil ?? 0) - w.tick) / TICKS_PER_DAY);
          held.hidden = left <= 0;
          setText(held, `боты не тронут ещё ${left} дн.`);
          const show = (g, on) => { g.button.hidden = !on; if (on) g.update(); else g.reason.hidden = true; };
          show(close, active); show(link, !active && alive(n)); show(raid, !active);
          choose.hidden = active || alive(n);
        },
      };
    });

    return {
      el: [head(app, hex.name), sub, state, stab.el, dev.el, vi.el,
        h('h3', null, 'Почему меняется устойчивость, в день'), causes,
        h('h3', null, 'Кто здесь'), bots, h('p', null, 'Припасы: ', supplies),
        h('h3', null, 'Вмешаться'), h('div.actions', null, foundBox, dissolveBox, h('div', null, beacon.button, beacon.reason), h('div', null, give.button, give.reason)),
        h('h3', null, 'Шесть порталов'), h('ul.list', null, portals.map((p) => p.el)), ...history.el],
      update() {
        const w = app.world, x = w.hexes[key], role = VS.landRole(w, key);
        const cut = !VS.connected(w).has(key);
        setText(sub, `${ROLE_NAMES[role][0].toUpperCase()}${ROLE_NAMES[role].slice(1)}, ${VS.BIOMES[x.biome].name.toLowerCase()}, застройка: ${STAGES[x.stage]}`);
        const origin = key === w.origin;
        const notes = [x.status === 'weakened' && (origin ? 'Исток слабеет, но никогда не закрывается.' : 'Связь слабеет: земля может закрыться.'), cut && 'Отрезана от Истока.'].filter(Boolean).join(' ');
        setText(state, notes); state.hidden = !notes; state.className = 'bad';
        stab.set(x.stability); dev.set(x.development); vi.set(x.voidInfluence);
        const total = x.causes.reduce((a, c) => a + c.delta, 0);
        const line = (label, v, cls = '') => h('li.cause' + cls, null, h('span', null, label), h('span.num' + (v > 0.05 ? '.good' : v < -0.05 ? '.bad' : ''), null, signed(v)));
        causes.replaceChildren(...(x.causes.length ? [...x.causes.map((c) => line(c.label, c.delta)), line('Итого', total, '.total')] : [h('li.muted', null, 'Причины появятся со следующим тактом.')]));
        setText(supplies, Math.round(x.supplies));
        const n = {};
        let leaving = 0;
        for (const b of w.bots) {
          if (b.at !== key) continue;
          if (b.to === null) n[b.role] = (n[b.role] || 0) + 1; else leaving++;
        }
        bots.replaceChildren(...(Object.keys(n).length
          ? Object.keys(VS.ROLES).filter((r) => n[r]).map((r) => h('span.row', { style: 'margin-right:8px' }, dot(VS.ROLES[r].color), `${VS.ROLES[r].name} ${n[r]}`))
          : [h('span.muted', { style: 'margin-right:8px' }, 'Никого')]), ...(leaving ? [h('span.muted', null, `уходят: ${leaving}`)] : []));
        foundBox.hidden = x.center; dissolveBox.hidden = !x.center;
        if (x.center && app.preview === key) app.preview = null;
        setText(beacon.button, x.beacon ? 'Погасить маяк' : 'Зажечь маяк');
        for (const g of all) g.update();
        for (const p of portals) p.update();
        history.update();
      },
    };
  }

  function rightPanel(app, root) {
    let card = null, sig = '';
    return {
      update() {
        const key = app.selected, hex = key && app.world.hexes[key];
        const kind = !key ? 'world' : !hex ? 'void' : alive(hex) ? 'hex' : 'ruins';
        const next = `${app.generation}|${kind}|${key}`;
        if (next !== sig) {
          sig = next;
          app.preview = null;
          if (kind === 'world' || kind === 'hex') app.source = null;
          card = { world: worldCard, void: voidCard, hex: hexCard, ruins: ruinsCard }[kind](app, key);
          root.replaceChildren(...card.el);
          root.scrollTop = 0;
          document.body.classList.toggle('no-selection', !key);
        }
        card.update();
      },
    };
  }

  // ---------- bottom: chronicle and charts ----------
  function chart(title, field, color) {
    const value = h('b.num'), canvas = h('canvas', { role: 'img' });
    let hoverX = null, last = [];
    canvas.addEventListener('mousemove', (e) => { hoverX = e.offsetX; draw(last); });
    canvas.addEventListener('mouseleave', () => { hoverX = null; draw(last); });
    function draw(stats) {
      last = stats;
      const w = canvas.clientWidth, ht = canvas.clientHeight;
      if (!w || !ht) return;
      const dpr = Math.min(devicePixelRatio || 1, 2);
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(ht * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(ht * dpr); }
      const ctx = canvas.getContext('2d');
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, ht);
      ctx.strokeStyle = '#2a3560'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(0, ht - 1.5); ctx.lineTo(w, ht - 1.5); ctx.stroke();
      if (!stats.length) { setText(value, '…'); return; }
      const t0 = stats[0].tick, t1 = Math.max(t0 + 1, stats[stats.length - 1].tick);
      const max = Math.max(1, ...stats.map((s) => s[field]));
      const X = (s) => 1 + ((s.tick - t0) / (t1 - t0)) * (w - 5), Y = (s) => ht - 2 - (s[field] / max) * (ht - 7);
      ctx.beginPath();
      for (const s of stats) ctx.lineTo(X(s), Y(s));
      ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.lineJoin = 'round'; ctx.stroke();
      let at = stats[stats.length - 1];
      if (hoverX != null) {
        at = stats.reduce((a, s) => (Math.abs(X(s) - hoverX) < Math.abs(X(a) - hoverX) ? s : a));
        ctx.beginPath(); ctx.moveTo(X(at), 0); ctx.lineTo(X(at), ht); ctx.strokeStyle = '#7f8bb8'; ctx.lineWidth = 1; ctx.stroke();
      }
      ctx.beginPath(); ctx.arc(X(at), Y(at), 3, 0, Math.PI * 2); ctx.fillStyle = color; ctx.fill();
      setText(value, hoverX != null ? `${at[field]}, день ${day(at.tick)}` : `${at[field]}, макс. ${max}`);
      canvas.setAttribute('aria-label', `${title}: сейчас ${stats[stats.length - 1][field]}, максимум ${max}`);
    }
    return { el: h('div.chart', null, h('div.row', null, h('span.muted', null, title), value), canvas), draw };
  }

  function bottomPanel(app, root) {
    const LIMIT = 200;
    const list = h('ul.list', { tabIndex: 0, 'aria-label': 'События' });
    let filter = 'all', lastId = null, gen = -1;
    const chips = FILTERS.map(([id, name]) => h('button.compact', { type: 'button', 'data-filter': id, onclick: () => { filter = id; lastId = null; panel.update(); } }, name));
    const people = chart('Население', 'bots', '#8fb8ff'), land = chart('Живые земли', 'hexes', '#f2c14e');
    root.append(h('div', { id: 'chron' }, h('div.chips', { role: 'group', 'aria-label': 'Фильтр хроники' }, chips), list), h('div', { id: 'charts' }, people.el, land.el));
    const panel = {
      update() {
        const [, , types] = FILTERS.find((f) => f[0] === filter);
        const log = app.world.chronicle;
        const newest = log.length ? log[log.length - 1].id : 0;
        const full = lastId === null || gen !== app.generation;
        if (full || newest !== lastId) {
          const fresh = [];
          // A slider dragged within one tick replaces its last event with a newer one.
          if (!full) {
            let i = log.length - 1;
            while (i >= 0 && log[i].id > lastId) i--;
            if (log[i]?.id !== lastId) list.querySelector(`[data-id="${lastId}"]`)?.remove();
          }
          for (let i = log.length - 1; i >= 0 && fresh.length < LIMIT; i--) {
            if (!full && log[i].id <= lastId) break;
            if (matches(log[i], filter, types)) fresh.push(eventItem(app, log[i], true));
          }
          if (full) {
            list.replaceChildren(...fresh);
            list.scrollTop = 0;
            for (const c of chips) { const on = c.dataset.filter === filter; c.classList.toggle('on', on); c.setAttribute('aria-pressed', String(on)); }
          } else if (fresh.length) {
            list.querySelector('.none')?.remove();
            const before = list.scrollHeight, top = list.scrollTop;
            list.prepend(...fresh);
            if (top > 0) list.scrollTop = top + list.scrollHeight - before; // keep the line being read in place
            while (list.children.length > LIMIT) list.lastChild.remove();
          }
          if (!list.children.length) list.append(h('li.muted.none', null, 'Таких событий пока нет.'));
          lastId = newest; gen = app.generation;
        }
        // Stats are sampled every few ticks, so end the lines with the world as it is now.
        const now = VS.core.makeStat(app.world), past = app.world.stats;
        const stats = [...(past.at(-1)?.tick === now.tick ? past.slice(0, -1) : past), now];
        people.draw(stats); land.draw(stats);
      },
    };
    return panel;
  }

  // ---------- map overlays ----------
  function stageTools(app) {
    const layers = document.getElementById('layers'), legend = document.getElementById('legend');
    const buttons = LAYERS.map(([id, name]) => h('button', { type: 'button', role: 'radio', 'data-layer': id, onclick: () => app.setLayer(id) }, name));
    layers.classList.add('group');
    layers.append(...buttons);
    document.getElementById('zoom').append(
      h('button', { type: 'button', 'aria-label': 'Отдалить', onclick: () => app.map.zoom(1 / 1.25) }, '−'),
      h('button', { type: 'button', 'aria-label': 'Приблизить', onclick: () => app.map.zoom(1.25) }, '+'),
      h('button', { id: 'fit', type: 'button', title: 'Показать весь мир и следить за его ростом', onclick: () => app.map.fit(app.world) }, 'Весь мир'));
    const swatch = (style, text) => h('span', null, h('i', { style }), text);
    const ramp = (id, a, b) => [h('span', null, a, h('i.ramp', { style: `background:linear-gradient(90deg,${RAMPS[id]})` }), b)];
    const items = {
      normal: () => [swatch('background:#ffdf94;height:4px', 'портал'), swatch('background:#d83c3e;height:4px', 'закрытый, под давлением'),
        swatch('border:2px solid #fae8b8', 'устойчивость'), swatch('background:#7d48e0', 'влияние Пустоты'), swatch('border:1px dashed #a9b1cd', 'руины')],
      stability: () => ramp('stability', '0, закроется', '100, держится'),
      development: () => ramp('development', '0, глушь', '100, городок'),
      void: () => ramp('void', '0, спокойно', '100, опасно'),
      roles: () => [...Object.entries(ROLE_COLORS).map(([id, c]) => swatch(`background:${c}`, ROLE_NAMES[id])), swatch('border:1px dashed #a9b1cd', 'руины')],
    };
    return {
      sync() {
        for (const b of buttons) { const on = b.dataset.layer === app.layer; b.classList.toggle('on', on); b.setAttribute('aria-checked', String(on)); }
        legend.replaceChildren(...items[app.layer]());
      },
    };
  }

  Object.assign(VS.ui, { h, topBar, leftPanel, rightPanel, bottomPanel, stageTools });
})();
