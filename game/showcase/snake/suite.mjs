// Hand-written showcase suite for Snake. Uses only the generic contract plus state fields
// a Snake game naturally exposes: snake (head first) and food.
const head = (g) => g.getState().snake[0];

export default [
  {
    name: "starts with a snake, food and score 0",
    fn: ({ createGame, assert }) => {
      const s = createGame({ seed: 1 }).getState();
      assert.ok(Array.isArray(s.snake) && s.snake.length >= 1, "state.snake must be a non-empty array");
      assert.ok(s.food && Number.isInteger(s.food.x) && Number.isInteger(s.food.y), "state.food must be {x,y}");
      assert.equal(s.score, 0);
      assert.equal(s.over, false);
    },
  },
  {
    name: "moves one cell per tick",
    fn: ({ createGame, assert }) => {
      const g = createGame({ seed: 1 });
      const a = head(g);
      g.tick();
      const b = head(g);
      assert.equal(Math.abs(a.x - b.x) + Math.abs(a.y - b.y), 1, "head should move exactly one cell");
    },
  },
  {
    name: "turns on input",
    fn: ({ createGame, assert }) => {
      const g = createGame({ seed: 1 });
      g.tick();
      const a = head(g), b0 = { ...a };
      g.tick();
      const dir = { x: head(g).x - b0.x, y: head(g).y - b0.y };
      const turn = dir.x !== 0 ? "up" : "left";
      const before = head(g);
      g.input(turn);
      g.tick();
      const after = head(g);
      assert.ok(turn === "up" ? after.y === before.y - 1 : after.x === before.x - 1, `did not turn ${turn}`);
    },
  },
  {
    name: "ignores a direct reversal",
    fn: ({ createGame, assert }) => {
      const g = createGame({ seed: 1 });
      const a = head(g);
      g.tick();
      const b = head(g);
      const reverse = b.x > a.x ? "left" : b.x < a.x ? "right" : b.y > a.y ? "up" : "down";
      g.input(reverse);
      g.tick();
      assert.equal(g.getState().over, false, "reversing into itself should be ignored, not fatal");
    },
  },
  {
    name: "running into a wall ends the game",
    fn: ({ createGame, assert }) => {
      const g = createGame({ seed: 1 });
      for (let i = 0; i < 200 && !g.getState().over; i++) g.tick();
      assert.equal(g.getState().over, true);
    },
  },
];
