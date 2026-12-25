/**
 * OpenAI provider (DESIGNATED SECONDARY) — Milestone 3/4.
 *
 * INERT until a server-side OPENAI_API_KEY is configured AND AI_PROVIDER=openai is selected. No key is
 * required at this stage and none is bundled; `available` is false without a key and `complete()` fails
 * closed (AIConfigError). Being secondary does NOT enable automatic cross-provider failover (disabled;
 * see config.CROSS_PROVIDER_FAILOVER_ENABLED). Multimodal content is translated to OpenAI's shape
 * (content.ts). The HTTP transport is injectable so serialization can be tested without an external call.
 */
import type { AIProvider, AIMessage, AICallOptions, ModelKind } from "../types";
import { AIConfigError, AIUnavailableError, AIValidationError } from "../types";
import { toOpenAIMessages } from "../content";

const DEFAULT_FAST = ["gpt-4o-mini"];
const DEFAULT_SMART = ["gpt-4o"];

type FetchImpl = (url: string, init: any) => Promise<any>;

export class OpenAIProvider implements AIProvider {
  readonly name = "openai";
  private fetchImpl: FetchImpl;
  constructor(opts?: { fetchImpl?: FetchImpl }) { this.fetchImpl = opts?.fetchImpl || ((u, i) => fetch(u, i)); }

  get available(): boolean { return !!(process.env.OPENAI_API_KEY || "").trim(); }
  listModels(kind: ModelKind): string[] { return kind === "smart" ? DEFAULT_SMART : DEFAULT_FAST; }

  async complete(messages: AIMessage[], opts: AICallOptions): Promise<string> {
    const key = (process.env.OPENAI_API_KEY || "").trim();
    if (!key) throw new AIConfigError("OpenAI provider selected but OPENAI_API_KEY is not configured");
    const model = opts.model || this.listModels(opts.kind ?? "smart")[0];

    let res: any;
    try {
      res = await this.fetchImpl("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
        body: JSON.stringify({ model, max_tokens: opts.maxTokens ?? 1500, temperature: opts.temperature ?? 0.7,
          messages: toOpenAIMessages(messages as any) }),
        signal: (opts as any).signal,
      });
    } catch (e: any) {
      if (e?.name === "AbortError") throw new AIUnavailableError("OpenAI request aborted (timeout)");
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
