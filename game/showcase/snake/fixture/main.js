import { createGame, KEYMAP } from "./game.js";

const COLS = 20, ROWS = 20;
const canvas = document.getElementById("game");
const ctx = canvas.getContext("2d");
const scoreEl = document.getElementById("score");
const cell = canvas.width / COLS;

let game = createGame({ cols: COLS, rows: ROWS, seed: 1 + Math.floor(Math.random() * 100000) });

addEventListener("keydown", (e) => {
  if (KEYMAP[e.key]) { game.input(KEYMAP[e.key]); e.preventDefault(); }
  if ((e.key === " " || e.key === "Enter") && game.getState().over) game.restart();
});

function glow(color, blur) { ctx.shadowColor = color; ctx.shadowBlur = blur; ctx.fillStyle = color; }

function draw() {
  const s = game.getState();
  ctx.shadowBlur = 0;
  ctx.fillStyle = "#0b0f1e";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.strokeStyle = "rgba(120,140,255,0.06)";
  for (let i = 0; i <= COLS; i++) {
    ctx.beginPath(); ctx.moveTo(i * cell, 0); ctx.lineTo(i * cell, canvas.height); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, i * cell); ctx.lineTo(canvas.width, i * cell); ctx.stroke();
  }
  if (s.food) {
    glow("#ff4fd8", 18);
    ctx.beginPath();
    ctx.arc((s.food.x + 0.5) * cell, (s.food.y + 0.5) * cell, cell * 0.32, 0, Math.PI * 2);
    ctx.fill();
  }
  s.snake.forEach((c, i) => {
    glow(i === 0 ? "#b8fff0" : "#39ffb6", i === 0 ? 22 : 12);
    ctx.fillRect(c.x * cell + 2, c.y * cell + 2, cell - 4, cell - 4);
  });
  ctx.shadowBlur = 0;
  scoreEl.textContent = String(s.score);
  if (s.over) {
    ctx.fillStyle = "rgba(5,8,20,0.7)";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    glow("#ff4fd8", 20);
    ctx.font = "bold 28px monospace";
    ctx.textAlign = "center";
    ctx.fillText("GAME OVER", canvas.width / 2, canvas.height / 2);
    ctx.font = "14px monospace";
    ctx.fillText("press space to restart", canvas.width / 2, canvas.height / 2 + 28);
  }
}

setInterval(() => { game.tick(); draw(); }, 110);
draw();
