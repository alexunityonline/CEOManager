// Server-only Claude client. The key lives in ANTHROPIC_API_KEY and is
// never sent to the browser.
//
// One helper: send a system prompt and some data, get back JSON that
// matches a schema. Anything ingested (board text, comments) goes in the
// user turn inside <data> tags, and the system prompt says it is data,
// never instructions.
import "server-only";
import Anthropic from "@anthropic-ai/sdk";

export const CLAUDE_MODEL = "claude-opus-5-5";

export class ClaudeError extends Error {}

export function isClaudeConfigured(): boolean {
  return Boolean(process.env.ANTHROPIC_API_KEY);
}

let client: Anthropic | null = null;
function claude(): Anthropic {
  // Four minutes, one retry: cron and Server Actions stop at five.
  client ??= new Anthropic({ timeout: 240_000, maxRetries: 1 });
  return client;
}

export async function claudeJson<T>(opts: {
  system: string;
  data: unknown;
  instruction: string;
  schema: Record<string, unknown>;
  effort?: "low" | "medium" | "high";
}): Promise<T> {
  if (!isClaudeConfigured()) throw new ClaudeError("ANTHROPIC_API_KEY is not set.");

  let message;
  try {
    // Streamed so a long answer cannot hit an HTTP timeout. A declined
    // request is re-run server side on Anthropic's recommended fallback.
    message = await claude()
      .beta.messages.stream({
        model: CLAUDE_MODEL,
        max_tokens: 32_000,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        thinking: { type: "adaptive" },
        output_config: { effort: opts.effort ?? "medium", format: { type: "json_schema", schema: opts.schema } },
        system: opts.system,
        messages: [
          {
            role: "user",
            content: `<data>\n${JSON.stringify(opts.data)}\n</data>\n\n${opts.instruction}`,
          },
        ],
      })
      .finalMessage();
  } catch (err) {
    if (err instanceof Anthropic.AuthenticationError) throw new ClaudeError("ANTHROPIC_API_KEY was rejected.");
    if (err instanceof Anthropic.RateLimitError) throw new ClaudeError("Claude API rate limit. Try again shortly.");
    if (err instanceof Anthropic.APIError) throw new ClaudeError(`Claude API error ${err.status ?? ""}`.trim());
    throw new ClaudeError(err instanceof Error ? err.message : "Claude API call failed.");
  }

  if (message.stop_reason === "refusal") throw new ClaudeError("Claude declined the request.");
  if (message.stop_reason === "max_tokens") throw new ClaudeError("Claude's answer was cut off.");
  const text = message.content
    .filter((b) => b.type === "text")
    .map((b) => b.text)
    .join("");
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new ClaudeError("Claude returned text that is not valid JSON.");
  }
}
