/**
 * AI architecture test suite (Milestone 3) — fully OFFLINE, ZERO external AI calls.
 * Exercises the provider abstraction, the disabled/fail-closed behavior, error handling (malformed,
 * timeout, unavailable, unauthorized), usage controls, and confirms existing AI service functions
 * route through the provider. Run: npm run test:ai
 */
import assert from "node:assert";
import {
  aiComplete, getAIProvider, isAIAvailable, __setAIProviderForTests, __resetAIUsageForTests,
  AIDisabledError, AIConfigError, AIUnavailableError, AIBudgetError, type AIMessage,
} from "./index";
import { MockAIProvider } from "./providers/mock";
import { AnthropicAIProvider } from "./providers/anthropic";
import { OpenAIProvider } from "./providers/openai";
import { getAIConfig } from "./config";

let passed = 0;
const check = async (n: string, fn: () => Promise<void> | void) => {
  try { await fn(); passed++; console.log(`  ✓ ${n}`); }
  catch (e: any) { process.exitCode = 1; console.error(`  ✗ ${n}\n    ${e?.message}`); }
};
const MSGS: AIMessage[] = [{ role: "system", content: "sys" }, { role: "user", content: "hi" }];

function resetEnv() {
  for (const k of ["AI_PROVIDER","AI_MAX_RETRIES","AI_TIMEOUT_MS","AI_RATE_LIMIT_PER_MIN","AI_TOKEN_BUDGET","ANTHROPIC_API_KEY","OPENAI_API_KEY","INSFORGE_ANON_KEY","AI_FAST_MODELS","AI_SMART_MODELS"])
    delete process.env[k];
  __setAIProviderForTests(null);
  __resetAIUsageForTests();
}

