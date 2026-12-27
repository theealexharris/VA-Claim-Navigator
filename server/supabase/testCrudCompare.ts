/**
 * Offline regression tests for the live-CRUD comparison + cleanup-verification helpers (M8).
 * Proves the service-history nested-JSON round-trip defect is fixed WITHOUT weakening the assertion:
 * object-key reorder passes, but missing / changed / array-reorder / key-casing differences still fail.
 * Also proves scoped cleanup never classifies a delete/read ERROR as a successful removal.
 *
 * Run: npm run test:crud-compare
 */
import assert from "node:assert";
import { nestedValueEquals, isCleanupConfirmed } from "./crudCompare";

let checks = 0;
const pass = (m: string) => { checks++; console.log(`  ✓ ${m}`); };

// The exact value the service-history spec round-trips.
const expected = [{ location: "Iraq", startDate: "2011-01-01", endDate: "2012-01-01" }];

// 1) Different object-KEY ORDER passes (jsonb canonicalizes key order).
const keyReordered = [{ endDate: "2012-01-01", location: "Iraq", startDate: "2011-01-01" }];
assert.equal(nestedValueEquals(keyReordered, expected), true, "key-reordered object must be equal");
// Regression witness: the OLD order-sensitive compare would have FAILED this exact case.
assert.notEqual(JSON.stringify(keyReordered), JSON.stringify(expected), "old JSON.stringify compare would mis-fail");
pass("different object-key order PASSES (and the old stringify compare would have mis-failed)");

// 2) Missing property FAILS.
assert.equal(nestedValueEquals([{ location: "Iraq", startDate: "2011-01-01" }], expected), false);
pass("missing property FAILS");

// 3) Extra/unexpected property FAILS.
assert.equal(nestedValueEquals([{ ...expected[0], note: "x" }], expected), false);
pass("unexpected extra property FAILS");

// 4) Changed data value FAILS.
assert.equal(nestedValueEquals([{ ...expected[0], location: "Kuwait" }], expected), false);
pass("changed data value FAILS");

// 5) Type change FAILS (string vs number).
assert.equal(nestedValueEquals([{ ...expected[0], startDate: 20110101 }], expected), false);
pass("changed value TYPE FAILS");

// 6) Incorrect ARRAY order FAILS (array order is significant).
const two = [{ a: 1 }, { a: 2 }];
assert.equal(nestedValueEquals([{ a: 2 }, { a: 1 }], two), false);
assert.equal(nestedValueEquals(two, two.slice()), true, "same array order equal");
pass("incorrect array order FAILS; correct order passes");

// 7) Array length mismatch FAILS.
assert.equal(nestedValueEquals([expected[0], expected[0]], expected), false);
pass("array length mismatch FAILS");

// 8) Incorrect nested key CASING FAILS (Location != location).
assert.equal(nestedValueEquals([{ Location: "Iraq", startDate: "2011-01-01", endDate: "2012-01-01" }], expected), false);
pass("incorrect nested key casing FAILS");

// ── Cleanup verification semantics ──
// 9) Confirmed only when delete ok + read ok + no row.
assert.equal(isCleanupConfirmed({}, { data: null }), true, "clean delete + empty read => removed");
pass("cleanup confirmed when delete/read succeed and no row remains");

// 10) A DELETE error must NOT be classified as removed.
assert.equal(isCleanupConfirmed({ error: { message: "permission denied" } }, { data: null }), false);
pass("delete error is NOT misclassified as removed");

// 11) A verifying-READ error must NOT be classified as removed (even though data is absent).
assert.equal(isCleanupConfirmed({}, { error: { message: "read failed" }, data: null }), false);
pass("read error is NOT misclassified as removed (absent data ≠ success)");

// 12) A row still present after delete FAILS.
assert.equal(isCleanupConfirmed({}, { data: { id: "x" } }), false);
pass("row still present after delete FAILS");

console.log(`\nCrudCompare: ALL PASS — ${checks} checks passed`);
