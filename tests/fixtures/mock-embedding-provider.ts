import { createHash } from "node:crypto";
import type { EmbeddingProviderErrorCategory, EmbeddingResult } from "@/lib/ai/embedding-provider";

export type MockVectorFault = "dimension" | "nan" | "infinity";

export type DeterministicMockEmbeddingOptions = {
  name?: string;
  model?: string;
  dimension?: number;
  transientBatchFailures?: number;
  persistentBatchFailure?: EmbeddingProviderErrorCategory | null;
  outputCountMismatchOnCall?: number | null;
  vectorFaults?: Array<{ includes: string; fault: MockVectorFault }>;
  onBatch?: (input: { callNumber: number; texts: string[] }) => void;
};

/**
 * Test-only orchestration provider. Its near-constant vectors are deterministic,
 * but they are intentionally not evidence of real semantic quality.
 */
export class DeterministicMockEmbeddingProvider {
  readonly name: string;
  readonly model: string;
  readonly dimension: number;
  readonly usageMode = "test" as const;
  callCount = 0;
  embeddedTextCount = 0;
  private readonly options: DeterministicMockEmbeddingOptions;

  constructor(options: DeterministicMockEmbeddingOptions = {}) {
    this.name = options.name ?? "mock-test";
    this.model = options.model ?? "deterministic-mock-v1";
    this.dimension = options.dimension ?? 8;
    this.options = options;
  }

  readiness() {
    return { ready: true as const };
  }

  async embedBatch(texts: string[]): Promise<EmbeddingResult[]> {
    this.callCount += 1;
    this.embeddedTextCount += texts.length;
    this.options.onBatch?.({ callNumber: this.callCount, texts: [...texts] });

    if (this.options.persistentBatchFailure) {
      throw mockProviderError(this.options.persistentBatchFailure);
    }
    if (this.callCount <= (this.options.transientBatchFailures ?? 0)) {
      throw mockProviderError("provider_timeout");
    }

    const results = texts.map((text) => ({
      embedding: this.vectorFor(text),
      model: this.model,
      dimension: this.dimension
    }));
    if (this.options.outputCountMismatchOnCall === this.callCount) results.pop();
    return results;
  }

  vectorFor(text: string) {
    const digest = createHash("sha256").update(text.normalize("NFKC").trim(), "utf8").digest();
    const vector = Array.from({ length: this.dimension }, (_, index) => {
      if (index === 0) return 1;
      return ((digest[index % digest.length] / 255) - 0.5) / 10_000;
    });
    const fault = this.options.vectorFaults?.find((item) => text.includes(item.includes))?.fault;
    if (fault === "dimension") return vector.slice(0, -1);
    if (fault === "nan") vector[Math.min(1, vector.length - 1)] = Number.NaN;
    if (fault === "infinity") vector[Math.min(1, vector.length - 1)] = Number.POSITIVE_INFINITY;
    return vector;
  }
}

function mockProviderError(category: EmbeddingProviderErrorCategory) {
  const error = new Error(category === "provider_timeout" ? "Synthetic provider timeout." : `Synthetic ${category}.`) as Error & {
    status?: number;
    code?: string;
  };
  if (category === "rate_limit") error.status = 429;
  if (category === "provider_unavailable") error.status = 503;
  if (category === "network_error") error.code = "ECONNRESET";
  return error;
}
