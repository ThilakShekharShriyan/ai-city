// Pure Snake logic. No DOM, no timers, no Math.random. See CONTRACT.md.

const DELTAS = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };
export const ACTIONS = ["up", "down", "left", "right"];
export const KEYMAP = { ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right", w: "up", s: "down", a: "left", d: "right" };
const OPPOSITE = { up: "down", down: "up", left: "right", right: "left" };

function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13; s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5; s >>>= 0;
    return s / 4294967296;
  };
}

export function createGame({ cols = 20, rows = 20, seed = 1 } = {}) {
  let rand, snake, dir, queued, food, score, over;

  function placeFood() {
    const free = [];
    for (let y = 0; y < rows; y++)
      for (let x = 0; x < cols; x++)
        if (!snake.some((c) => c.x === x && c.y === y)) free.push({ x, y });
    food = free.length ? free[Math.floor(rand() * free.length)] : null;
  }

  function restart() {
    rand = rng(seed);
    const hx = Math.floor(cols / 2), hy = Math.floor(rows / 2);
    snake = [{ x: hx, y: hy }, { x: hx - 1, y: hy }, { x: hx - 2, y: hy }];
    dir = "right";
    queued = null;
    score = 0;
    over = false;
    placeFood();
  }

  function input(next) {
    if (!DELTAS[next]) return;
    if (next === OPPOSITE[dir]) return;
    queued = next;
  }

  function tick() {
    if (over) return;
    if (queued) { dir = queued; queued = null; }
    const [dx, dy] = DELTAS[dir];
    const head = { x: snake[0].x + dx, y: snake[0].y + dy };
    const eating = food && head.x === food.x && head.y === food.y;
    const body = eating ? snake : snake.slice(0, -1);
    if (head.x < 0 || head.y < 0 || head.x >= cols || head.y >= rows ||
        body.some((c) => c.x === head.x && c.y === head.y)) {
      over = true;
      return;
    }
    snake = [head, ...body];
    if (eating) { score += 1; placeFood(); }
  }

  function getState() {
    return {
      snake: snake.map((c) => ({ ...c })),
      dir, food: food && { ...food }, score, over, cols, rows,
    };
  }

  function setFood(cell) { food = { x: cell.x, y: cell.y }; }

  restart();
  return { getState, input, tick, restart, setFood };
}
