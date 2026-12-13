// Builds the narrated demo from data/demo/script.json, the clean take (scripts/record-clean.mjs) and the slides.
// node scripts/build-narrated.mjs [voice]   (recordings in data/demo/voice/NN.wav replace the synthetic voice)   needs macOS `say`, ffmpeg and Playwright. Output: data/demo/demo-narrated.mp4
// Each beat: synthesize its line, measure it, cut the matching footage (stretched or trimmed to fit), burn its caption.
import { chromium } from "playwright";
import { execFileSync } from "node:child_process";
import fs from "node:fs";

const D = "data/demo", W = `${D}/build`, VOICE = process.argv[2] ?? "Samantha", RATE = "188";
const script = JSON.parse(fs.readFileSync(`${D}/script.json`, "utf8"));
const marks = JSON.parse(fs.readFileSync(`${D}/clean/marks.json`, "utf8"));
const TAKE = `${D}/clean/take.webm`;
fs.rmSync(W, { recursive: true, force: true }); fs.mkdirSync(W, { recursive: true });
const run = (cmd, args) => execFileSync(cmd, args, { stdio: ["ignore", "pipe", "pipe"] }).toString();
const dur = (f) => Number(run("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", f]));
const takeLen = dur(TAKE);

// footage spec -> source start (s); "+" means "continue where the previous beat stopped"
const START = { rewind: marks.rewind - 2.0, start: marks.start + 0.3, checkpoint: marks.checkpoint - 1.2, forks: marks.forks - 1.0,
  examiner: marks.examiner - 0.5, lab: marks.lab - 0.3, arcade: marks.arcade - 0.3, chaos: marks.zencheck - 0.5,
  hot: marks.hot - 0.6, winner: marks.winner - 0.6, warehouse: marks.warehouse - 0.2, play: marks.play + 0.4 };
const GAP = 0.45; // silence after each line

// 1. captions as transparent PNGs, same look as the recorder's
const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1600, height: 900 } });
for (const [i, beat] of script.beats.entries()) {
  if (!beat.display || beat.footage === "slide:title" || beat.footage === "slide:close") continue;
  await p.setContent(`<html><head><link href="https://fonts.googleapis.com/css2?family=Geist:wght@600&display=swap" rel="stylesheet"></head>
    <body style="margin:0;background:transparent;width:1600px;height:900px;position:relative">
    <div style="position:absolute;left:50%;bottom:${beat.footage === "slide:results" ? 40 : beat.footage.startsWith("slide") ? 120 : 182}px;transform:translateX(-50%);width:max-content;max-width:900px;text-align:center;
      font:600 23px/1.38 Geist,system-ui,sans-serif;color:#fff;background:rgba(6,9,20,.88);border:1px solid rgba(127,212,255,.5);border-radius:14px;
      padding:12px 22px;box-shadow:0 10px 40px rgba(0,0,0,.6)">${beat.display.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</div></body></html>`);
  await p.waitForTimeout(400);
  await p.screenshot({ path: `${W}/cap-${i}.png`, omitBackground: true });
}
await b.close();

