/**
 * Provider-neutral AI types (Milestone 3).
 *
 * The application's proprietary prompts, regulatory logic, and document/claim frameworks live in
 * server/ai-service.ts and are UNCHANGED. This layer only standardizes HOW a completion is requested
 * and WHICH backend serves it, so InsForge is no longer a hard dependency in Supabase mode.
 */
export type AIRole = "system" | "user" | "assistant";

export interface AIMessage {
  role: AIRole;
  /** string, or a multimodal content array (e.g. text + image) — passed through to the provider. */
  content: any;
}

export type ModelKind = "fast" | "smart";

export interface AICallOptions {
  /** Explicit model id; when omitted the provider picks from its configured list for `kind`. */
  model?: string;
  kind?: ModelKind;
  maxTokens?: number;
  temperature?: number;
  timeoutMs?: number;
  /** Abort signal — the orchestrator aborts the in-flight request when the timeout elapses. */
  signal?: AbortSignal;
  /** Extra provider-specific options (passed through verbatim). Never put secrets here. */
  extra?: Record<string, any>;
}

/** A single backend implementation (mock / insforge / anthropic / openai). */
export interface AIProvider {
  readonly name: string;
  /** True when the provider is configured and usable (e.g. a server-side key is present). */
  readonly available: boolean;
  /** Ordered model list for a kind; first is preferred. Configurable, not hardcoded at call sites. */
  listModels(kind: ModelKind): string[];
  /** Perform a single completion. Must throw a typed AIError subclass on failure. */
  complete(messages: AIMessage[], opts: AICallOptions): Promise<string>;
}

// ── Typed errors so callers (and the route layer) can react consistently ──
export class AIError extends Error {
  constructor(message: string) { super(message); this.name = "AIError"; }
}
/** AI is not configured / selected provider unavailable → FAIL CLOSED (never silently fall back). */
export class AIDisabledError extends AIError {
  constructor(message = "AI is not configured") { super(message); this.name = "AIDisabledError"; }
}
/** Credential/auth/config problem with the selected provider → fail closed, do not leak details. */
export class AIConfigError extends AIError {
  constructor(message = "AI provider is not configured or the key is invalid") { super(message); this.name = "AIConfigError"; }
}
/** Transient/retryable (rate limit, timeout, 5xx, exhausted credits). */
export class AIUnavailableError extends AIError {
  constructor(message = "AI service temporarily unavailable") { super(message); this.name = "AIUnavailableError"; }
}
/** The provider returned content that failed output validation (e.g. empty / malformed). */
export class AIValidationError extends AIError {
  constructor(message = "AI returned an invalid response") { super(message); this.name = "AIValidationError"; }
}
/** Usage/cost control tripped (rate limit or token budget). */
export class AIBudgetError extends AIError {
  constructor(message = "AI usage limit reached") { super(message); this.name = "AIBudgetError"; }
}
