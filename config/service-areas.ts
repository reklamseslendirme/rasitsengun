import { slugify } from "@/config/slugify";

export type ServiceAreaSeed = {
  title: string;
  slug: string;
  shortDescription: string;
  longDescription: string;
  seoTitle: string;
  seoDescription: string;
  faq: Array<{ question: string; answer: string }>;
  requiredDocuments: string[];
  processSteps: string[];
  relatedServices: string[];
  cityTargetingEnabled: boolean;
  isPublished: boolean;
  order: number;
};

const serviceTitles = [
  "Aile Hukuku",
  "Boşanma Davaları",
  "Anlaşmalı Boşanma",
  "Çekişmeli Boşanma",
  "Velayet",
  "Nafaka",
  "Mal Paylaşımı",
  "Miras Hukuku",
  "Muris Muvazaası",
  "Vasiyetname İptali",
  "Ortaklığın Giderilmesi",
  "İş Hukuku",
  "İşe İade",
  "Kıdem Tazminatı",
  "İhbar Tazminatı",
  "Fazla Mesai Alacağı",
  "İş Kazası",
  "Ceza Hukuku",
  "İfade ve Sorgu Süreci",
  "Tutuklama ve İtiraz",
  "Dolandırıcılık",
  "Hakaret",
  "Tehdit",
  "Yaralama",
  "İcra ve İflas Hukuku",
  "İcra Takibine İtiraz",
  "Haciz İşlemleri",
  "Menfi Tespit",
  "Kambiyo Senetleri",
  "Kira Hukuku",
  "Tahliye Davaları",
  "Kira Tespit Davası",
  "Kira Uyarlama Davası",
  "İhtiyaç Nedeniyle Tahliye",
  "Gayrimenkul Hukuku",
  "Tapu İptal ve Tescil",
  "Kat Mülkiyeti",
  "Tazminat Hukuku",
  "Trafik Kazası Tazminatı",
  "Maddi Tazminat",
  "Manevi Tazminat",
  "Tüketici Hukuku",
  "Şirketler Hukuku",
  "Ticaret Hukuku",
  "Vergi Hukuku",
  "İdare Hukuku",
  "Yabancılar ve Vatandaşlık Hukuku",
  "KVKK ve Bilişim Hukuku",
  "Arabuluculuk",
  "Sözleşmeler Hukuku",
  "Sağlık Hukuku",
  "Sigorta Hukuku"
];

function buildServiceArea(title: string, index: number): ServiceAreaSeed {
  const slug = slugify(title);

  return {
    title,
    slug,
    shortDescription: `${title} kapsamında başvuru, belge hazırlığı ve süreç takibi için ön bilgilendirme.`,
    longDescription:
      `${title} alanındaki uyuşmazlıklarda olayın niteliği, süreler, mevcut belgeler ve tarafların konumu birlikte değerlendirilir. ` +
      "Bu sayfadaki bilgiler genel niteliktedir; somut dosya için avukat incelemesi gerekir.",
    seoTitle: `${title} | Av. Raşit ŞENGÜN`,
    seoDescription: `${title} hakkında genel bilgilendirme, gerekli belgeler, süreç adımları ve randevu talebi.`,
    faq: [
      {
        question: `${title} başvurusu için hangi bilgiler hazırlanmalıdır?`,
        answer:
          "Olay özeti, tarih bilgileri, taraf bilgileri ve mevcut resmi belgeler ön değerlendirme için hazırlanmalıdır."
      },
      {
        question: "Bu sayfadaki bilgiler hukuki tavsiye yerine geçer mi?",
        answer:
          "Hayır. İçerikler bilgilendirme amaçlıdır; her dosya kendi koşullarına göre avukat tarafından incelenmelidir."
      }
    ],
    requiredDocuments: [
      "Kimlik bilgileri",
      "Olayla ilgili tarih ve yazışmalar",
      "Tebligat, dava veya icra evrakı varsa örnekleri",
      "Sözleşme, tutanak, dekont veya ilgili belgeler"
    ],
    processSteps: [
      "Ön görüşme talebinin alınması",
      "Belgelerin ve süre risklerinin incelenmesi",
      "Hukuki yol haritasının dosyaya göre değerlendirilmesi",
      "Gerekli başvuru veya yazışma hazırlıklarının yapılması"
    ],
    relatedServices: [],
    cityTargetingEnabled: index < 24,
    isPublished: true,
    order: index + 1
  };
}

export const serviceAreas = serviceTitles.map(buildServiceArea);
