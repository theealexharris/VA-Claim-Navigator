/**
 * Supabase Storage adapter for the `uploads` bucket (private).
 *
 * Preserves the temporary-document business model:
 * - Documents are deleted on session completion and on session expiration.
 * - The existing 2-hour cleanup remains the FALLBACK for orphans (crashes, disconnects,
 *   processing failures). See sweepExpiredUploads().
 * - Objects are namespaced by user id so deletion is scoped and isolation holds.
 *
 * IMPORTANT (privacy): do NOT assert "immediately deleted" / "never retained" anywhere
 * user-facing unless verified by the deletion tests. Deletion is best-effort + fallback.
 */
import { adminClient } from "./client";

const BUCKET = process.env.SUPABASE_UPLOADS_BUCKET || "uploads";
const TEMP_MAX_AGE_MS = 2 * 60 * 60 * 1000; // 2h fallback, matches existing cleanup window

function userPrefix(userId: string): string {
  return `u/${userId}/`;
}

export async function uploadUserFile(userId: string, filename: string, data: Buffer | Blob, contentType?: string) {
  const path = `${userPrefix(userId)}${Date.now()}_${filename}`;
  const { data: up, error } = await adminClient().storage.from(BUCKET).upload(path, data, {
    contentType, upsert: false,
  });
  if (error) throw new Error(`[storage] upload failed: ${error.message}`);
  return { key: up.path };
}

/** Download a single object by key. Caller MUST enforce ownership (key prefix) first. */
export async function downloadUserFile(key: string): Promise<{ buffer: Buffer; contentType?: string }> {
  const { data, error } = await adminClient().storage.from(BUCKET).download(key);
  if (error || !data) throw new Error(`[storage] download failed: ${error?.message || "not found"}`);
  const ab = await data.arrayBuffer();
  return { buffer: Buffer.from(ab), contentType: (data as any).type || undefined };
}

/** The per-user object prefix, exported so routes can enforce ownership on serve. */
export function userObjectPrefix(userId: string): string {
  return userPrefix(userId);
}

/** Delete a single object (session-complete path). */
export async function deleteUserFile(key: string): Promise<void> {
  const { error } = await adminClient().storage.from(BUCKET).remove([key]);
  if (error) throw new Error(`[storage] delete failed: ${error.message}`);
}

/** Delete ALL of a user's objects (session end / expiration / account deletion). */
export async function deleteUserFiles(userId: string): Promise<number> {
  const client = adminClient();
  const { data, error } = await client.storage.from(BUCKET).list(userPrefix(userId), { limit: 1000 });
  if (error) throw new Error(`[storage] list failed: ${error.message}`);
  if (!data || data.length === 0) return 0;
  const paths = data.map((o) => `${userPrefix(userId)}${o.name}`);
  const { error: delErr } = await client.storage.from(BUCKET).remove(paths);
  if (delErr) throw new Error(`[storage] bulk delete failed: ${delErr.message}`);
  return paths.length;
}

/**
 * Fallback sweep for orphaned/expired objects older than the 2-hour window.
 * Intended to run on the same schedule as the server's temp-upload cleanup.
 * Returns the number of objects removed.
 */
export async function sweepExpiredUploads(prefixes: string[]): Promise<number> {
  const client = adminClient();
  const now = Date.now();
  let removed = 0;
  for (const prefix of prefixes) {
    const { data, error } = await client.storage.from(BUCKET).list(prefix, { limit: 1000 });
    if (error || !data) continue;
    const stale = data
      .filter((o) => {
        const ts = o.created_at ? Date.parse(o.created_at) : 0;
        return ts > 0 && now - ts > TEMP_MAX_AGE_MS;
      })
      .map((o) => `${prefix}${o.name}`);
    if (stale.length) {
      const { error: delErr } = await client.storage.from(BUCKET).remove(stale);
      if (!delErr) removed += stale.length;
    }
  }
  return removed;
}

export const UPLOADS_BUCKET = BUCKET;