// 2. voice + footage per beat
let prevEnd = 0;
const parts = [];
for (const [i, beat] of script.beats.entries()) {
  // Your own voice wins: data/demo/voice/01.wav … 18.wav (one per beat, in script order); the rest is synthesized.
  const mine = `${D}/voice/${String(i + 1).padStart(2, "0")}.wav`;
  if (fs.existsSync(mine)) run("ffmpeg", ["-y", "-loglevel", "error", "-i", mine, "-af", "afftdn=nf=-28,highpass=f=80", "-ar", "48000", "-ac", "1", `${W}/v-${i}.aiff`]);
  else run("say", ["-v", VOICE, "-r", RATE, "-o", `${W}/v-${i}.aiff`, beat.tts]);
  const voice = dur(`${W}/v-${i}.aiff`), len = voice + GAP;
  const cap = fs.existsSync(`${W}/cap-${i}.png`) ? [`-i`, `${W}/cap-${i}.png`] : [];
  const out = `${W}/seg-${i}.mp4`;
  const enc = ["-c:v", "libx264", "-crf", "19", "-preset", "medium", "-pix_fmt", "yuv420p", "-r", "25"];
  if (beat.footage.startsWith("slide:")) {
    const img = `${D}/slides/${beat.footage.slice(6)}.png`;
    const zoom = `zoompan=z='1+0.035*on/${Math.round(len * 25)}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${Math.round(len * 25)}:s=1600x900:fps=25`;
    const vf = cap.length ? `[0:v]${zoom}[bg];[bg][1:v]overlay=0:0` : `[0:v]${zoom}`;
    run("ffmpeg", ["-y", "-loglevel", "error", "-loop", "1", "-t", String(len), "-i", img, ...cap, "-filter_complex", vf, "-t", String(len), ...enc, "-an", out]);
  } else {
    const key = beat.footage.split(":")[1];
    // Each beat starts at its own mark (never before the previous beat's footage ended) and stops before the next
    // beat's mark, so what is said always matches what is shown. Short footage is slowed (at most 1.3x), then held.
    const cold = beat.id === "cold";
    const s = cold ? START[key] : Math.max(key.endsWith("+") ? prevEnd : (START[key] ?? prevEnd), prevEnd);
    const next = script.beats.slice(i + 1).find((x) => !x.footage.startsWith("slide:") && !x.footage.split(":")[1].endsWith("+"));
    const nextAt = cold || !next ? takeLen - 0.1 : START[next.footage.split(":")[1]];
    const avail = Math.max(0.5, Math.min(nextAt, takeLen - 0.1) - s);
    const stretch = Math.min(1.3, Math.max(1, len / avail));
    const src = Math.min(avail, len / stretch);
    const vf = `[0:v]trim=start=${s.toFixed(3)}:duration=${src.toFixed(3)},setpts=(PTS-STARTPTS)*${stretch.toFixed(4)},tpad=stop_mode=clone:stop_duration=${len}` +
      (cap.length ? `[bg];[bg][1:v]overlay=0:0` : "");
    run("ffmpeg", ["-y", "-loglevel", "error", "-i", TAKE, ...cap, "-filter_complex", vf, "-t", String(len), ...enc, "-an", out]);
    if (!cold) prevEnd = s + src;
    beat._src = { start: +s.toFixed(2), used: +src.toFixed(2), stretch: +stretch.toFixed(2) };
  }
  run("ffmpeg", ["-y", "-loglevel", "error", "-i", `${W}/v-${i}.aiff`, "-af", `apad=pad_dur=${GAP}`, "-t", String(len), "-ar", "48000", "-ac", "2", `${W}/a-${i}.wav`]);
  parts.push({ i, id: beat.id, len: +len.toFixed(2), ...(beat._src ?? {}) });
}

// 3. join, normalize the voice, mux
fs.writeFileSync(`${W}/v.txt`, parts.map((x) => `file 'seg-${x.i}.mp4'`).join("\n"));
fs.writeFileSync(`${W}/a.txt`, parts.map((x) => `file 'a-${x.i}.wav'`).join("\n"));
run("ffmpeg", ["-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", `${W}/v.txt`, "-c", "copy", `${W}/video.mp4`]);
run("ffmpeg", ["-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", `${W}/a.txt`, "-af", "loudnorm=I=-16:TP=-1.5:LRA=11", "-ar", "48000", `${W}/voice.wav`]);
run("ffmpeg", ["-y", "-loglevel", "error", "-i", `${W}/video.mp4`, "-i", `${W}/voice.wav`, "-c:v", "copy", "-c:a", "aac", "-b:a", "160k", "-shortest", "-movflags", "+faststart", `${D}/demo-narrated.mp4`]);
let t = 0;
const timeline = parts.map((x) => { const r = { ...x, at: +t.toFixed(2) }; t += x.len; return r; });
fs.writeFileSync(`${D}/demo-narrated.timeline.json`, JSON.stringify(timeline, null, 1));
console.log(JSON.stringify({ total: +t.toFixed(1), parts: timeline }, null, 0));
