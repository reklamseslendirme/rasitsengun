import type { ObservabilityEvent } from "@/lib/observability/types";

const recent = new Map<string, number>();

export function shouldEmitEvent(event: ObservabilityEvent, now = Date.now()) {
  if (event.severity === "critical" || event.severity === "error") return true;
  if (event.eventType === "health.live.success") return false;
  const key = event.deduplicationKey ?? event.eventType;
  const previous = recent.get(key);
  if (previous === undefined) {
    recent.set(key, now);
    return true;
  }
  if (now - previous < 60_000) return false;
  recent.set(key, now);
  return true;
}
