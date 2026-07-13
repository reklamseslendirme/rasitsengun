import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { removeOpenAICredentialAction, testAIProviderConnectionAction, updateAIProviderSettingsAction } from "@/app/actions/ai-settings-actions";
import { auth } from "@/lib/auth/session";
import { getAIProviderSettings, hasStoredCredential } from "@/lib/ai/settings";
import { Field, FormCard, PageHeader, SearchQuery, StatusPill, SubmitButton, queryValue } from "@/components/admin/crm-ui";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { buttonVariants } from "@/components/ui/button";

export const dynamic = "force-dynamic";

type PageProps = { searchParams?: Promise<SearchQuery> };

export default async function AISettingsAdminPage({ searchParams }: PageProps) {
  const query = (await searchParams) ?? {};
  const session = await auth();
  if (!session) redirect("/giris");
  if (!["SUPER_ADMIN", "ADMIN"].includes(session.role)) redirect("/admin");

  const settings = await getAIProviderSettings();
  const canManageCredentials = session.role === "SUPER_ADMIN";
  const hasCredential = hasStoredCredential(settings);

  return (
    <div className="space-y-6">
      <PageHeader
        title="AI Ayarları"
        description="OpenAI entegrasyonu varsayılan olarak mock provider ile güvenli modda kalır. API anahtarı yalnızca server-side şifreli saklanır."
      />
      <AISettingsFeedback query={query} />

      <div className="grid gap-6 xl:grid-cols-[1fr_0.72fr]">
        <FormCard title="Provider yapılandırması" description={canManageCredentials ? "API anahtarı boş bırakılırsa mevcut anahtar korunur." : "ADMIN ayarları görüntüleyebilir ve bağlantı testi yapabilir; anahtar yönetimi SUPER_ADMIN yetkisindedir."}>
          <form action={updateAIProviderSettingsAction} className="grid gap-4">
            <fieldset disabled={!canManageCredentials} className="grid gap-4 disabled:opacity-70">
              <div className="grid gap-4 md:grid-cols-2">
                <Field label="Provider">
                  <Select name="provider" defaultValue={settings.provider}>
                    <option value="mock">Mock</option>
                    <option value="openai">OpenAI</option>
                  </Select>
                </Field>
                <Field label="Model adı">
                  <Input name="model" defaultValue={settings.model} list="ai-model-options" />
                  <datalist id="ai-model-options">
                    <option value="gpt-4.1-mini" />
                    <option value="gpt-4.1" />
                    <option value="gpt-4o-mini" />
                  </datalist>
                </Field>
              </div>

              <Field label="OpenAI API Key">
                <Input
                  name="apiKey"
                  type="password"
                  autoComplete="new-password"
                  placeholder={hasCredential ? "Mevcut anahtar korunur" : "Anahtar daha sonra panelden girilecek"}
                />
              </Field>

              <div className="grid gap-4 md:grid-cols-3">
                <Field label="Temperature">
                  <Input name="temperature" type="number" min="0" max="1" step="0.1" defaultValue={settings.temperature} />
                </Field>
                <Field label="Max output token">
                  <Input name="maxOutputTokens" type="number" min="64" max="4000" step="64" defaultValue={settings.maxOutputTokens} />
                </Field>
                <Field label="Timeout (ms)">
                  <Input name="timeoutMs" type="number" min="1000" max="30000" step="1000" defaultValue={settings.timeoutMs} />
                </Field>
              </div>

              <Field label="Retry sayısı">
                <Input name="retryCount" type="number" min="0" max="2" step="1" defaultValue={settings.retryCount} />
              </Field>

              <div className="grid gap-3 md:grid-cols-3">
                <ToggleField name="contentEnabled" label="İçerik üretimi aktif" defaultChecked={settings.contentEnabled} />
                <ToggleField name="assistantEnabled" label="Public AI asistan aktif" defaultChecked={settings.assistantEnabled} />
                <ToggleField name="ragEnabled" label="RAG aktif" defaultChecked={settings.ragEnabled} />
              </div>
            </fieldset>

            {canManageCredentials ? (
              <div className="flex flex-wrap gap-3">
                <SubmitButton>Ayarları kaydet</SubmitButton>
              </div>
            ) : null}
          </form>

          {canManageCredentials && hasCredential ? (
            <form action={removeOpenAICredentialAction} className="mt-3">
              <button className={buttonVariants({ variant: "outline" })} type="submit">
                Anahtarı kaldır
              </button>
            </form>
          ) : null}
        </FormCard>

        <div className="space-y-6">
          <FormCard title="Durum" description="Ham OpenAI cevabı, header veya API key gösterilmez.">
            <dl className="grid gap-3 text-sm">
              <StatusRow label="Aktif provider">
                <StatusPill tone={settings.provider === "openai" ? "warning" : "muted"}>{settings.provider}</StatusPill>
              </StatusRow>
              <StatusRow label="Kayıtlı anahtar">
                {hasCredential ? <span>{settings.credentialPreview ?? "********"}</span> : <span className="text-muted-foreground">Yok</span>}
              </StatusRow>
              <StatusRow label="Model">{settings.model}</StatusRow>
              <StatusRow label="Son bağlantı testi">{formatDateTime(settings.lastTestedAt)}</StatusRow>
              <StatusRow label="Sonuç">
                {settings.lastTestSucceeded === true ? (
                  <StatusPill>Başarılı</StatusPill>
                ) : settings.lastErrorCode === "mock_provider" ? (
                  <StatusPill tone="muted">Mock / atlandı</StatusPill>
                ) : settings.lastTestSucceeded === false ? (
                  <StatusPill tone="danger">Başarısız</StatusPill>
                ) : (
                  <StatusPill tone="muted">Test yok</StatusPill>
                )}
              </StatusRow>
              <StatusRow label="Gecikme">{typeof settings.lastTestLatencyMs === "number" ? `${settings.lastTestLatencyMs} ms` : "-"}</StatusRow>
              <StatusRow label="Son hata">{settings.lastErrorCode ? `${settings.lastErrorCode}: ${settings.lastErrorMessage ?? ""}` : "-"}</StatusRow>
            </dl>

            <form action={testAIProviderConnectionAction} className="mt-5">
              <button type="submit" className={buttonVariants({ variant: "default" })}>
                Bağlantıyı Test Et
              </button>
            </form>
          </FormCard>

          <FormCard title="Güvenlik notu" description="OpenAI otomatik olarak içerik üretimi veya public asistana bağlanmadı.">
            <ul className="grid gap-2 text-sm leading-6 text-muted-foreground">
              <li>API key client HTML çıktısına veya loglara yazılmaz.</li>
              <li>Şifreleme anahtarı yoksa yeni API key kaydı engellenir.</li>
              <li>Bağlantı testi düşük çıktı limiti ve kısa rate limit ile korunur.</li>
              <li>Mock provider açıkken OpenAI isteği gönderilmez.</li>
            </ul>
          </FormCard>
        </div>
      </div>
    </div>
  );
}

