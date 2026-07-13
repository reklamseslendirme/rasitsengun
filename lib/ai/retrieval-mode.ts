export type RetrievalFeatureMode = "lexical" | "hybrid_shadow" | "hybrid_active";

export function getRetrievalFeatureMode(input: {
  env?: Partial<NodeJS.ProcessEnv>;
  presentationMode?: boolean;
} = {}): RetrievalFeatureMode {
  if (input.presentationMode) return "lexical";

  const env = input.env ?? process.env;
  if (env.SEMANTIC_RETRIEVAL_ENABLED !== "true") return "lexical";

  const requested = (env.RETRIEVAL_MODE ?? "lexical").trim().toLowerCase();
  if (requested === "hybrid_shadow") return "hybrid_shadow";
  if (requested === "hybrid_active") return "hybrid_active";
  return "lexical";
}
