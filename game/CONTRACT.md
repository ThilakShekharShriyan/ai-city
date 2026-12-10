# Game contract (every AI City game follows this)

The look, rules and theme are yours. The **shape** below is fixed. The test lab imports `game.js` in Node
with no browser, and the arcade loads `index.html` in headless Chromium.

## Files (only these four are collected; everything else is ignored)

| File | Role |
|---|---|
| `index.html` | Page shell. Must contain `<canvas id="game">` and load `main.js` with `<script type="module" src="main.js">`. No external URLs (no CDNs, fonts or images from the network). |
| `style.css` | Styling. |
| `game.js` | **Pure game logic.** ES module. No DOM, no `window`/`document`, no timers, no `Math.random`, no `Date`. All randomness comes from a seeded generator you write. |
| `main.js` | Rendering with the **2D canvas API** on `#game`, keyboard input, and the game loop (`setInterval` or `requestAnimationFrame`). Imports from `./game.js`. |

## `game.js` exports

```js
export const ACTIONS = [/* the actions this game uses, from: "left","right","up","down","fire","restart" */];
export const KEYMAP = { ArrowLeft: "left", /* KeyboardEvent.key -> action */ };
export function createGame({ seed = 1 } = {}) {
  return {
    getState(),     // plain JSON-serializable object; MUST include numeric `score` and boolean `over`
    input(action),  // apply/queue one of ACTIONS. Unknown actions are ignored. Never throws.
    tick(),         // advance exactly one fixed step. No wall-clock time. Never throws, even when over.
    restart(),      // return to exactly the initial state for the same seed
  };
}
```

## Rules the hidden tests rely on

1. **Deterministic:** two games with the same seed and the same sequence of `input`/`tick` calls produce identical `getState()` at every step.
2. **Restart is exact:** after any play, `restart()` makes `getState()` equal to the state right after `createGame`.
3. **Alive:** the state changes either from ticks alone or from input plus ticks. At least one action must change the outcome compared with no input.
4. **Robust:** 2,000 ticks with random valid actions never throw.
5. `getState()` returns a fresh copy. Mutating it must not change the game.
6. In `main.js`, every key in `KEYMAP` calls `game.input(KEYMAP[key])`, and `"restart"` (or Enter/Space when `over`) calls `game.restart()`.

The game must be playable and fun in the browser at 60 fps on a 2D canvas. Draw something visible on the first frame.