async function main() {
  console.log("Independent AI architecture tests (offline, no external calls)\n");

  // ── Provider selection / fail-closed ──
  await check("unset AI_PROVIDER on Supabase backend => disabled (no silent InsForge)", () => {
    resetEnv();
    process.env.BACKEND_PROVIDER = "supabase";
    assert.strictEqual(getAIConfig().provider, "disabled");
    assert.strictEqual(getAIProvider(), null);
    assert.strictEqual(isAIAvailable(), false);
  });

  await check("disabled provider => aiComplete throws AIDisabledError (fail closed)", async () => {
    resetEnv();
    process.env.AI_PROVIDER = "disabled";
    await assert.rejects(() => aiComplete(MSGS), (e: any) => e instanceof AIDisabledError);
  });

  await check("unknown AI_PROVIDER value => disabled (fail closed, not a crash)", () => {
    resetEnv();
    process.env.AI_PROVIDER = "totally-unknown";
    assert.strictEqual(getAIConfig().provider, "disabled");
  });

  // ── Mock provider happy path ──
  await check("mock provider returns deterministic content, makes no external call", async () => {
    resetEnv();
    __setAIProviderForTests(new MockAIProvider({ mode: "ok" }));
    const out = await aiComplete(MSGS);
    assert.ok(out.includes("MOCK_AI_RESPONSE"));
  });

  await check("canned response flows through unchanged", async () => {
    resetEnv();
    __setAIProviderForTests(new MockAIProvider({ response: '{"ratingCriteria":"x","evidenceNeeded":"y","commonMistakes":"z","tips":"t"}' }));
    const out = await aiComplete(MSGS);
    assert.deepStrictEqual(JSON.parse(out).ratingCriteria, "x");
  });

  // ── Error handling ──
  await check("unauthorized provider => AIConfigError (terminal, fail closed)", async () => {
    resetEnv();
    process.env.AI_MAX_RETRIES = "1";
    __setAIProviderForTests(new MockAIProvider({ mode: "unauthorized" }));
    await assert.rejects(() => aiComplete(MSGS), (e: any) => e instanceof AIConfigError);
  });

  await check("unavailable provider => AIUnavailableError after bounded retries", async () => {
    resetEnv();
    process.env.AI_MAX_RETRIES = "1";
    __setAIProviderForTests(new MockAIProvider({ mode: "unavailable" }));
    await assert.rejects(() => aiComplete(MSGS), (e: any) => e instanceof AIUnavailableError);
  });

  await check("timeout => AIUnavailableError (request is bounded)", async () => {
    resetEnv();
    process.env.AI_MAX_RETRIES = "0";
    __setAIProviderForTests(new MockAIProvider({ mode: "timeout" }));
    await assert.rejects(() => aiComplete(MSGS, { timeoutMs: 80 }), (e: any) => e instanceof AIUnavailableError);
  });

  await check("malformed non-empty content is returned (JSON validation is the caller's concern)", async () => {
    resetEnv();
    __setAIProviderForTests(new MockAIProvider({ mode: "malformed" }));
    const out = await aiComplete(MSGS);
    assert.ok(out.length > 0 && !out.startsWith("{"));
  });

  // ── Usage controls ──
  await check("rate limit trips AIBudgetError", async () => {
    resetEnv();
    process.env.AI_RATE_LIMIT_PER_MIN = "2";
    __setAIProviderForTests(new MockAIProvider({ mode: "ok" }));
    await aiComplete(MSGS); await aiComplete(MSGS);
    await assert.rejects(() => aiComplete(MSGS), (e: any) => e instanceof AIBudgetError);
  });

  await check("token budget trips AIBudgetError once exceeded", async () => {
    resetEnv();
    process.env.AI_TOKEN_BUDGET = "1";
    __setAIProviderForTests(new MockAIProvider({ mode: "ok" }));
    await aiComplete(MSGS); // consumes > 1 approx token
    await assert.rejects(() => aiComplete(MSGS), (e: any) => e instanceof AIBudgetError);
  });

  await check("maxTokens is capped by AI_MAX_TOKENS_CAP (cost control)", async () => {
    resetEnv();
    process.env.AI_MAX_TOKENS_CAP = "100";
    let seen = -1;
    __setAIProviderForTests({ name: "cap", available: true, listModels: () => ["m"],
      complete: async (_m, o) => { seen = o.maxTokens ?? -1; return "ok"; } });
    await aiComplete(MSGS, { maxTokens: 9999 });
    assert.strictEqual(seen, 100);
  });

  // ── Real providers are inert without keys (fail closed, no external call) ──
  await check("Anthropic/OpenAI providers unavailable without a key and fail closed", async () => {
    resetEnv();
    const a = new AnthropicAIProvider(); const o = new OpenAIProvider();
    assert.strictEqual(a.available, false);
    assert.strictEqual(o.available, false);
    await assert.rejects(() => a.complete(MSGS, {}), (e: any) => e instanceof AIConfigError);
    await assert.rejects(() => o.complete(MSGS, {}), (e: any) => e instanceof AIConfigError);
  });

  await check("configured model lists are overridable via env (not hardcoded)", () => {
    resetEnv();
    process.env.AI_SMART_MODELS = "foo,bar";
    assert.deepStrictEqual(getAIConfig().smartModels, ["foo", "bar"]);
  });

  // ── Existing AI service functions route through the provider ──
  await check("ai-service functions flow through the abstraction (mock)", async () => {
    resetEnv();
    __setAIProviderForTests(new MockAIProvider({ mode: "ok" }));
    const svc = await import("../ai-service");
    const research = await svc.getFeatureResearch("warrior_coach", "What is a nexus letter?");
    assert.ok(typeof research === "string" && research.includes("MOCK_AI_RESPONSE"));
  });

  await check("getConditionGuidance parses provider JSON through the abstraction", async () => {
    resetEnv();
    __setAIProviderForTests(new MockAIProvider({ response: '{"ratingCriteria":"rc","evidenceNeeded":"en","commonMistakes":"cm","tips":"tp"}' }));
    const svc = await import("../ai-service");
    const g = await svc.getConditionGuidance("tinnitus");
    assert.strictEqual(g.ratingCriteria, "rc");
  });

  await check("getConditionGuidance degrades gracefully on malformed AI JSON (no crash)", async () => {
    resetEnv();
    __setAIProviderForTests(new MockAIProvider({ mode: "malformed" }));
    const svc = await import("../ai-service");
    const g = await svc.getConditionGuidance("tinnitus");
    assert.ok(typeof g.ratingCriteria === "string"); // fallback object, not a throw
  });

  // ── M4 corrections ──
  await check("AI_MAX_RETRIES=0 is respected (exactly one attempt, no retry)", async () => {
    resetEnv();
    process.env.AI_MAX_RETRIES = "0";
    let attempts = 0;
    __setAIProviderForTests({ name: "count", available: true, listModels: () => ["m"],
      complete: async () => { attempts++; throw new AIUnavailableError("boom"); } });
    await assert.rejects(() => aiComplete(MSGS), (e: any) => e instanceof AIUnavailableError);
    assert.strictEqual(attempts, 1, `expected 1 attempt, got ${attempts}`);
  });

  await check("timeout aborts the in-flight request (signal is aborted, timer freed)", async () => {
    resetEnv();
    process.env.AI_MAX_RETRIES = "0";
    let sawAbort = false;
    __setAIProviderForTests({ name: "slow", available: true, listModels: () => ["m"],
      complete: (_m, o) => new Promise((_res, rej) => {
        const sig = (o as any).signal as AbortSignal;
        sig?.addEventListener("abort", () => { sawAbort = true; const e: any = new Error("aborted"); e.name = "AbortError"; rej(e); });
      }) });
    await assert.rejects(() => aiComplete(MSGS, { timeoutMs: 60 }), (e: any) => e instanceof AIUnavailableError);
    assert.ok(sawAbort, "provider should have received an abort signal");
  });

  await check("concurrency cap trips AIBudgetError", async () => {
    resetEnv();
    process.env.AI_MAX_CONCURRENT = "1";
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    __setAIProviderForTests({ name: "gated", available: true, listModels: () => ["m"],
      complete: async () => { await gate; return "ok"; } });
    const first = aiComplete(MSGS);          // occupies the single slot
    await new Promise((r) => setTimeout(r, 10));
    await assert.rejects(() => aiComplete(MSGS), (e: any) => e instanceof AIBudgetError);
    release(); await first;
  });

  await check("token budget counts INPUT tokens (req. 6)", async () => {
    resetEnv();
    process.env.AI_TOKEN_BUDGET = "5";
    __setAIProviderForTests({ name: "io", available: true, listModels: () => ["m"],
      complete: async () => "" + "x" }); // tiny output; input dominates
    const big: AIMessage[] = [{ role: "user", content: "x".repeat(400) }]; // ~100 input tokens
    await aiComplete(big);
    await assert.rejects(() => aiComplete(big), (e: any) => e instanceof AIBudgetError);
  });

  resetEnv();
  console.log(`\n${process.exitCode ? "FAILED" : "ALL PASS"} — ${passed} checks passed`);
}
main();
