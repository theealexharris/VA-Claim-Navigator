/**
 * Anthropic Claude provider (DESIGNATED PRIMARY) — Milestone 3/4.
 *
 * INERT until a server-side ANTHROPIC_API_KEY is configured AND AI_PROVIDER=anthropic is selected.
 * No key is required at this stage and NONE is bundled; `available` is false without a key, and
 * `complete()` fails closed (AIConfigError) rather than making an unauthenticated call. Multimodal
 * content (images/PDFs) is translated to Anthropic's native shape (see content.ts). The HTTP transport
 * is injectable so request serialization can be tested with a mock — NO external call in tests.
 */
import type { AIProvider, AIMessage, AICallOptions, ModelKind } from "../types";
import { AIConfigError, AIUnavailableError, AIValidationError } from "../types";
import { toAnthropicMessages } from "../content";

const DEFAULT_FAST = ["claude-haiku-4-5"];
const DEFAULT_SMART = ["claude-sonnet-4-5"];

type FetchImpl = (url: string, init: any) => Promise<any>;

export class AnthropicAIProvider implements AIProvider {
  readonly name = "anthropic";
  private fetchImpl: FetchImpl;
  constructor(opts?: { fetchImpl?: FetchImpl }) { this.fetchImpl = opts?.fetchImpl || ((u, i) => fetch(u, i)); }

  get available(): boolean { return !!(process.env.ANTHROPIC_API_KEY || "").trim(); }
  listModels(kind: ModelKind): string[] { return kind === "smart" ? DEFAULT_SMART : DEFAULT_FAST; }

  async complete(messages: AIMessage[], opts: AICallOptions): Promise<string> {
    const key = (process.env.ANTHROPIC_API_KEY || "").trim();
    if (!key) throw new AIConfigError("Anthropic provider selected but ANTHROPIC_API_KEY is not configured");

    const system = messages.filter((m) => m.role === "system").map((m) => m.content).join("\n\n");
    const nonSystem = messages.filter((m) => m.role !== "system");
    const turns = toAnthropicMessages(nonSystem as any);
    const model = opts.model || this.listModels(opts.kind ?? "smart")[0];

    let res: any;
    try {
      res = await this.fetchImpl("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: { "content-type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01" },
        body: JSON.stringify({ model, max_tokens: opts.maxTokens ?? 1500, temperature: opts.temperature ?? 0.7,
          ...(system ? { system } : {}), messages: turns }),
        signal: (opts as any).signal,
      });
    } catch (e: any) {
      if (e?.name === "AbortError") throw new AIUnavailableError("Anthropic request aborted (timeout)");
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
