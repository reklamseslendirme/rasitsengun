import type { ObservabilityEvent, ObservabilityMetricInput, ObservabilityProvider } from "@/lib/observability/types";

export class NoopObservabilityProvider implements ObservabilityProvider {
  name = "noop";
  captureEvent(event: ObservabilityEvent) {
    void event;
  }
  captureException(error: unknown, event: ObservabilityEvent) {
    void error;
    void event;
  }
  captureMetric(metric: ObservabilityMetricInput, event: ObservabilityEvent) {
    void metric;
    void event;
  }
  flush() {}
}

export class ConsoleObservabilityProvider implements ObservabilityProvider {
  name = "console";

  captureEvent(event: ObservabilityEvent) {
    console.info(JSON.stringify({ kind: "event", event }));
  }

  captureException(_error: unknown, event: ObservabilityEvent) {
    console.error(JSON.stringify({ kind: "exception", event }));
  }

  captureMetric(metric: ObservabilityMetricInput, event: ObservabilityEvent) {
    console.info(JSON.stringify({ kind: "metric", metric, event }));
  }

  flush() {}
}

export class MemoryObservabilityProvider implements ObservabilityProvider {
  name = "memory";
  readonly events: ObservabilityEvent[] = [];
  readonly exceptions: ObservabilityEvent[] = [];
  readonly metrics: Array<{ metric: ObservabilityMetricInput; event: ObservabilityEvent }> = [];

  captureEvent(event: ObservabilityEvent) {
    this.events.push(event);
  }

  captureException(_error: unknown, event: ObservabilityEvent) {
    this.exceptions.push(event);
  }

  captureMetric(metric: ObservabilityMetricInput, event: ObservabilityEvent) {
    this.metrics.push({ metric, event });
  }

  flush() {}
}

export function createObservabilityProvider(env: Record<string, string | undefined> = process.env): ObservabilityProvider {
  const requested = (env.OBSERVABILITY_PROVIDER ?? "noop").trim().toLowerCase();
  if (requested === "console" && env.NODE_ENV !== "production") return new ConsoleObservabilityProvider();
  return new NoopObservabilityProvider();
}

export function observabilityStatus(env: Record<string, string | undefined> = process.env) {
  const requested = (env.OBSERVABILITY_PROVIDER ?? "noop").trim().toLowerCase();
  const configured = requested !== "noop" && (requested === "console" || Boolean(env.OBSERVABILITY_DSN?.trim()));
  return {
    requestedProvider: requested,
    effectiveProvider: requested === "console" && env.NODE_ENV !== "production" ? "console" : "noop",
    configured,
    externalDelivery: false
  };
}
