import type { RateLimitPolicy, RateLimitPolicyId } from "@/lib/rate-limit/types";

export const rateLimitPolicies: RateLimitPolicy[] = [
  policy("login", 8, 10 * 60, "pre_auth", "fail_closed", "warning", false, "client_ip + normalized login identifier", "Login denemelerini brute-force riskine karşı sınırlar."),
  policy("contact_form", 5, 10 * 60, "public_form", "fail_open_with_event", "warning", true, "client_ip + form identity hash", "İletişim formu spam riskini sınırlar."),
  policy("appointment", 5, 10 * 60, "public_form", "fail_open_with_event", "warning", true, "client_ip + phone/email identity hash", "Randevu formu tekrarlarını duplicate kontrolüne ek olarak sınırlar."),
  policy("lead", 5, 10 * 60, "public_form", "fail_open_with_event", "warning", true, "client_ip + phone/email identity hash", "Ön görüşme formu spam riskini sınırlar."),
  policy("document_upload", 6, 10 * 60, "public_form", "fail_closed", "error", false, "client_ip + upload operation", "Belge yükleme abuse ve maliyet riskini sınırlar."),
  policy("ai_assistant", 12, 60, "public_form", "fail_closed", "warning", false, "client_ip + assistant category", "AI asistan istek sayısını ve maliyet riskini sınırlar."),
  policy("document_download_denied", 20, 5 * 60, "authenticated", "fail_open_with_event", "warning", true, "client_ip + actor role + operation", "Tekrarlayan yetkisiz belge indirme denemelerini izler."),
  policy("lead_export", 3, 5 * 60, "admin", "fail_closed", "error", false, "actor + export operation", "Kısa sürede tekrarlayan CRM export denemelerini sınırlar."),
  policy("mail_test", 2, 60, "admin", "fail_closed", "warning", false, "actor + mail test operation", "E-posta provider testinin tekrar çalıştırılmasını sınırlar.")
];

export function getRateLimitPolicy(id: RateLimitPolicyId) {
  const policy = rateLimitPolicies.find((item) => item.id === id);
  if (!policy) throw new Error(`Unknown rate-limit policy: ${id}`);
  return policy;
}

function policy(
  id: RateLimitPolicyId,
  limit: number,
  windowSeconds: number,
  scope: RateLimitPolicy["scope"],
  failMode: RateLimitPolicy["failMode"],
  severity: RateLimitPolicy["severity"],
  dryRunAllowed: boolean,
  keyStrategy: string,
  description: string
): RateLimitPolicy {
  return { id, limit, windowSeconds, scope, failMode, severity, dryRunAllowed, keyStrategy, description };
}
