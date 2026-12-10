// The Examiner writes hidden, game-specific tests from the request and the design spec only.
// It never sees any rival's code, and no rival ever sees its tests.
import { client, MODEL, textOf } from "./llm.ts";

export async function writeHiddenTests(prompt: string, design: string, contract: string, signal?: AbortSignal, feedback?: string) {
  const res = await client.beta.messages.create({
    model: MODEL,
    max_tokens: 16000,
    output_config: { effort: "medium" },
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    system: `You are the Examiner in a game-building contest. You write hidden acceptance tests for a browser game
before the builders finish. You only know the request, the shared design spec, and the game contract.

${contract}

Output exactly one JavaScript ES module in a single \`\`\`js block and nothing else. It must
\`export default [ { name, fn(ctx) }, ... ]\` with 6 to 10 tests. ctx = { createGame, ACTIONS, KEYMAP, assert }
(assert is node:assert/strict). Rules:
- Test only through createGame/getState/input/tick/restart and the state fields the design spec names.
- Test the rules the player cares about (scoring, losing, controls, progression). Prefer behaviors that any
  faithful implementation must have; avoid exact pixel sizes, speeds or timings unless the spec fixes them.
- Drive the game with loops of tick()/input() and bounded step counts (at most 5,000 ticks per test).
- No imports, no randomness, no timers, no I/O. Each test must be independent (create its own game).`,
    messages: [{
      role: "user",
      content: `Game request: ${prompt}\n\nDesign spec (DESIGN.md):\n${design}${feedback ? `\n\nYour previous file failed to load: ${feedback}\nFix it.` : ""}`,
    }],
  } as any, { signal });
  if (res.stop_reason === "refusal") throw new Error("the Examiner declined this request");
  const text = textOf(res.content);
  const m = text.match(/```(?:js|javascript|mjs)?\s*\n([\s\S]*?)```/);
  return (m ? m[1] : text).trim() + "\n";
}
