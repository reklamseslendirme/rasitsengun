import assert from "node:assert/strict";
import { cosineSimilarity, normalizeVector, safeCosineSimilarity, validateVector } from "../lib/ai/vector-utils";

function main() {
  assert.deepEqual(validateVector("not-vector"), { ok: false, error: "not_array" });
  assert.deepEqual(validateVector([]), { ok: false, error: "empty_vector" });
  assert.deepEqual(validateVector([1, 2], 3), { ok: false, error: "dimension_mismatch" });
  assert.deepEqual(validateVector([1, Number.NaN]), { ok: false, error: "non_finite_value" });
  assert.deepEqual(validateVector([0, 0]), { ok: false, error: "zero_norm" });

  const normalized = normalizeVector([3, 4], 2);
  assert.ok(normalized);
  assert.equal(Math.round((normalized[0] ** 2 + normalized[1] ** 2) * 1000) / 1000, 1);

  assert.equal(cosineSimilarity([1, 0], [1, 0]), 1);
  assert.equal(cosineSimilarity([1, 0], [0, 1]), 0);
  assert.equal(safeCosineSimilarity([1, 0], [0, 1], 2), 0);
  assert.equal(safeCosineSimilarity([1, 0], [1, 0, 0]), null);
  assert.equal(safeCosineSimilarity([1, 0], [Number.POSITIVE_INFINITY, 0]), null);
  assert.equal(safeCosineSimilarity([0, 0], [1, 0]), null);

  console.log("Vector helper tests passed.");
}

main();
