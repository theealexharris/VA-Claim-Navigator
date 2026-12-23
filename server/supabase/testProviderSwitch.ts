/**
 * Offline provider-switch tests (item 10).
 *
 * Proves that selecting BACKEND_PROVIDER=supabase actually changes which backend
 * implementation handles application requests — WITHOUT any network or database.
 *
 * Run: npm run test:providers
 */
import assert from "node:assert";

let passed = 0;
function check(name: string, fn: () => void) {
  try { fn(); passed++; console.log(`  ✓ ${name}`); }
  catch (e: any) { console.error(`  ✗ ${name}\n    ${e?.message || e}`); process.exitCode = 1; }
}

async function main() {
  console.log("Provider-switch offline tests\n");

  // Fresh imports; selectors read process.env live.
  const env = await import("./env");
  const storageProvider = await import("../storage-provider");

  // 1) Default (unset) -> insforge
  delete process.env.BACKEND_PROVIDER;
  check("default provider is insforge", () => {
    assert.strictEqual(env.backendProvider(), "insforge");
    assert.strictEqual(env.isSupabaseBackend(), false);
  });
  check("default data layer is InsforgeStorageService", () => {
    assert.strictEqual(storageProvider.getStorage().constructor.name, "InsforgeStorageService");
  });

  // 2) BACKEND_PROVIDER=insforge explicit -> insforge
  process.env.BACKEND_PROVIDER = "insforge";
  check("explicit insforge stays insforge", () => {
    assert.strictEqual(env.isSupabaseBackend(), false);
    assert.strictEqual(storageProvider.getStorage().constructor.name, "InsforgeStorageService");
  });

  // 3) BACKEND_PROVIDER=supabase -> supabase data layer
  process.env.BACKEND_PROVIDER = "supabase";
  check("supabase selected flips provider flag", () => {
    assert.strictEqual(env.backendProvider(), "supabase");
    assert.strictEqual(env.isSupabaseBackend(), true);
  });
  check("supabase selects SupabaseStorageService", () => {
    assert.strictEqual(storageProvider.getStorage().constructor.name, "SupabaseStorageService");
  });
  check("the two providers resolve to DIFFERENT classes", () => {
    process.env.BACKEND_PROVIDER = "insforge";
    const a = storageProvider.getStorage().constructor.name;
    process.env.BACKEND_PROVIDER = "supabase";
    const b = storageProvider.getStorage().constructor.name;
    assert.notStrictEqual(a, b);
  });
  check("storage is a stable singleton per provider", () => {
    process.env.BACKEND_PROVIDER = "supabase";
    assert.strictEqual(storageProvider.getStorage(), storageProvider.getStorage());
  });

  // 4) Auth provider selector flips middleware/op binding with the flag
  const authProvider = await import("../auth-provider");
  check("requireAuth()/optionalAuth() return middleware in both modes", () => {
    process.env.BACKEND_PROVIDER = "insforge";
    assert.strictEqual(typeof authProvider.requireAuth(), "function");
    process.env.BACKEND_PROVIDER = "supabase";
    assert.strictEqual(typeof authProvider.requireAuth(), "function");
    assert.strictEqual(typeof authProvider.optionalAuth(), "function");
  });

  // 5) FAIL-SECURE: supabase selected but misconfigured -> throws (never silently falls back)
  check("supabase config throws when required env is missing (fail-closed)", () => {
    for (const k of ["SUPABASE_URL", "SUPABASE_SECRET_KEY", "SUPABASE_JWKS_URL", "DATABASE_URL"]) delete process.env[k];
    assert.throws(() => env.getSupabaseConfig(), /Missing required env var/);
  });
  check("supabase config succeeds when all required env present", () => {
    process.env.SUPABASE_URL = "https://example.supabase.co";
    process.env.SUPABASE_SECRET_KEY = "sb_secret_dummy";
    process.env.SUPABASE_JWKS_URL = "https://example.supabase.co/auth/v1/.well-known/jwks.json";
    process.env.DATABASE_URL = "postgresql://user:pass@aws-0-region.pooler.supabase.com:6543/postgres";
    const cfg = env.getSupabaseConfig();
    assert.strictEqual(cfg.url, "https://example.supabase.co");
  });
  check("publishable key is REQUIRED for session-creating auth (authClient)", () => {
    assert.strictEqual(env.SERVER_AUTH_NEEDS_PUBLISHABLE_KEY, true);
    delete process.env.SUPABASE_PUBLISHABLE_KEY;
    assert.throws(() => env.getPublishableKey(), /Missing required env var SUPABASE_PUBLISHABLE_KEY/);
    process.env.SUPABASE_PUBLISHABLE_KEY = "sb_publishable_dummy";
    assert.strictEqual(env.getPublishableKey(), "sb_publishable_dummy");
  });

  console.log(`\n${process.exitCode ? "FAILED" : "ALL PASS"} — ${passed} checks passed`);
}

main();
