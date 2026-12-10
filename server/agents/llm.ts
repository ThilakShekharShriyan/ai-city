import Anthropic from "@anthropic-ai/sdk";

export const MODEL = process.env.AI_CITY_MODEL ?? "claude-opus-5-5";
export const client = new Anthropic();

/** True when some Anthropic credential is configured (env key, auth token, or an `ant auth login` profile). */
export async function hasModelCredentials(): Promise<boolean> {
  if (process.env.AI_CITY_FIXTURE === "1") return false;
  if (process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN) return true;
  try {
    const { existsSync, readdirSync } = await import("node:fs");
    const { homedir } = await import("node:os");
    const dir = `${homedir()}/.config/anthropic/credentials`;
    return existsSync(dir) && readdirSync(dir).some((f) => f.endsWith(".json"));
  } catch {
    return false;
  }
}

export function textOf(content: Anthropic.Beta.BetaContentBlock[]) {
  return content.filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text").map((b) => b.text).join("\n");
}
