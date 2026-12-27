# Milestone 8 — Live CRUD Regression Correction (service-history nested JSON)

**Branch:** `claude/vcn-modernization-1797979802` · **Scope:** test/code/docs only (no schema, migration, deploy, or production change).

## Symptom
Owner-run live CRUD suite: **82 passed, 1 failed / 83**. Sole failure:
`[service-history] service-history: nested JSON (deployments) round-trips`.

## Root cause — order-sensitive comparison defect (NOT data loss)
`server/supabase/testCrudLive.ts` compared the round-tripped nested value with an **order-sensitive**
`JSON.stringify(actual) === JSON.stringify(expected)`. The `deployments` column is PostgreSQL **`jsonb`**
(`shared/schema.ts:48`), and jsonb returns object keys in a canonical (reordered) order. So the stored
array of **objects** came back with keys reordered — `{endDate,location,startDate}` vs the sent
`{location,startDate,endDate}` — and the string compare reported a false negative.

The `claims.symptoms` nested check passed because it is an array of **strings** (no object keys to
reorder), which is why only `deployments` failed.

**Contract validated (not assumed):** POST stores `req.body.deployments` as-is (`server/routes.ts:874`),
GET returns `row.deployments` whole (`server/routes.ts:833`), typed `Array<{location,startDate,endDate}>`.
Values, types, nesting, and array order are preserved; only object-key order is canonicalized. The data
round-trips correctly — the defect was the assertion.

## Correction (assertion strengthened, not weakened)
- New side-effect-free module `server/supabase/crudCompare.ts`:
  - `nestedValueEquals()` → `util.isDeepStrictEqual`: ignores object-key order, but still enforces value +
    type equality, object nesting, **array order and length**, and detection of missing/extra properties
    and key-casing differences.
  - `isCleanupConfirmed(del, sel)`: scoped cleanup is confirmed **only** when the delete succeeded, the
    verifying read succeeded, **and** no row remains — a delete or read **error** is never misclassified
    as a successful removal just because the follow-up read returned no row.
- `testCrudLive.ts` now uses both helpers (nested check + cleanup verification). The cleanup previously
  asserted `!data`, which treated a read error (null data) as success — now fixed.

## Regression proof — `npm run test:crud-compare` (offline, 12 checks, ALL PASS)
Object-key reorder **passes** (and the old stringify compare is shown to mis-fail it); missing property,
extra property, changed value, changed type, wrong array order, array-length mismatch, and wrong nested
key casing all **fail**; cleanup: confirmed only on clean delete+read with no row; delete error, read
error, and row-still-present all **fail**.

## Validation
- `tsc --noEmit`: **0 errors**.
- Full offline gate (incl. new `test:crud-compare`): **ALL PASS**.
- Live suite: **NOT re-run** here — owner reruns against staging to confirm 83/83.

## Render redeployment required?
**No.** All changes are in the offline test harness and a test-only helper module; no server runtime code
(`routes.ts`, `storage-service.ts`, schema) changed. The owner reruns `npm run test:crud` locally against
the existing staging deployment; the deployed app at `044a0a1` is unaffected.

## Preservation
No UI features restored; backend data compatibility retained; InsForge + Supabase dual-backend intact.
Not marked complete until the owner reruns the live suite successfully.
