/**
 * Anthropic Claude provider (DESIGNATED PRIMARY) — Milestone 3.
 *
 * INERT until a server-side ANTHROPIC_API_KEY is configured AND AI_PROVIDER=anthropic is selected.
 * No key is required at this stage and NONE is bundled; `available` is false without a key, and
 * `complete()` fails closed (AIConfigError) rather than making an unauthenticated call. The dummy
 * value note: in the cloud sandbox a real key is injected by the proxy, so this code never needs the
 * real secret in-process. Not exercised by the test suite (which uses the mock provider).
 */
import type { AIProvider, AIMessage, AICallOptions, ModelKind } from "../types";
import { AIConfigError, AIUnavailableError, AIValidationError } from "../types";

const DEFAULT_FAST = ["claude-haiku-4-5"];
const DEFAULT_SMART = ["claude-sonnet-4-5"];

export class AnthropicAIProvider implements AIProvider {
  readonly name = "anthropic";
  get available(): boolean { return !!(process.env.ANTHROPIC_API_KEY || "").trim(); }

  listModels(kind: ModelKind): string[] { return kind === "smart" ? DEFAULT_SMART : DEFAULT_FAST; }

  async complete(messages: AIMessage[], opts: AICallOptions): Promise<string> {
    const key = (process.env.ANTHROPIC_API_KEY || "").trim();
    if (!key) throw new AIConfigError("Anthropic provider selected but ANTHROPIC_API_KEY is not configured");

    // Anthropic takes a top-level `system` string; other messages are user/assistant.
    const system = messages.filter((m) => m.role === "system").map((m) => m.content).join("\n\n");
    const turns = messages.filter((m) => m.role !== "system").map((m) => ({ role: m.role, content: m.content }));
    const model = opts.model || this.listModels(opts.kind ?? "smart")[0];

    let res: Response;
    try {
      res = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: { "content-type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01" },
        body: JSON.stringify({ model, max_tokens: opts.maxTokens ?? 1500, temperature: opts.temperature ?? 0.7,
          ...(system ? { system } : {}), messages: turns }),
      });
    } catch (e: any) {
      throw new AIUnavailableError("Anthropic request failed to send");
    }
    if (res.status === 401 || res.status === 403) throw new AIConfigError("Anthropic auth failed");
    if (res.status === 429 || res.status >= 500) throw new AIUnavailableError(`Anthropic transient error (${res.status})`);
    if (!res.ok) throw new AIValidationError(`Anthropic error (${res.status})`);
    const data: any = await res.json().catch(() => null);
    const text = data?.content?.map((b: any) => b?.text ?? "").join("") || "";
    if (!text) throw new AIValidationError("Anthropic returned empty content");
    return text;
  }
}
