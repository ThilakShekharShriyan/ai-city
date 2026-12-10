// Starter rendering loop. Replace freely, but keep: canvas#game, KEYMAP wiring, restart, 2D canvas.
import { createGame, KEYMAP } from "./game.js";

const canvas = document.getElementById("game");
const ctx = canvas.getContext("2d");
const game = createGame({ seed: 1 + Math.floor(Math.random() * 1e6) });

addEventListener("keydown", (e) => {
  const action = KEYMAP[e.key];
  if (action === "restart" || ((e.key === "Enter" || e.key === " ") && game.getState().over)) game.restart();
  else if (action) game.input(action);
  if (action || e.key === " ") e.preventDefault();
});

function draw() {
  const s = game.getState();
  ctx.fillStyle = "#0b0f1e";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "#69d9b0";
  ctx.font = "20px monospace";
  ctx.fillText(`score ${s.score}`, 16, 32);
}

setInterval(() => { game.tick(); draw(); }, 1000 / 30);
draw();