function ToggleField({ name, label, defaultChecked }: { name: string; label: string; defaultChecked: boolean }) {
  return (
    <label className="flex min-h-11 items-center gap-3 rounded-md border bg-white px-3 text-sm font-medium">
      <input name={name} type="checkbox" defaultChecked={defaultChecked} className="h-4 w-4" />
      {label}
    </label>
  );
}

function StatusRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="font-medium">{label}</dt>
      <dd className="mt-1 text-muted-foreground">{children}</dd>
    </div>
  );
}

function AISettingsFeedback({ query }: { query: SearchQuery }) {
  const success = queryValue(query, "success");
  const error = queryValue(query, "error");
  const message = success ? successMessage(success) : error ? errorMessage(error) : "";
  if (!message) return null;

  return (
    <div className={`rounded-md border px-4 py-3 text-sm ${success ? "border-emerald-200 bg-emerald-50 text-emerald-900" : "border-red-200 bg-red-50 text-red-900"}`}>
      {message}
    </div>
  );
}

function successMessage(code: string) {
  const messages: Record<string, string> = {
    updated: "AI ayarları güncellendi.",
    credential_removed: "OpenAI API anahtarı kaldırıldı ve provider mock moda alındı.",
    mock_test: "Mock provider aktif; OpenAI isteği gönderilmedi.",
    test_ok: "OpenAI bağlantı testi başarılı."
  };
  return messages[code] ?? "İşlem tamamlandı.";
}

function errorMessage(code: string) {
  const messages: Record<string, string> = {
    validation: "Form alanlarını kontrol edin.",
    forbidden: "Bu işlem için SUPER_ADMIN yetkisi gerekir.",
    missing_key: "API key kaydetmek için AI_CREDENTIALS_ENCRYPTION_KEY tanımlanmalıdır.",
    weak_key: "AI_CREDENTIALS_ENCRYPTION_KEY en az 32 byte olmalıdır.",
    missing_credential: "OpenAI testi için kayıtlı API anahtarı yok.",
    decrypt_failed: "Kayıtlı API anahtarı çözülemedi. Şifreleme anahtarını kontrol edin.",
    rate_limited: "Bağlantı testi kısa süre içinde tekrar çalıştırılamaz.",
    test_failed: "OpenAI bağlantı testi başarısız oldu."
  };
  return messages[code] ?? "İşlem tamamlanamadı.";
}

function formatDateTime(value?: string | null) {
  return value ? new Intl.DateTimeFormat("tr-TR", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value)) : "-";
}
