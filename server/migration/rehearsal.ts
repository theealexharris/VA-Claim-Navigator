/**
 * Production migration rehearsal utility (M7 Part 4) — SYNTHETIC / DISPOSABLE ONLY.
 *
 * A provider-neutral engine to rehearse moving operational records from a SOURCE (InsForge today) to a
 * DEST (Supabase) with the safety properties the real cutover will need. It operates on abstract
 * Source/Dest stores so it can be exercised entirely with synthetic in-memory fixtures — it performs NO
 * real data transfer here. Capabilities:
 *   - dry-run mode (plan + reconciliation, no writes)
 *   - explicit source & destination validation (identity + reachability)
 *   - duplicate prevention (skip records already present in dest, by id)
 *   - foreign-key relationship verification (referenced parents must exist)
 *   - storage-object verification (sha-256 checksum parity)
 *   - incremental migration (only records newer than a cursor)
 *   - resume-after-failure (a durable checkpoint of completed ids)
 *   - detailed but REDACTED reconciliation reports (counts/checksums only; never PII values)
 *   - safe rollback (removes ONLY ids this run created; never pre-existing/new records)
 */
import crypto from "node:crypto";

export interface MigrationRecord {
  id: string;
  updatedAt: string;            // ISO; drives incremental cursor
  /** FK references: field name -> { collection, id } the record depends on. */
  refs?: Record<string, { collection: string; id: string }>;
  /** Attached storage objects: logical name -> bytes (synthetic). */
  objects?: Record<string, Buffer>;
  /** Opaque payload (never logged in full). */
  data?: Record<string, unknown>;
}

export interface SourceStore {
  identity(): { ok: boolean; label: string };
  list(collection: string, sinceIso?: string): Promise<MigrationRecord[]>;
  objectChecksum(collection: string, id: string, name: string): Promise<string | null>;
}
export interface DestStore {
  identity(): { ok: boolean; label: string };
  has(collection: string, id: string): Promise<boolean>;
  put(collection: string, rec: MigrationRecord): Promise<void>;
  remove(collection: string, id: string): Promise<void>;
  objectChecksum(collection: string, id: string, name: string): Promise<string | null>;
}

export interface Checkpoint {
  completed: Record<string, string[]>; // collection -> completed ids
  cursor: Record<string, string>;      // collection -> last updatedAt processed
}
export function emptyCheckpoint(): Checkpoint { return { completed: {}, cursor: {} }; }

export interface CollectionReport {
  collection: string;
  sourceCount: number;
  migrated: number;
  skippedDuplicate: number;
  fkViolations: number;
  objectMismatches: number;
  resumedSkips: number;
}
export interface ReconciliationReport {
  mode: "dry-run" | "apply";
  source: string;
  dest: string;
  collections: CollectionReport[];
  ok: boolean;
  startedAt: string;
  finishedAt: string;
}

export function sha256(buf: Buffer): string { return crypto.createHash("sha256").update(buf).digest("hex"); }

export interface MigrateOptions {
  collections: string[];
  dryRun?: boolean;
  incremental?: boolean;         // use checkpoint.cursor as `since`
  checkpoint?: Checkpoint;       // for resume-after-failure
  /** Parent collections that FK refs may point to, so we can verify existence. */
}

export class MigrationEngine {
  constructor(private source: SourceStore, private dest: DestStore) {}

  async migrate(opts: MigrateOptions): Promise<ReconciliationReport> {
    const startedAt = new Date().toISOString();
    const mode = opts.dryRun ? "dry-run" : "apply";
    const cp = opts.checkpoint ?? emptyCheckpoint();

    // 1. Validate both endpoints before touching anything.
    const s = this.source.identity(), d = this.dest.identity();
    if (!s.ok) throw new Error(`source validation failed: ${s.label}`);
    if (!d.ok) throw new Error(`dest validation failed: ${d.label}`);

    const collections: CollectionReport[] = [];
    let ok = true;

    for (const collection of opts.collections) {
      const since = opts.incremental ? cp.cursor[collection] : undefined;
      const recs = await this.source.list(collection, since);
      const rep: CollectionReport = { collection, sourceCount: recs.length, migrated: 0, skippedDuplicate: 0, fkViolations: 0, objectMismatches: 0, resumedSkips: 0 };
      const done = new Set(cp.completed[collection] ?? []);

      for (const rec of recs) {
        // resume-after-failure: skip ids already completed in a prior run.
        if (done.has(rec.id)) { rep.resumedSkips++; continue; }

        // duplicate prevention.
        if (await this.dest.has(collection, rec.id)) { rep.skippedDuplicate++; this.advance(cp, collection, rec); continue; }

        // FK verification — every referenced parent must already exist in dest.
        let fkOk = true;
        for (const ref of Object.values(rec.refs ?? {})) {
          if (!(await this.dest.has(ref.collection, ref.id))) { fkOk = false; break; }
        }
        if (!fkOk) { rep.fkViolations++; ok = false; continue; }

        if (!opts.dryRun) {
          await this.dest.put(collection, rec);
          // storage-object verification (checksum parity source vs dest).
          for (const name of Object.keys(rec.objects ?? {})) {
            const srcSum = await this.source.objectChecksum(collection, rec.id, name);
            const dstSum = await this.dest.objectChecksum(collection, rec.id, name);
            if (!srcSum || srcSum !== dstSum) { rep.objectMismatches++; ok = false; }
          }
          (cp.completed[collection] ??= []).push(rec.id);
        } else {
          // dry-run: still verify object checksums are readable at source.
          for (const name of Object.keys(rec.objects ?? {})) {
            const srcSum = await this.source.objectChecksum(collection, rec.id, name);
            if (!srcSum) { rep.objectMismatches++; ok = false; }
          }
        }
        rep.migrated++;
        this.advance(cp, collection, rec);
      }
      collections.push(rep);
    }

    return { mode, source: s.label, dest: d.label, collections, ok, startedAt, finishedAt: new Date().toISOString() };
  }

  private advance(cp: Checkpoint, collection: string, rec: MigrationRecord) {
    const cur = cp.cursor[collection];
    if (!cur || rec.updatedAt > cur) cp.cursor[collection] = rec.updatedAt;
  }

  /** Rollback: remove ONLY ids recorded as created by this run's checkpoint. Never removes others. */
  async rollback(checkpoint: Checkpoint): Promise<Record<string, number>> {
    const removed: Record<string, number> = {};
    for (const [collection, ids] of Object.entries(checkpoint.completed)) {
      removed[collection] = 0;
      for (const id of ids) { await this.dest.remove(collection, id); removed[collection]++; }
    }
    return removed;
  }
}

/** Render a REDACTED reconciliation report (counts + checksums only; no record contents / PII). */
export function renderReport(r: ReconciliationReport): string {
  const lines = [
    `Migration reconciliation [${r.mode}]`,
    `  source: ${r.source}`,
    `  dest:   ${r.dest}`,
    `  window: ${r.startedAt} → ${r.finishedAt}`,
    `  status: ${r.ok ? "OK" : "ISSUES FOUND"}`,
    `  collections:`,
  ];
  for (const c of r.collections) {
    lines.push(
      `    - ${c.collection}: source=${c.sourceCount} migrated=${c.migrated} dup-skipped=${c.skippedDuplicate} ` +
      `resumed-skipped=${c.resumedSkips} fk-violations=${c.fkViolations} object-mismatches=${c.objectMismatches}`,
    );
  }
  return lines.join("\n");
}
