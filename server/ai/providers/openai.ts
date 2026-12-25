/**
 * OpenAI provider (DESIGNATED SECONDARY) — Milestone 3.
 *
 * INERT until a server-side OPENAI_API_KEY is configured AND AI_PROVIDER=openai is selected. No key is
 * required at this stage and none is bundled; `available` is false without a key and `complete()` fails
 * closed (AIConfigError). NOTE: being the secondary provider does NOT enable automatic cross-provider
 * failover — that remains disabled (see config.CROSS_PROVIDER_FAILOVER_ENABLED) until a security
 * review authorizes it. Not exercised by the test suite (which uses the mock provider).
 */
import type { AIProvider, AIMessage, AICallOptions, ModelKind } from "../types";
import { AIConfigError, AIUnavailableError, AIValidationError } from "../types";

const DEFAULT_FAST = ["gpt-4o-mini"];
const DEFAULT_SMART = ["gpt-4o"];

export class OpenAIProvider implements AIProvider {
  readonly name = "openai";
  get available(): boolean { return !!(process.env.OPENAI_API_KEY || "").trim(); }

  listModels(kind: ModelKind): string[] { return kind === "smart" ? DEFAULT_SMART : DEFAULT_FAST; }

  async complete(messages: AIMessage[], opts: AICallOptions): Promise<string> {
    const key = (process.env.OPENAI_API_KEY || "").trim();
    if (!key) throw new AIConfigError("OpenAI provider selected but OPENAI_API_KEY is not configured");
    const model = opts.model || this.listModels(opts.kind ?? "smart")[0];

    let res: Response;
    try {
      res = await fetch("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
        body: JSON.stringify({ model, max_tokens: opts.maxTokens ?? 1500, temperature: opts.temperature ?? 0.7,
          messages: messages.map((m) => ({ role: m.role, content: m.content })) }),
      });
    } catch (e: any) {
      throw new AIUnavailableError("OpenAI request failed to send");
    }
    if (res.status === 401 || res.status === 403) throw new AIConfigError("OpenAI auth failed");
    if (res.status === 429 || res.status >= 500) throw new AIUnavailableError(`OpenAI transient error (${res.status})`);
    if (!res.ok) throw new AIValidationError(`OpenAI error (${res.status})`);
    const data: any = await res.json().catch(() => null);
    const text = data?.choices?.[0]?.message?.content || "";
    if (!text) throw new AIValidationError("OpenAI returned empty content");
    return text;
  }
}
