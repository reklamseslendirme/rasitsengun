import { classifyRuntimeEnvironment } from "@/lib/config/runtime-environment";
import { requestIdHeaderName, resolveRequestId } from "@/lib/security/request-id";
import { createObservabilityProvider } from "@/lib/observability/providers";
import { releaseInfo } from "@/lib/observability/release";
import { redactObservabilityValue } from "@/lib/observability/redaction";
import type { ObservabilityEvent, ObservabilityEventInput, ObservabilityMetricInput, ObservabilityProvider } from "@/lib/observability/types";

let provider: ObservabilityProvider | null = null;

export function setObservabilityProviderForTesting(nextProvider: ObservabilityProvider | null) {
  provider = nextProvider;
}

export function buildObservabilityEvent(input: ObservabilityEventInput, env: Record<string, string | undefined> = process.env): ObservabilityEvent {
  const release = releaseInfo(env);
  const requestId = input.requestId ?? resolveRequestId(undefined);
  return {
    eventId: crypto.randomUUID(),
    eventType: input.eventType,
    category: input.category,
    severity: input.severity,
    timestamp: new Date().toISOString(),
    environment: classifyRuntimeEnvironment(env),
    release: release.release,
    requestId,
    route: input.route,
    method: input.method,
    statusCode: input.statusCode,
    durationMs: input.durationMs,
    actorRole: input.actorRole,
    entityType: input.entityType,
    operation: input.operation,
    outcome: input.outcome,
    errorCode: input.errorCode,
    provider: input.provider,
    deduplicationKey: input.deduplicationKey ?? deduplicationKey(input.eventType, input.route, input.errorCode),
    metadata: redactObservabilityValue(input.metadata ?? {}) as Record<string, unknown>
  };
}

export async function captureEvent(input: ObservabilityEventInput) {
  const event = buildObservabilityEvent(input);
  await bestEffort((activeProvider) => activeProvider.captureEvent(event));
  return event;
}

export async function captureException(error: unknown, input: Omit<ObservabilityEventInput, "eventType" | "severity"> & Partial<Pick<ObservabilityEventInput, "eventType" | "severity">>) {
  const event = buildObservabilityEvent({
    eventType: input.eventType ?? "application.exception",
    category: input.category,
    severity: input.severity ?? "error",
    route: input.route,
    method: input.method,
    statusCode: input.statusCode,
    requestId: input.requestId,
    operation: input.operation,
    outcome: "failure",
    errorCode: input.errorCode ?? errorCode(error),
    metadata: { error: redactObservabilityValue(error), ...(input.metadata ?? {}) }
  });
  await bestEffort((activeProvider) => activeProvider.captureException(error, event));
  return event;
}

export async function captureMetric(metric: ObservabilityMetricInput) {
  const event = buildObservabilityEvent({
    eventType: `metric.${metric.name}`,
    category: metric.category ?? "application",
    severity: metric.severity ?? "info",
    metadata: { metric: metric.name, value: metric.value, unit: metric.unit, tags: metric.tags }
  });
  await bestEffort((activeProvider) => activeProvider.captureMetric(metric, event));
  return event;
}

export async function flushObservability() {
  await bestEffort((activeProvider) => activeProvider.flush());
}

export function requestContext(headers: Headers) {
  return { requestId: resolveRequestId(headers.get(requestIdHeaderName) ?? headers.get("x-correlation-id")) };
}

async function bestEffort(run: (activeProvider: ObservabilityProvider) => Promise<void> | void) {
  try {
    await run(provider ?? createObservabilityProvider());
  } catch {
    // Observability must never break user-facing or admin workflows.
  }
}

function errorCode(error: unknown) {
  if (error && typeof error === "object" && "code" in error && typeof (error as { code?: unknown }).code === "string") {
    return (error as { code: string }).code;
  }
  return error instanceof Error ? error.name : "unknown_error";
}

function deduplicationKey(eventType: string, route?: string, error?: string) {
  return [eventType, route ?? "global", error ?? "none"].join(":");
}
