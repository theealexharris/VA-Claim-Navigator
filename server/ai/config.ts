/**
 * AI configuration & controls (Milestone 3). All configuration and credentials are SERVER-SIDE and
 * read from environment variables only — never from the client, never logged.
 *
 * Provider selection (AI_PROVIDER): "anthropic" (primary) | "openai" (secondary) | "insforge"
 * (production-compatible default) | "mock" (offline dev/test) | "disabled" (fail closed).
 * When unset: InsForge backend with a configured anon key → "insforge"; otherwise → "disabled"
 * (so Supabase staging without AI config fails closed rather than silently using InsForge).
 *
 * Cross-provider failover is intentionally DISABLED and not env-configurable — enabling it requires a
 * code change after an explicit privacy & security review (Milestone requirement 11).
 */
import { isSupabaseBackend } from "../supabase/env";

export type ProviderName = "anthropic" | "openai" | "insforge" | "mock" | "disabled";

/** HARD CONSTANT — automatic failover between DIFFERENT providers is off until explicitly authorized. */
export const CROSS_PROVIDER_FAILOVER_ENABLED = false;

function envList(name: string): string[] | undefined {
  const v = (process.env[name] || "").trim();
  if (!v) return undefined;
  return v.split(",").map((s) => s.trim()).filter(Boolean);
}
/** Positive-integer env (value must be > 0 to override the default). */
function envInt(name: string, dflt: number): number {
  const n = parseInt((process.env[name] || "").trim(), 10);
  return Number.isFinite(n) && n > 0 ? n : dflt;
}
/** Non-negative-integer env — an explicitly configured ZERO is respected (req. 5). */
function envIntNonNeg(name: string, dflt: number): number {
  const raw = (process.env[name] || "").trim();
  if (raw === "") return dflt;
  const n = parseInt(raw, 10);
  return Number.isFinite(n) && n >= 0 ? n : dflt;
}

export interface AIConfig {
  provider: ProviderName;
  timeoutMs: number;
  maxRetries: number;          // retries per model WITHIN a provider (not across providers)
  maxTokensCap: number;        // hard cap applied to any request's maxTokens
  rateLimitPerMin: number;     // per-process request rate limit (usage control)
  tokenBudget: number;         // 0 = unlimited; otherwise approx (input+output) token budget per process
  maxConcurrent: number;       // 0 = unlimited; otherwise max simultaneous in-flight AI requests
  fastModels?: string[];
  smartModels?: string[];
}

function resolveProvider(): ProviderName {
  const raw = (process.env.AI_PROVIDER || "").trim().toLowerCase();
  if (raw === "anthropic" || raw === "openai" || raw === "insforge" || raw === "mock" || raw === "disabled") return raw;
  if (raw) return "disabled"; // unknown value → fail closed
  // Unset: preserve production (InsForge) only when actually on the InsForge backend with a key.
  if (!isSupabaseBackend() && !!(process.env.INSFORGE_ANON_KEY || "").trim()) return "insforge";
  return "disabled";
}

export function getAIConfig(): AIConfig {
  return {
    provider: resolveProvider(),
    timeoutMs: envInt("AI_TIMEOUT_MS", 30000),
    maxRetries: envIntNonNeg("AI_MAX_RETRIES", 1), // explicit 0 => no retries (req. 5)
    maxTokensCap: envInt("AI_MAX_TOKENS_CAP", 4000),
    rateLimitPerMin: envInt("AI_RATE_LIMIT_PER_MIN", 60),
    tokenBudget: envIntNonNeg("AI_TOKEN_BUDGET", 0),
    maxConcurrent: envIntNonNeg("AI_MAX_CONCURRENT", 0),
    fastModels: envList("AI_FAST_MODELS"),
    smartModels: envList("AI_SMART_MODELS"),
  };
}
