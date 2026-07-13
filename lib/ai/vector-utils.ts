export type VectorValidationError =
  | "not_array"
  | "empty_vector"
  | "dimension_mismatch"
  | "non_finite_value"
  | "zero_norm";

export type VectorValidationResult =
  | { ok: true; vector: number[]; dimension: number; norm: number }
  | { ok: false; error: VectorValidationError };

export function validateVector(input: unknown, expectedDimension?: number): VectorValidationResult {
  if (!Array.isArray(input)) return { ok: false, error: "not_array" };
  if (!input.length) return { ok: false, error: "empty_vector" };
  if (expectedDimension !== undefined && input.length !== expectedDimension) {
    return { ok: false, error: "dimension_mismatch" };
  }

  const vector = input.map((value) => Number(value));
  if (vector.some((value) => !Number.isFinite(value))) {
    return { ok: false, error: "non_finite_value" };
  }

  const norm = vectorNorm(vector);
  if (norm === 0) return { ok: false, error: "zero_norm" };

  return {
    ok: true,
    vector,
    dimension: vector.length,
    norm
  };
}

export function normalizeVector(input: unknown, expectedDimension?: number): number[] | null {
  const validation = validateVector(input, expectedDimension);
  if (!validation.ok) return null;
  return validation.vector.map((value) => value / validation.norm);
}

export function safeCosineSimilarity(left: unknown, right: unknown, expectedDimension?: number): number | null {
  const leftValidation = validateVector(left, expectedDimension);
  if (!leftValidation.ok) return null;

  const rightValidation = validateVector(right, expectedDimension ?? leftValidation.dimension);
  if (!rightValidation.ok) return null;
  if (leftValidation.dimension !== rightValidation.dimension) return null;

  const similarity = dotProduct(leftValidation.vector, rightValidation.vector) / (leftValidation.norm * rightValidation.norm);
  if (!Number.isFinite(similarity)) return null;
  return clamp(similarity, -1, 1);
}

export function cosineSimilarity(left: number[], right: number[]): number {
  const similarity = safeCosineSimilarity(left, right, left.length);
  if (similarity === null) {
    throw new Error("Invalid vectors for cosine similarity.");
  }
  return similarity;
}

export function vectorNorm(vector: number[]) {
  return Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0));
}

export function dotProduct(left: number[], right: number[]) {
  if (left.length !== right.length) {
    throw new Error("Vector dimensions must match.");
  }
  return left.reduce((sum, value, index) => sum + value * right[index], 0);
}

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max);
}
