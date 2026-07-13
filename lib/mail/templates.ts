import "server-only";

import { siteConfig } from "@/config/site";
import { defaultMailRecipient } from "@/lib/mail/config";
import type { MailInput } from "@/lib/mail/types";

type MailEvent = {
  id: string;
  eventType: string;
  recipient?: string | null;
  payload: unknown;
};

export function renderMailForIntegrationEvent(event: MailEvent): MailInput {
  const payload = asRecord(event.payload);
  const subject = stringValue(payload.subject) || subjectForEvent(event.eventType);
  const to = event.recipient || defaultMailRecipient();
  const replyTo = stringValue(payload.email);

  if (event.eventType === "lead_created") {
    return leadNotificationTemplate({ eventId: event.id, to, replyTo, payload, subject });
  }

  if (event.eventType === "appointment_created" || event.eventType === "appointment_approved") {
    return appointmentNotificationTemplate({ eventId: event.id, to, replyTo, payload, subject });
  }

  if (event.eventType === "contact_created") {
    return contactNotificationTemplate({ eventId: event.id, to, replyTo, payload, subject });
  }

  return {
    to,
    replyTo,
    subject,
    correlationId: event.id,
    text: `${siteConfig.name}\n\nYeni e-posta entegrasyon olayı oluştu.\nTür: ${event.eventType}\nKayıt: ${event.id}`,
    html: basicHtml(subject, [`Tür: ${escapeHtml(event.eventType)}`, `Kayıt: ${escapeHtml(event.id)}`])
  };
}

export function leadNotificationTemplate(input: { eventId: string; to: string; replyTo?: string; subject?: string; payload: Record<string, unknown> }): MailInput {
  const fullName = stringValue(input.payload.fullName) || "Belirtilmedi";
  const category = stringValue(input.payload.category) || "Belirtilmedi";
  const leadScore = stringValue(input.payload.leadScore) || "Belirtilmedi";
  const subject = input.subject || "Yeni ön görüşme talebi";
  const lines = [
    "Yeni bir ön görüşme talebi alındı.",
    `Ad soyad: ${fullName}`,
    `Konu: ${category}`,
    `Öncelik skoru: ${leadScore}`,
    "Detaylar için admin panelindeki ilgili kaydı inceleyin."
  ];

  return {
    to: input.to,
    replyTo: input.replyTo,
    subject,
    correlationId: input.eventId,
    text: plainText(lines),
    html: basicHtml(subject, lines)
  };
}

export function appointmentNotificationTemplate(input: { eventId: string; to: string; replyTo?: string; subject?: string; payload: Record<string, unknown> }): MailInput {
  const fullName = stringValue(input.payload.fullName) || "Belirtilmedi";
  const legalCategory = stringValue(input.payload.legalCategory) || "Belirtilmedi";
  const preferredDate = formatDateValue(input.payload.preferredDate);
  const preferredTime = stringValue(input.payload.preferredTime) || "Belirtilmedi";
  const subject = input.subject || "Yeni randevu bildirimi";
  const lines = [
    "Yeni bir randevu kaydı oluştu.",
    `Ad soyad: ${fullName}`,
    `Konu: ${legalCategory}`,
    `Tercih edilen tarih: ${preferredDate}`,
    `Tercih edilen saat: ${preferredTime}`,
    "Detaylar için admin panelindeki randevu kaydını inceleyin."
  ];

  return {
    to: input.to,
    replyTo: input.replyTo,
    subject,
    correlationId: input.eventId,
    text: plainText(lines),
    html: basicHtml(subject, lines)
  };
}

export function contactNotificationTemplate(input: { eventId: string; to: string; replyTo?: string; subject?: string; payload: Record<string, unknown> }): MailInput {
  const fullName = stringValue(input.payload.fullName) || "Belirtilmedi";
  const contactSubject = stringValue(input.payload.contactSubject) || stringValue(input.payload.subject) || "Belirtilmedi";
  const subject = input.subject || "Yeni iletişim formu mesajı";
  const lines = [
    "Yeni bir iletişim formu mesajı alındı.",
    `Ad soyad: ${fullName}`,
    `Konu: ${contactSubject}`,
    "Mesaj içeriği e-postaya eklenmedi; detaylar için admin panelindeki kaydı inceleyin."
  ];

  return {
    to: input.to,
    replyTo: input.replyTo,
    subject,
    correlationId: input.eventId,
    text: plainText(lines),
    html: basicHtml(subject, lines)
  };
}

function subjectForEvent(eventType: string) {
  if (eventType === "lead_created") return "Yeni ön görüşme talebi";
  if (eventType === "appointment_created") return "Yeni randevu bildirimi";
  if (eventType === "contact_created") return "Yeni iletişim formu mesajı";
  return "Yeni e-posta entegrasyon olayı";
}

function plainText(lines: string[]) {
  return `${siteConfig.name}\n\n${lines.join("\n")}`;
}

function basicHtml(title: string, lines: string[]) {
  return [
    "<!doctype html>",
    "<html>",
    "<body>",
    `<h1>${escapeHtml(siteConfig.name)}</h1>`,
    `<h2>${escapeHtml(title)}</h2>`,
    "<ul>",
    ...lines.map((line) => `<li>${escapeHtml(line)}</li>`),
    "</ul>",
    "</body>",
    "</html>"
  ].join("");
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function stringValue(value: unknown) {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return "";
}

function formatDateValue(value: unknown) {
  if (!value) return "Belirtilmedi";
  const date = new Date(String(value));
  if (Number.isNaN(date.getTime())) return stringValue(value) || "Belirtilmedi";
  return new Intl.DateTimeFormat("tr-TR", { dateStyle: "medium" }).format(date);
}

function escapeHtml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}
