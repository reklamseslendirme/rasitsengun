import type { ServiceAreaSeed } from "@/config/service-areas";

export type SmartCta = {
  title: string;
  description: string;
  primaryLabel: string;
  primaryHref: string;
  secondaryLabel: string;
  secondaryHref: string;
};

const topicPrompts: Array<[RegExp, string]> = [
  [/tapu|arazi|gayrimenkul|tescil/i, "Tapu ve arazi uyuşmazlığınız mı var?"],
  [/boşanma|bosanma|aile|nafaka|velayet/i, "Aile hukuku süreciniz için ilk riskleri netleştirelim mi?"],
  [/kira|tahliye/i, "Kira ve tahliye sürecinde süreleri kaçırmamak mı istiyorsunuz?"],
  [/iş|is|kıdem|ihbar|iade|mesai/i, "İşten ayrılma veya işçilik alacağı süreciniz mi var?"],
  [/miras|vasiyet|muris/i, "Miras paylaşımı ve hak oranınızı netleştirmek mi istiyorsunuz?"],
  [/icra|haciz|itiraz/i, "İcra veya tebligat süreniz mi işliyor?"]
];

export function getSmartCta(input: { cityName?: string; service: Pick<ServiceAreaSeed, "title" | "slug">; sourcePath: string }): SmartCta {
  const serviceTitle = input.service.title;
  const prompt = topicPrompts.find(([pattern]) => pattern.test(`${serviceTitle} ${input.service.slug}`))?.[1] ?? `${serviceTitle} konusunda ön değerlendirme ister misiniz?`;
  const cityPrefix = input.cityName ? `${input.cityName} için ` : "";
  const params = new URLSearchParams({
    category: serviceTitle,
    sourcePath: input.sourcePath,
    serviceSlug: input.service.slug
  });
  const citySlug = input.sourcePath.split("/").filter(Boolean)[0];
  if (citySlug) params.set("citySlug", citySlug);

  return {
    title: `${cityPrefix}${prompt}`,
    description: "Kısa bir ön görüşme ile dava türü, belge durumu, aciliyet ve süre riski sınıflandırılır. Bu değerlendirme hukuki görüş değildir.",
    primaryLabel: "AI ön değerlendirme başlat",
    primaryHref: `/ai-asistan?${params.toString()}`,
    secondaryLabel: "Ön görüşme talebi gönder",
    secondaryHref: `/on-gorusme?${params.toString()}`
  };
}
