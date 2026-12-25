/**
 * Centralized provider-neutral AI entrypoint (Milestone 3).
 *
 * Responsibilities: select the configured provider (fail closed when disabled/unavailable), apply
 * timeouts, a bounded retry limit WITHIN a single provider (no cross-provider failover), per-process
 * rate limiting and an optional token budget, validate output, and log only REDACTED metadata
 * (provider, model, duration, sizes) — never prompt or response content, PII, or credentials.
 *
 * All existing AI features call this via server/ai-service.ts; their prompts/logic are unchanged.
 */
import type { AIProvider, AIMessage, AICallOptions } from "./types";
import { AIDisabledError, AIUnavailableError, AIValidationError, AIBudgetError, AIConfigError } from "./types";
import { getAIConfig, type ProviderName } from "./config";
import { MockAIProvider } from "./providers/mock";
import { InsforgeAIProvider } from "./providers/insforge";
import { AnthropicAIProvider } from "./providers/anthropic";
import { OpenAIProvider } from "./providers/openai";

export * from "./types";
export { getAIConfig } from "./config";

// ── Test seam: a test may inject a provider so routes/service can be exercised offline. ──
let _override: AIProvider | null = null;
export function __setAIProviderForTests(p: AIProvider | null): void { _override = p; }

function build(name: ProviderName): AIProvider | null {
  switch (name) {
    case "mock": return new MockAIProvider();
    case "insforge": return new InsforgeAIProvider();
    case "anthropic": return new AnthropicAIProvider();
    case "openai": return new OpenAIProvider();
    case "disabled":
    default: return null;
  }
}

export function getAIProvider(): AIProvider | null {
  if (_override) return _override;
  return build(getAIConfig().provider);
}

/** True when AI is configured AND the selected provider is usable right now (for route gating). */
export function isAIAvailable(): boolean {
  const p = getAIProvider();
  return !!p && p.available;
}

// ── Usage controls (per process) ──
// LIMITATION (documented, req. 6): these counters are PER PROCESS and in-memory. They are a safety
// backstop, not a billing system: they are not shared across instances, reset on restart, and do not
// reflect provider-side token accounting. For real cost enforcement across a fleet, use a shared store
// (e.g. Redis) or the provider's usage/billing APIs. Accounting here counts approximate INPUT + OUTPUT
// tokens and charges EACH attempt (so retries count), plus a concurrency gate.
let _windowStart = Date.now();
let _countThisWindow = 0;
let _tokensUsed = 0;
let _inFlight = 0;
function rateLimit(limitPerMin: number) {
  const now = Date.now();
  if (now - _windowStart >= 60_000) { _windowStart = now; _countThisWindow = 0; }
  _countThisWindow++;
  if (_countThisWindow > limitPerMin) throw new AIBudgetError("AI request rate limit reached; try again shortly");
}
function approxTokens(s: any): number {
  const str = typeof s === "string" ? s : JSON.stringify(s ?? "");
  return Math.ceil(str.length / 4);
}
function inputTokens(messages: AIMessage[]): number {
  return messages.reduce((n, m) => n + approxTokens(m.content), 0);
}

/**
 * Run `fn` with a real timeout: an AbortController is passed in and aborted when the deadline elapses,
 * cancelling the underlying request; the timer is always cleared (no leak), and retries do not overlap
 * because each attempt is awaited to completion/abort before the next begins.
 */
async function withTimeout<T>(fn: (signal: AbortSignal) => Promise<T>, ms: number): Promise<T> {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), ms);
  try {
    return await Promise.race([
      fn(ac.signal),
      new Promise<T>((_, reject) => ac.signal.addEventListener("abort",
        () => reject(new AIUnavailableError(`AI request timed out after ${ms}ms`)), { once: true })),
    ]);
  } finally {
    clearTimeout(timer);
    if (!ac.signal.aborted) ac.abort(); // ensure the request is cancelled if the race resolved first
  }
}

/** Redacted metadata log — NEVER content/PII. */
function logMeta(ev: Record<string, any>) {
  try { console.log(`[AI] ${JSON.stringify(ev)}`); } catch { /* ignore */ }
}

/**
 * The single low-level completion call used by the whole app. Selects a model from the provider's
 * configured list for `kind` (or opts.model / config overrides), retries ONLY the same provider up to
 * config.maxRetries, applies timeout + usage controls, and validates non-empty output.
 */
export async function aiComplete(messages: AIMessage[], opts: AICallOptions = {}): Promise<string> {
  const cfg = getAIConfig();
  const provider = getAIProvider();
  if (!provider) throw new AIDisabledError("AI is not configured in this environment");
  if (!provider.available) throw new AIConfigError(`AI provider '${provider.name}' is not configured`);

  rateLimit(cfg.rateLimitPerMin);
  if (cfg.tokenBudget > 0 && _tokensUsed >= cfg.tokenBudget) {
    throw new AIBudgetError("AI token budget for this process has been reached");
  }
  if (cfg.maxConcurrent > 0 && _inFlight >= cfg.maxConcurrent) {
    throw new AIBudgetError("Too many concurrent AI requests; try again shortly");
  }

  const kind = opts.kind ?? "smart";
  const configuredList = (kind === "smart" ? cfg.smartModels : cfg.fastModels);
  const models = opts.model ? [opts.model] : (configuredList && configuredList.length ? configuredList : provider.listModels(kind));
  const maxTokens = Math.min(opts.maxTokens ?? 1500, cfg.maxTokensCap);
  const timeoutMs = opts.timeoutMs ?? cfg.timeoutMs;
  const inTok = inputTokens(messages);

  _inFlight++;
  try {
    let lastErr: any;
    for (const model of models) {
      for (let attempt = 0; attempt <= cfg.maxRetries; attempt++) {
        const started = Date.now();
        // Charge input tokens per attempt (retries included) before the call.
        _tokensUsed += inTok;
        try {
          const out = await withTimeout(
            (signal) => provider.complete(messages, { ...opts, model, kind, maxTokens, timeoutMs, signal }),
            timeoutMs,
          );
          if (!out || !String(out).trim()) throw new AIValidationError("AI returned empty content");
          _tokensUsed += approxTokens(out);
          logMeta({ provider: provider.name, model, kind, ms: Date.now() - started, inMsgs: messages.length, outChars: String(out).length, ok: true });
          return out;
        } catch (err: any) {
          lastErr = err;
          logMeta({ provider: provider.name, model, attempt, ms: Date.now() - started, err: err?.name || "Error", ok: false });
          // Config/auth and budget errors are terminal — fail closed, do not try other models.
          if (err instanceof AIConfigError || err instanceof AIDisabledError || err instanceof AIBudgetError) throw err;
          // Validation + unavailable are retryable within the SAME provider only (no cross-provider failover).
          if (attempt < cfg.maxRetries) await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
        }
      }
    }
    throw (lastErr instanceof AIUnavailableError || lastErr instanceof AIValidationError)
      ? lastErr : new AIUnavailableError(lastErr?.message || "AI service unavailable");
  } finally {
    _inFlight--;
  }
}

/** Reset usage counters — test helper. */
export function __resetAIUsageForTests(): void { _windowStart = Date.now(); _countThisWindow = 0; _tokensUsed = 0; }
