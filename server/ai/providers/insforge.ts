/**
 * InsForge AI provider — wraps the existing InsForge AI gateway so the PRODUCTION path is preserved
 * byte-for-byte behind the new abstraction. This is selected automatically on the InsForge backend
 * (see config.ts) and keeps the app working exactly as before until a production cutover.
 */
import type { AIProvider, AIMessage, AICallOptions, ModelKind } from "../types";
import { AIConfigError, AIUnavailableError } from "../types";

// Default model lists (unchanged from the historical ai-service configuration). Configurable via
// AI_FAST_MODELS / AI_SMART_MODELS at the service layer.
const DEFAULT_FAST = ["openai/gpt-4o-mini", "x-ai/grok-4.1-fast", "deepseek/deepseek-v3.2"];
const DEFAULT_SMART = ["anthropic/claude-sonnet-4.5", "openai/gpt-4o-mini", "x-ai/grok-4.1-fast", "deepseek/deepseek-v3.2"];

function isAuthErr(msg: string): boolean {
  return /invalid token|invalid_token|unauthorized|\banon\b|api[_ ]?key|authentication|\bjwt\b|bearer/i.test(msg);
}
function isRetryable(msg: string): boolean {
  return /insufficient credits|renew cloud api key|forbidden|gateway time|rate limit|too many requests|service unavailable|internal server error/i.test(msg);
}

export class InsforgeAIProvider implements AIProvider {
  readonly name = "insforge";
  get available(): boolean { return !!(process.env.INSFORGE_ANON_KEY || "").trim(); }

  listModels(kind: ModelKind): string[] { return kind === "smart" ? DEFAULT_SMART : DEFAULT_FAST; }

  async complete(messages: AIMessage[], opts: AICallOptions): Promise<string> {
    const { insforge } = await import("../../insforge");
    const model = opts.model || this.listModels(opts.kind ?? "smart")[0];
    try {
      const response = await insforge.ai.chat.completions.create({
        model,
        messages: messages as any,
        maxTokens: opts.maxTokens,
        temperature: opts.temperature,
        ...(opts.extra || {}),
      });
      return (response as any).choices?.[0]?.message?.content || "";
    } catch (err: any) {
      const msg = err?.message || String(err);
      if (isAuthErr(msg)) throw new AIConfigError("InsForge AI auth/config error");
      if (isRetryable(msg)) throw new AIUnavailableError(msg);
      throw err;
    }
  }
}
