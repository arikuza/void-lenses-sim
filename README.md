# Void Lenses: world simulator

A browser sandbox for the "breathing world" idea. Bots open, supply and defend a hex world; you are the director who interferes and watches what happens. The interface is in Russian. All balance numbers are hypotheses, and the main ones are sliders.

## Run

```
npm run dev        # http://localhost:5180
PORT=8080 npm run dev
```

There is nothing to install. The page also works when `index.html` is opened directly from disk. The server listens on all interfaces and serves this folder as static files, without caching.

## Test

```
npm test
```

## Controls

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

## Layout

- `src/hex.js`, `src/invasions.js`, `src/bots.js`, `src/engine.js`, `src/scenarios.js`: the engine, free of DOM, attached to `globalThis.VoidSim`.
- `src/ui/map.js`: canvas camera and drawing. `src/ui/panels.js`: DOM panels. `src/ui/main.js`: loop, input, state.
- `server.js`: static server without dependencies.

In the browser console `app` exposes the running simulator: `app.world`, `app.select("0,0")`, `app.act("removeBots", 0.5)`, `app.setSpeed(20)`.
