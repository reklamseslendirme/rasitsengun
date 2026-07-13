import Link from "next/link";
import type { ReactNode } from "react";
import { CheckCircle2, XCircle } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export type SearchQuery = Record<string, string | string[] | undefined>;

export function PageHeader({
  title,
  description,
  actionHref,
  actionLabel
}: {
  title: string;
  description: string;
  actionHref?: string;
  actionLabel?: string;
}) {
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
      <div>
        <h1 className="text-2xl font-semibold">{title}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{description}</p>
      </div>
      {actionHref && actionLabel ? (
        <Link href={actionHref} className={buttonVariants({ variant: "outline" })}>
          {actionLabel}
        </Link>
      ) : null}
    </div>
  );
}

export function Feedback({ query }: { query: SearchQuery }) {
  const success = queryValue(query, "success");
  const error = queryValue(query, "error");
  if (!success && !error) return null;
  return (
    <div className={`flex items-center gap-2 rounded-md border px-4 py-3 text-sm ${success ? "border-emerald-200 bg-emerald-50 text-emerald-900" : "border-red-200 bg-red-50 text-red-900"}`}>
      {success ? <CheckCircle2 className="h-4 w-4" aria-hidden /> : <XCircle className="h-4 w-4" aria-hidden />}
      {success ? successText(success) : errorText(error)}
    </div>
  );
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="grid gap-1.5 text-sm font-medium text-foreground">
      <span>{label}</span>
      {children}
    </label>
  );
}

export function CheckboxField({ name, label, defaultChecked }: { name: string; label: string; defaultChecked: boolean }) {
  return (
    <label className="flex h-10 items-center gap-3 rounded-md border bg-white px-3 text-sm font-medium">
      <input name={name} type="checkbox" defaultChecked={defaultChecked} className="h-4 w-4" />
      {label}
    </label>
  );
}

export function ResponsiveTable({ children }: { children: ReactNode }) {
  return (
    <div className="overflow-x-auto rounded-lg border bg-white">
      <table className="w-full min-w-[820px] text-left text-sm">{children}</table>
    </div>
  );
}

export function Th({ children }: { children: ReactNode }) {
  return <th className="bg-secondary px-4 py-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{children}</th>;
}

export function Td({ children }: { children: ReactNode }) {
  return <td className="border-t px-4 py-3 align-top">{children}</td>;
}

export function EmptyRow({ colSpan }: { colSpan: number }) {
  return (
    <tr>
      <td className="border-t px-4 py-6 text-muted-foreground" colSpan={colSpan}>
        Kayıt bulunamadı.
      </td>
    </tr>
  );
}

export function StatusPill({ children, tone = "default" }: { children: ReactNode; tone?: "default" | "muted" | "warning" | "danger" }) {
  const variant = tone === "default" ? "default" : "outline";
  return (
    <Badge
      variant={variant}
      className={
        tone === "warning"
          ? "border-amber-200 bg-amber-50 text-amber-900"
          : tone === "danger"
            ? "border-red-200 bg-red-50 text-red-900"
            : tone === "muted"
              ? "border-slate-200 bg-slate-50 text-slate-700"
              : undefined
      }
    >
      {children}
    </Badge>
  );
}

export function FormCard({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        {description ? <CardDescription>{description}</CardDescription> : null}
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

export function SubmitButton({ children }: { children: ReactNode }) {
  return (
    <Button type="submit" className="w-fit">
      {children}
    </Button>
  );
}

export function queryValue(query: SearchQuery, key: string) {
  const value = query[key];
  if (Array.isArray(value)) return value[0] ?? "";
  return value ?? "";
}

export function formatDate(date?: Date | null) {
  return date ? new Intl.DateTimeFormat("tr-TR", { dateStyle: "medium" }).format(date) : "-";
}

export function formatDateTime(date?: Date | null) {
  return date ? new Intl.DateTimeFormat("tr-TR", { dateStyle: "medium", timeStyle: "short" }).format(date) : "-";
}

export function dateInputValue(date?: Date | null) {
  return date ? date.toISOString().slice(0, 10) : "";
}

export function bytes(size: number) {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${Math.round(size / 1024)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

function successText(code: string) {
  const messages: Record<string, string> = {
    created: "Kayıt oluşturuldu.",
    updated: "Kayıt güncellendi.",
    archived: "Kayıt pasife alındı.",
    deleted: "Kayıt silindi.",
    status: "Durum güncellendi.",
    client: "Müvekkil kaydı oluşturuldu.",
    appointment: "Randevu oluşturuldu.",
    case: "Dosya açıldı.",
    lead: "Lead oluşturuldu.",
    password: "Şifre sıfırlandı.",
    uploaded: "Belge yüklendi.",
    mail_mock: "E-posta provider yapılandırılmamış; mock mod aktif.",
    mail_ok: "E-posta bağlantısı doğrulandı."
  };
  return messages[code] ?? "İşlem tamamlandı.";
}

function errorText(code: string) {
  const messages: Record<string, string> = {
    validation: "Form alanlarını kontrol edin.",
    save: "Kayıt sırasında bir hata oluştu.",
    forbidden: "Bu işlem için yetkiniz yok.",
    upload: "Belge yüklenemedi.",
    "rate-limit": "Lütfen kısa süre sonra tekrar deneyin.",
    mail_failed: "E-posta bağlantısı doğrulanamadı."
  };
  return messages[code] ?? "İşlem tamamlanamadı.";
}
