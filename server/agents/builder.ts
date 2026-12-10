// The workshop's builder agent. The loop and the model calls run on the host (model keys never
// enter a VM); every tool executes inside this agent's Archil sandbox.
// Forking: when the workshop sandbox forks, the orchestrator also clones this conversation, so each
// rival continues from the same point in both its machine and its memory.
import Anthropic from "@anthropic-ai/sdk";
import { client, MODEL, textOf } from "./llm.ts";
import type { Machine } from "../machines.ts";

export const GAME_DIR = "/work/game";
const WRITABLE = new Set(["index.html", "style.css", "game.js", "main.js", "DESIGN.md"]);
const MAX_STEPS = 30;

type Msg = Anthropic.Beta.BetaMessageParam;

const TOOLS: Anthropic.Beta.BetaTool[] = [
  {
    name: "write_file",
    description: `Write a whole file in the game folder. Allowed files: ${[...WRITABLE].join(", ")}.`,
    eager_input_streaming: true,
    input_schema: {
      type: "object",
      properties: { path: { type: "string", description: "One of the allowed file names" }, content: { type: "string" } },
      required: ["path", "content"],
    },
  },
  {
    name: "read_file",
    description: "Read a file from the game folder.",
    input_schema: { type: "object", properties: { path: { type: "string" } }, required: ["path"] },
  },
  {
    name: "run",
    description:
      "Run a shell command in the game folder of your Linux VM (Node 24, no network). " +
      "Use it to check your work, e.g. `node --check game.js` or the public contract checks: " +
      "`node /work/checks/run.mjs . /work/checks/universal.mjs`.",
    input_schema: { type: "object", properties: { command: { type: "string" } }, required: ["command"] },
  },
];

export interface BuilderEvents {
  action(tool: string, summary: string): void;
  fileChanged(path: string, bytes: number): void;
}

export function systemPrompt(contract: string) {
  return `You build small browser games inside a Linux VM, as one machine in a city of machines.
Your files live in ${GAME_DIR}. A separate test lab will judge your game with hidden tests you never see, and a
headless browser will play it. Work through tools; keep prose short.

${contract}

Working rules:
- Write complete files with write_file (no partial edits). Keep game.js pure and deterministic.
- Before you finish a phase, run the public contract checks and fix every failure.
- Games must look great on a 2D canvas: strong palette, clear feedback, readable score, a visible first frame.
- When the phase is done, stop calling tools and reply with one short line.`;
}

export class BuilderAgent {
  messages: Msg[] = [];
  steps = 0;
  constructor(public machine: Machine, private system: string, private on: BuilderEvents) {}

  /** A copy of this agent for a forked machine: same memory, new body. */
  fork(machine: Machine, on: BuilderEvents) {
    const child = new BuilderAgent(machine, this.system, on);
    child.messages = structuredClone(this.messages);
    return child;
  }

  async turn(userText: string, signal?: AbortSignal): Promise<string> {
    this.messages.push({ role: "user", content: userText });
    let jsonRetries = 0;
    for (let step = 0; step < MAX_STEPS; step++) {
      signal?.throwIfAborted();
      let message: Anthropic.Beta.BetaMessage;
      try {
        const stream = client.beta.messages.stream({
          model: MODEL,
          max_tokens: 48000,
          system: this.system,
          tools: TOOLS,
          messages: this.messages,
          output_config: { effort: "medium" },
          betas: ["server-side-fallback-2026-07-01"],
          fallbacks: "default",
        } as any, { signal });
        message = await stream.finalMessage();
        jsonRetries = 0;
      } catch (err) {
        if (err instanceof Anthropic.APIError || signal?.aborted || jsonRetries++ >= 2) throw err;
        continue; // unparseable tool input or a dropped connection: re-issue the turn
      }

      if (message.stop_reason === "refusal") throw new Error("the model declined this request");
      if (message.stop_reason === "pause_turn") { this.messages.push({ role: "assistant", content: message.content }); continue; }
      const uses = message.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use");
      if (uses.length === 0) {
        this.messages.push({ role: "assistant", content: message.content });
        return textOf(message.content).trim();
      }
      if (message.stop_reason === "max_tokens") throw new Error("a tool input was cut off at max_tokens");

      this.messages.push({ role: "assistant", content: message.content });
      const results: Anthropic.Beta.BetaToolResultBlockParam[] = [];
      for (const use of uses) {
        this.steps++;
        try {
          results.push({ type: "tool_result", tool_use_id: use.id, content: await this.execute(use) });
        } catch (e) {
          results.push({ type: "tool_result", tool_use_id: use.id, is_error: true, content: String((e as Error).message ?? e) });
        }
      }
      this.messages.push({ role: "user", content: results });
    }
    // Out of steps: close the turn cleanly so the conversation stays valid.
    this.messages.push({ role: "user", content: "Step limit reached for this phase. Stop and reply with one line." });
    return "step limit reached";
  }

  private async execute(use: Anthropic.Beta.BetaToolUseBlock): Promise<string> {
    const input = use.input as Record<string, unknown>;
    if (use.name === "write_file" || use.name === "read_file") {
      const path = typeof input.path === "string" ? input.path.replace(/^\.?\/?(work\/game\/)?/, "") : "";
      if (!WRITABLE.has(path)) throw new Error(`path must be one of: ${[...WRITABLE].join(", ")}`);
      if (use.name === "read_file") {
        const bytes = await this.machine.download(`${GAME_DIR}/${path}`);
        this.on.action("read_file", path);
        return bytes ? new TextDecoder().decode(bytes).slice(0, 60000) : `${path} does not exist yet`;
      }
      if (typeof input.content !== "string") throw new Error("INVALID_JSON: content must be a string; resend the whole file");
      await this.machine.upload(`${GAME_DIR}/${path}`, input.content);
      const bytes = Buffer.byteLength(input.content);
      this.on.fileChanged(path, bytes);
      this.on.action("write_file", `${path} (${bytes.toLocaleString()} bytes)`);
      return `wrote ${path} (${bytes} bytes)`;
    }
    if (use.name === "run") {
      if (typeof input.command !== "string") throw new Error("command must be a string");
      // Local dev backend runs on the developer's own computer: allow only plain node invocations there.
      // On Archil the command runs inside the agent's own microVM, so it is not restricted.
      if (this.machine.id.startsWith("local-") && !/^node [\w./ -]+$/.test(input.command.trim())) {
        throw new Error("in local mode only simple `node <file> [args]` commands are allowed");
      }
      this.on.action("run", input.command.slice(0, 140));
      const r = await this.machine.exec(input.command, { cwd: GAME_DIR, timeoutSeconds: 90 });
      return clip(`exit ${r.exitCode}\n${r.stdout}${r.stderr ? `\n[stderr]\n${r.stderr}` : ""}`);
    }
    throw new Error(`unknown tool ${use.name}`);
  }
}

function clip(s: string, max = 6000) {
  return s.length <= max ? s : `${s.slice(0, max / 2)}\n…[${s.length - max} chars cut]…\n${s.slice(-max / 2)}`;
}
