# Void Lenses: two prototypes

Two independent pages: `index.html` is the world simulator, `battle.html` is the battle prototype.

## World simulator

A browser sandbox for the "breathing world" idea. Bots open, supply and defend a hex world; you are the director who interferes and watches what happens. The interface is in Russian. All balance numbers are hypotheses, and the main ones are sliders.

## Run

```
npm run dev        # http://localhost:5180 and http://localhost:5180/battle.html
PORT=8080 npm run dev
```

There is nothing to install. Both pages also work when opened directly from disk. The server listens on all interfaces and serves this folder as static files, without caching.

## Test

```
npm test
```

## World controls

| Input | Effect |
| --- | --- |
| Click a hex | Card with the causes of its stability change, actions, portals and history |
| Click an empty cell next to land | Open a portal there with two lenses |
| Drag, wheel | Pan, zoom around the cursor |
| Space | Pause or resume |
| Arrows, `+`, `-`, `0` | Pan, zoom, fit the world (when the map has focus) |
| Escape | Clear the selection |

"Весь мир" fits the map and keeps following the world as it grows, until you pan or zoom.

The same scenario, seed and actions always produce the same world. Ten ticks make a day; x1, x5 and x20 run 2, 10 and 40 ticks per second.

## Battle

`battle.html` is a separate prototype of turn-based battles. It shares no state and no code with the world simulator except hex geometry and basic styles; the two pages only link to each other.

You control one hero; allies and enemies are bots, and you can take over another ally before any turn. Everybody plans 10 slots and all plans run at the same time. There is no miss chance and no random damage: an attack is ordered against an enemy at any distance, even behind a wall, and whether it hits is decided in the slot where it lands, from where the target is at that moment. Leaving melee contact by a step, run, jump or rush gives the enemy a free half-damage blow; the page warns with "!" before you do it. Gear holds three lenses: weapon skill, damage color and jacket.

| Input | Effect |
| --- | --- |
| Click a hex | Walk there; far hexes add the whole path |
| Shift+click, or "Бег" | Run: twice as fast, but you take 25% more damage until another action starts or the plan ends |
| Click any enemy, on the board or in the list | Order an attack on it; for the weapon lens press its button first. A dashed line means it would miss if nobody moved |
| "Рывок", then an enemy | Rush, blade and spear only: closes in while the next actions run, takes no slots, once per turn; it has its own thin lane above the slots |
| "Осторожный отход", then a neighbor hex | Careful step: slow, but no enemy strikes after you |
| Click a planned action | Remove it, together with the actions that depended on it |
| Backspace, Escape | Remove the last action, leave the attack mode |
| Enter, or "Готово" | Send the turn |
| Click an ally portrait | Take control of that ally |

"100 боёв ботами" plays every preset 100 times on the current scenario, bots against bots. Results describe the bots as much as the builds.

## Layout

- `src/hex.js`, `src/invasions.js`, `src/bots.js`, `src/engine.js`, `src/scenarios.js`: the engine, free of DOM, attached to `globalThis.VoidSim`.
- `src/battle/`: everything of the battle page. `rules.js`, `ai.js` and `engine.js` are its engine, free of DOM, at `VoidSim.battle`; `base.js` holds hex drawing math and a DOM helper; `board.js` draws, `ui.js` holds panels, playback and input, `main.js` starts the page. Styles are `style.css` plus `battle.css`.
- `src/ui/map.js`: canvas camera and drawing. `src/ui/panels.js`: DOM panels. `src/ui/main.js`: loop, input, state.
- `server.js`: static server without dependencies.

In the browser console `app` exposes the running simulator: `app.world`, `app.select("0,0")`, `app.act("removeBots", 0.5)`, `app.setSpeed(20)`. On the battle page `battleApp.battle` is the current battle.
