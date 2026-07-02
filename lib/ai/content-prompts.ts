import "server-only";

import type { ContentDraftTargetType } from "@prisma/client";

export function buildContentPrompt(input: {
  targetType: ContentDraftTargetType;
  cityName?: string | null;
  serviceTitle?: string | null;
  customPrompt?: string | null;
}) {
  const city = input.cityName ?? "Türkiye";
  const service = input.serviceTitle ?? "hukuki süreç";
  const targetLabel = targetTypeLabel(input.targetType);

  return [
    `${targetLabel} için güvenli SEO/AEO içerik taslağı üret.`,
    `Bağlam: ${city} - ${service}.`,
    "Kısa Cevap 40-80 kelime olmalı, reklam dili ve hukuki tavsiye içermemeli.",
    "İçerik; süreç, belgeler, süre riski, masraf/risk notu ve ön görüşmeye yönlendirme başlıklarını içermeli.",
    input.customPrompt ? `Editör notu: ${input.customPrompt}` : ""
  ].filter(Boolean).join("\n");
}

export function targetTypeLabel(targetType: ContentDraftTargetType) {
  const labels: Record<ContentDraftTargetType, string> = {
    SERVICE: "Hizmet sayfası",
    CITY_SERVICE_LANDING: "Şehir + hizmet landing sayfası",
    ARTICLE: "Makale",
    FAQ: "SSS",
    GLOSSARY: "Hukuk sözlüğü",
    CALCULATOR: "Hesaplama aracı"
  };
  return labels[targetType];
}
