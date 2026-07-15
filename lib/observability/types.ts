import type { AppRuntimeEnvironment } from "@/lib/config/runtime-environment";

export type ObservabilityCategory =
  | "application"
  | "security"
  | "authentication"
  | "authorization"
  | "database"
  | "storage"
  | "mail"
  | "ai"
  | "backup"
  | "restore"
  | "audit"
  | "workflow"
  | "health"
  | "release";

export type ObservabilitySeverity = "debug" | "info" | "warning" | "error" | "critical";
export type ObservabilityOutcome = "success" | "failure" | "blocked" | "rejected" | "fallback" | "unknown";

export type ObservabilityEvent = {
  eventId: string;
  eventType: string;
  category: ObservabilityCategory;
  severity: ObservabilitySeverity;
  timestamp: string;
  environment: AppRuntimeEnvironment;
  release: string;
  requestId?: string;
  route?: string;
  method?: string;
  statusCode?: number;
  durationMs?: number;
  actorRole?: string;
  entityType?: string;
  operation?: string;
  outcome?: ObservabilityOutcome;
  errorCode?: string;
  provider?: string;
  deduplicationKey?: string;
  metadata?: Record<string, unknown>;
};

export type ObservabilityEventInput = Omit<Partial<ObservabilityEvent>, "metadata"> & {
  eventType: string;
  category: ObservabilityCategory;
  severity: ObservabilitySeverity;
  metadata?: Record<string, unknown>;
};

export type ObservabilityMetricInput = {
  name: string;
  value: number;
  unit?: "count" | "ms" | "bytes" | "percent";
  category?: ObservabilityCategory;
  severity?: ObservabilitySeverity;
  tags?: Record<string, string | number | boolean>;
};

export type ObservabilityProvider = {
  name: string;
  captureEvent(event: ObservabilityEvent): Promise<void> | void;
  captureException(error: unknown, event: ObservabilityEvent): Promise<void> | void;
  captureMetric(metric: ObservabilityMetricInput, event: ObservabilityEvent): Promise<void> | void;
  flush(): Promise<void> | void;
};

export type AlertSeverity = "medium" | "high" | "critical";

export type AlertRule = {
  id: string;
  eventType: string;
  threshold: number;
  windowMs: number;
  severity: AlertSeverity;
  description: string;
  action: string;
  runbook: string;
};

export type AlertEvaluation = {
  ruleId: string;
  triggered: boolean;
  severity: AlertSeverity;
  count: number;
  threshold: number;
  description: string;
  action: string;
  runbook: string;
};
