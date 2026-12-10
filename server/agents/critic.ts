// The critic breaks ties: it looks at frames the arcade captured and scores polish from 1 to 10.
import { client, MODEL } from "./llm.ts";

export async function critique(prompt: string, frames: Uint8Array[], signal?: AbortSignal): Promise<{ score: number; reason: string } | null> {
  if (frames.length === 0) return null;
  const res = await client.beta.messages.create({
    model: MODEL,
    max_tokens: 2000,
    output_config: {
      effort: "low",
      format: {
        type: "json_schema",
        schema: {
          type: "object",
          properties: { score: { type: "integer" }, reason: { type: "string" } },
          required: ["score", "reason"],
          additionalProperties: false,
        },
      },
    },
    messages: [{
      role: "user",
      content: [
        ...frames.map((f) => ({ type: "image" as const, source: { type: "base64" as const, media_type: "image/png" as const, data: Buffer.from(f).toString("base64") } })),
        { type: "text" as const, text: `These are frames of a browser game built for the request: "${prompt}". ` +
          `Score its visual polish and how well it matches the request, from 1 (broken or blank) to 10 (delightful). ` +
          `Give a one-sentence reason.` },
      ],
    }],
  } as any, { signal });
  const block = res.content.find((b) => b.type === "text");
  if (!block || block.type !== "text") return null;
  try {
    const j = JSON.parse(block.text);
    return { score: Math.max(1, Math.min(10, Number(j.score) || 1)), reason: String(j.reason ?? "") };
  } catch {
    return null;
  }
}
