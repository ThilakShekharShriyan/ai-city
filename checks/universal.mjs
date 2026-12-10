// Universal contract checks: apply to every AI City game, whatever it is.
// A suite is a default-exported array of { name, fn(ctx) }. ctx = { createGame, ACTIONS, KEYMAP, assert, source }.

function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}
const snap = (g) => JSON.stringify(g.getState());
const playable = (A) => A.filter((a) => a !== "restart");

function play(g, ACTIONS, steps, seed) {
  const r = rng(seed), acts = playable(ACTIONS);
  const trace = [];
  for (let i = 0; i < steps; i++) {
    if (acts.length && r() < 0.35) g.input(acts[Math.floor(r() * acts.length)]);
    g.tick();
    trace.push(snap(g));
  }
  return trace;
}

export default [
  {
    name: "pure module: no DOM, timers, Math.random or Date",
    fn: ({ source, assert }) => {
      const banned = [/\bMath\.random\b/, /\bDate\b/, /\bperformance\.now\b/, /\bsetTimeout\b/, /\bsetInterval\b/,
        /\brequestAnimationFrame\b/, /\bdocument\./, /\bwindow\./];
      const code = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
      const hit = banned.find((re) => re.test(code));
      assert.ok(!hit, `game.js uses ${hit}`);
    },
  },
  {
    name: "exports ACTIONS, KEYMAP and createGame",
    fn: ({ createGame, ACTIONS, KEYMAP, assert }) => {
      assert.ok(Array.isArray(ACTIONS) && ACTIONS.length > 0, "ACTIONS must be a non-empty array");
      assert.ok(KEYMAP && typeof KEYMAP === "object" && Object.keys(KEYMAP).length > 0, "KEYMAP must map keys to actions");
      for (const a of Object.values(KEYMAP)) assert.ok(ACTIONS.includes(a), `KEYMAP maps to unknown action ${a}`);
      assert.equal(typeof createGame, "function");
    },
  },
  {
    name: "state has numeric score and boolean over, and is JSON-safe",
    fn: ({ createGame, assert }) => {
      const s = createGame({ seed: 7 }).getState();
      assert.equal(typeof s.score, "number", "state.score must be a number");
      assert.equal(typeof s.over, "boolean", "state.over must be a boolean");
      assert.deepEqual(JSON.parse(JSON.stringify(s)), s, "state must survive a JSON round-trip");
    },
  },
  {
    name: "getState returns a copy",
    fn: ({ createGame, assert }) => {
      const g = createGame({ seed: 3 });
      const before = snap(g);
      const s = g.getState();
      s.score = 999999; s.over = !s.over;
      assert.equal(snap(g), before, "mutating getState() output changed the game");
    },
  },
  {
    name: "deterministic for the same seed and inputs",
    fn: ({ createGame, ACTIONS, assert }) => {
      const a = play(createGame({ seed: 42 }), ACTIONS, 500, 9);
      const b = play(createGame({ seed: 42 }), ACTIONS, 500, 9);
      const i = a.findIndex((s, k) => s !== b[k]);
      assert.equal(i, -1, `states diverged at step ${i}`);
    },
  },
  {
    name: "restart returns to the exact initial state",
    fn: ({ createGame, ACTIONS, assert }) => {
      const g = createGame({ seed: 11 });
      const initial = snap(g);
      play(g, ACTIONS, 300, 5);
      g.restart();
      assert.equal(snap(g), initial);
    },
  },
  {
    name: "alive: ticks or input change the state",
    fn: ({ createGame, ACTIONS, assert }) => {
      const base = createGame({ seed: 5 });
      const initial = snap(base);
      for (let i = 0; i < 30; i++) base.tick();
      const idle = snap(base);
      let reacts = false;
      for (const a of playable(ACTIONS)) {
        const g = createGame({ seed: 5 });
        g.input(a);
        for (let i = 0; i < 30; i++) g.tick();
        if (snap(g) !== idle) { reacts = true; break; }
      }
      assert.ok(idle !== initial || reacts, "nothing changes with ticks or with any input");
      assert.ok(reacts, "no action changes the outcome compared with no input");
    },
  },
  {
    name: "robust: 2,000 random ticks never throw",
    fn: ({ createGame, ACTIONS }) => {
      for (const seed of [1, 2, 3]) {
        const g = createGame({ seed });
        play(g, ACTIONS, 2000, seed * 31);
        g.input("not-an-action");
        g.tick();
        g.restart();
      }
    },
  },
];
