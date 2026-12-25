/**
 * Backend storage (data layer) provider selector.
 *
 * Returns the active storage implementation by BACKEND_PROVIDER:
 *   - "supabase" -> SupabaseStorageService (supabase-js / PostgREST; user JWT => RLS isolation)
 *   - otherwise  -> InsforgeStorageService (default; production path preserved)
 *
 * FAIL-SECURE: when Supabase is selected, getSupabaseConfig() throws on missing env the
 * first time a query runs — the app errors rather than falling back to Insforge.
 *
 * Return type is the concrete service shape (its methods are intentionally permissive,
 * matching the long-standing route expectations) so wiring the selector changes behavior
 * without altering any route's types. Both services implement IStorage.
 */
import type { IStorage } from "./storage-interface";
import { isSupabaseBackend } from "./supabase/env";
import { InsforgeStorageService } from "./insforge-storage-service";
import { SupabaseStorageService } from "./supabase/storage-service";

// Compile-time assurance that both services satisfy IStorage.
const _assertInsforge: IStorage = undefined as unknown as InsforgeStorageService;
const _assertSupabase: IStorage = undefined as unknown as SupabaseStorageService;

let _insforge: InsforgeStorageService | null = null;
let _supabase: SupabaseStorageService | null = null;
let _override: IStorage | null = null;

/** Test-only: inject a fake storage (offline integration tests). Pass null to clear. */
export function __setStorageForTests(s: IStorage | null): void {
  _override = s;
}

export function getStorage(): InsforgeStorageService {
  if (_override) return _override as unknown as InsforgeStorageService;
  if (isSupabaseBackend()) {
    return (_supabase ??= new SupabaseStorageService()) as unknown as InsforgeStorageService;
  }
  return (_insforge ??= new InsforgeStorageService());
}
