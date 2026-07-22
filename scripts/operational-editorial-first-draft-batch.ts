import { createHash } from "node:crypto";
import { Prisma, PrismaClient, type EditorialContentFamily } from "@prisma/client";

const db = new PrismaClient();
const batchId = "phase-7a-2a-first-10-operational-drafts";
const siteUrl = "https://rasitsengun.av.tr";

type Draft = {
  family: EditorialContentFamily;
  title: string;
  seoTitle: string;
  metaDescription: string;
  h1: string;
  slug: string;
  canonical: string;
  breadcrumb: string[];
  schemaType: string;
  relatedServices: string[];
  internalLinks: string[];
  faqs: Array<{ question: string; answer: string }>;
  lawyerChecklist: string[];
  riskNotes: string[];
  sources: string[];
  body: string;
};

const drafts: Draft[] = [
  cityService("Rize", "Tapu İptal ve Tescil", "rize/tapu-iptal-ve-tescil-davasi", ["Gayrimenkul Hukuku", "Tapu İptal ve Tescil"]),
  cityService("İstanbul", "Boşanma Davaları", "istanbul/bosanma-davasi", ["Aile Hukuku", "Velayet", "Nafaka"]),
  cityService("Ankara", "İşe İade", "ankara/ise-iade-davasi", ["İş Hukuku", "Kıdem Tazminatı", "İhbar Tazminatı"]),
  serviceGuide("Muris Muvazaası Davalarında Ön Hazırlık Rehberi", "muris-muvazaasi-on-hazirlik", "Miras Hukuku", ["Muris Muvazaası", "Tapu İptal ve Tescil"]),
  serviceGuide("Kira Tahliye Sürecinde Belge ve İhtar Kontrolü", "kira-tahliye-belge-ihtar-kontrolu", "Kira Hukuku", ["Tahliye Davaları", "İhtiyaç Nedeniyle Tahliye"]),
  serviceGuide("İcra Takibine İtirazda İlk Kontrol Başlıkları", "icra-takibine-itiraz-ilk-kontrol", "İcra ve İflas Hukuku", ["İcra Takibine İtiraz", "Menfi Tespit"]),
  serviceGuide("Trafik Kazası Tazminat Başvurusunda Dosya Hazırlığı", "trafik-kazasi-tazminat-dosya-hazirligi", "Tazminat Hukuku", ["Trafik Kazası Tazminatı", "Maddi Tazminat"]),
  articleDraft(),
  faqDraft(),
  glossaryDraft()
];

async function main() {
  const before = await snapshot();
  let created = 0;
  let duplicate = 0;
  for (const draft of drafts) {
    const existing = await findExistingDraft(draft.slug);
    if (existing) {
      duplicate += 1;
      continue;
    }
    await db.$transaction(async (tx) => {
      const item = await tx.editorialItem.create({
        data: {
          contentFamily: draft.family,
          workflowStatus: "IN_REVIEW",
          currentRevisionNumber: 1,
          publicVisibilityAllowed: false
        }
      });
      await tx.editorialRevision.create({
        data: {
          editorialItemId: item.id,
          revisionNumber: 1,
          sourceType: "SYSTEM",
          title: draft.title,
          summary: draft.metaDescription,
          content: renderContent(draft),
          structuredMetadata: metadata(draft),
          contentHash: hash(draft.title + "\n" + draft.body),
          changeSummary: "İlk 10 operasyonel taslak batch kapsamında avukat incelemesine sunuldu.",
          contentScore: null,
          uniquenessScore: null
        }
      });
      await tx.auditLog.create({
        data: {
          action: "editorial.first_draft_batch.created",
          entityType: "EditorialItem",
          entityId: item.id,
          metadata: { batchId, slug: draft.slug, family: draft.family, status: "IN_REVIEW" }
        }
      });
    });
    created += 1;
  }
  const after = await snapshot();
  console.log(JSON.stringify({ batchId, created, duplicate, before, after, delta: diff(before, after), distribution: distribution(drafts) }, null, 2));
}

function cityService(city: string, service: string, slug: string, relatedServices: string[]): Draft {
  const title = city + " " + service + " Süreci";
  return {
    family: "PROGRAMMATIC_LANDING",
    title,
    seoTitle: city + " " + service + " | Avukat İncelemesine Hazırlık",
    metaDescription: city + " içinde " + service.toLocaleLowerCase("tr-TR") + " konusunda belge, süre ve risk başlıklarını avukat incelemesi öncesi düzenleyen bilgilendirme taslağı.",
    h1: city + " " + service + " İçin Ön Değerlendirme",
    slug,
    canonical: siteUrl + "/" + slug,
    breadcrumb: ["Ana Sayfa", city, service],
    schemaType: "LegalService",
    relatedServices,
    internalLinks: ["/hizmet-alanlari/" + slugPart(relatedServices[0]), "/on-gorusme", "/randevu"],
    sources: ["Yerel uygulama ve görevli merci bilgisi avukat tarafından doğrulanacak.", "Somut dosya evrakı ve tebligat tarihleri kaynak alanına eklenecek."],
    riskNotes: ["Şehir bağlamı geneldir; görevli/yetkili merci dosyaya göre değişebilir.", "Kesin sonuç ve süre taahhüdü verilmemiştir."],
    lawyerChecklist: ["Görevli ve yetkili merci kontrolü", "Tebligat ve hak düşürücü süre ihtimali", "Somut delil listesi", "Karşı taraf ve taraf ehliyeti", "Arabuluculuk veya başvuru şartı", "Reklam yasağına uygun dil"],
    faqs: [
      { question: city + " içinde bu konuda ilk hangi belgeler hazırlanmalı?", answer: "Olay kronolojisi, tebligat veya resmi yazı tarihleri, taraf bilgileri ve mevcut deliller ayrıştırılmalıdır." },
      { question: "Bu içerik hukuki tavsiye midir?", answer: "Hayır. İçerik genel bilgilendirme niteliğindedir; somut dosya avukat tarafından incelenmelidir." }
    ],
    body: paragraphs([
      title + " bakımından ilk değerlendirme, yalnız konu başlığının seçilmesiyle tamamlanmaz. Olayın nerede gerçekleştiği, tarafların konumu, resmi kayıtların durumu ve başvuruya konu belgeler birlikte incelenmelidir.",
      city + " özelinde hazırlık yapılırken dosya türüne göre mahkeme, icra dairesi, arabuluculuk bürosu veya idari başvuru kanalı gündeme gelebilir. Bu taslak, görevli merci konusunda kesin yönlendirme yapmaz; kontrol noktasını avukat incelemesine bırakır.",
      "Başvuru öncesinde tarihlerin kronolojik sıraya konulması, tebligatların ayrılması ve eksik belgelerin not edilmesi sürecin sağlıklı başlamasına yardım eder. Süreler dosya türüne göre değişebileceğinden doğrulanmamış kesin süre bilgisi verilmemiştir.",
      "Hukuki riskin azaltılması için iddia, talep ve delil başlıkları birbirinden ayrılmalıdır. Özellikle tanık, yazışma, ödeme kaydı, resmi belge veya tapu/SGK/icra evrakı gibi kayıtlar dosyanın türüne göre sınıflandırılmalıdır.",
      "Bu sayfa yalnız genel bilgilendirme sağlar. Somut olayın değerlendirilmesi, belgelerin incelenmesi ve izlenecek yolun belirlenmesi için avukat kontrolü gerekir. Uygunsa ön görüşme formu üzerinden dosya özeti paylaşılabilir."
    ])
  };
}

function serviceGuide(title: string, slug: string, service: string, relatedServices: string[]): Draft {
  return {
    family: "SERVICE_AREA",
    title,
    seoTitle: title + " | Hukuki Hazırlık Rehberi",
    metaDescription: service + " kapsamında belge, süre, risk ve avukat kontrol maddelerini düzenleyen genel bilgilendirme rehberi.",
    h1: title,
    slug,
    canonical: siteUrl + "/hizmet-alanlari/" + slug,
    breadcrumb: ["Ana Sayfa", "Hizmet Alanları", service],
    schemaType: "LegalService",
    relatedServices,
    internalLinks: ["/hizmet-alanlari/" + slugPart(service), "/on-gorusme", "/randevu"],
    sources: ["Kanun maddesi ve içtihat atfı avukat tarafından eklenecek.", "Somut dosya belgeleri kaynak alanında ayrıca gösterilecek."],
    riskNotes: ["Genel süreç anlatımıdır; özel şartlar dosyaya göre değişebilir.", "Eksik belge ve süre riski avukat tarafından kontrol edilmelidir."],
    lawyerChecklist: ["Dava/başvuru şartı", "Süre ve tebligat tarihleri", "Zorunlu arabuluculuk ihtimali", "Delil listesi", "Karşı taraf bilgileri", "Kaynak/citation ihtiyacı"],
    faqs: [
      { question: "Bu rehber tek başına başvuru için yeterli mi?", answer: "Hayır. Rehber hazırlık amaçlıdır; başvuru stratejisi somut dosya incelemesiyle belirlenir." },
      { question: "Eksik belge varsa ne yapılmalı?", answer: "Eksik belge başlıkları not edilmeli ve hangi kurumdan temin edilebileceği avukatla değerlendirilmelidir." }
    ],
    body: paragraphs([
      title + " başlığı, dosyaya başlamadan önce olayın hangi hukuki kategoriye girdiğini ve hangi belgelerin kritik olduğunu ayırmaya yardımcı olur.",
      service + " alanında genel anlatım çoğu zaman yeterli değildir; tebligat tarihi, sözleşme veya resmi kayıt, ödeme hareketleri ve tarafların sıfatı ayrı ayrı değerlendirilmelidir.",
      "Bu taslakta kanun maddesi veya karar numarası verilmemiştir. Gerekli görülen hukuki dayanaklar, güncel mevzuat ve yargı kararları kontrol edilerek avukat tarafından eklenmelidir.",
      "Dosya hazırlığında amaç kesin sonuç vaadi oluşturmak değil, riskleri görünür kılmaktır. Bu nedenle süreç, ihtimal ve kontrol başlıkları ölçülü bir dille aktarılmıştır.",
      "Ön görüşme öncesinde olay özeti, talep edilen sonuç ve mevcut belgeler kısa bir liste halinde hazırlanabilir. Böylece avukat incelemesi daha odaklı ilerler."
    ])
  };
}

function articleDraft(): Draft {
  const draft = serviceGuide("Tebligat Sonrası Süre Riskini Değerlendirirken Dikkat Edilecekler", "tebligat-sonrasi-sure-riski", "Süreler", ["İcra Takibine İtiraz", "Dava Dilekçesi"]);
  return { ...draft, family: "ARTICLE", canonical: siteUrl + "/makaleler/tebligat-sonrasi-sure-riski", schemaType: "Article" };
}

function faqDraft(): Draft {
  const draft = serviceGuide("Avukata Dosya Göndermeden Önce Hangi Bilgiler Hazırlanmalı?", "avukata-dosya-gondermeden-once-hazirlik", "Genel", ["Arabuluculuk", "Sözleşmeler Hukuku"]);
  return { ...draft, family: "FAQ", canonical: siteUrl + "/sss" };
}

function glossaryDraft(): Draft {
  const draft = serviceGuide("Hak Düşürücü Süre Nedir?", "hak-dusurucu-sure", "Hukuk Sözlüğü", ["İş Hukuku", "Miras Hukuku"]);
  return { ...draft, family: "GLOSSARY_TERM", canonical: siteUrl + "/hukuk-sozlugu/hak-dusurucu-sure", schemaType: "DefinedTerm" };
}

function renderContent(draft: Draft) {
  return "# " + draft.h1 + "\n\n" + draft.body + "\n\n## Genel bilgilendirme notu\nBu içerik hukuki tavsiye değildir; somut dosya için avukat incelemesi gerekir.\n\n## Avukat kontrol maddeleri\n" + draft.lawyerChecklist.map((item) => "- " + item).join("\n");
}

function metadata(draft: Draft): Prisma.InputJsonObject {
  return {
    batchId,
    slug: draft.slug,
    canonical: draft.canonical,
    seoTitle: draft.seoTitle,
    metaDescription: draft.metaDescription,
    h1: draft.h1,
    h2h3Plan: ["Kapsam", "Belge hazırlığı", "Süre ve risk kontrolü", "SSS"],
    index: false,
    sitemapEligible: false,
    qualityEvaluation: "PENDING_REMEASUREMENT",
    scoreState: "PENDING_REMEASUREMENT",
    schema: { type: draft.schemaType },
    breadcrumb: draft.breadcrumb,
    faqs: draft.faqs,
    internalLinks: draft.internalLinks,
    relatedServices: draft.relatedServices,
    sources: draft.sources.map((note) => ({ title: note, verified: false })),
    risks: draft.riskNotes.map((note) => ({ type: "UNSOURCED_LEGAL_CLAIM", level: "MEDIUM", resolved: false, note })),
    lawyerReviewChecklist: draft.lawyerChecklist,
    changeSummary: "Initial IN_REVIEW draft; scores pending real measurement.",
    contentScore: null,
    uniquenessScore: null
  };
}

async function findExistingDraft(slug: string) {
  const rows = await db.auditLog.findMany({
    where: { action: "editorial.first_draft_batch.created" },
    select: { entityId: true, metadata: true },
    take: 200,
    orderBy: { createdAt: "desc" }
  });
  const row = rows.find((item) => {
    const metadata = item.metadata;
    return metadata && typeof metadata === "object" && !Array.isArray(metadata) && (metadata as Record<string, unknown>).batchId === batchId && (metadata as Record<string, unknown>).slug === slug;
  });
  return row?.entityId ?? null;
}

async function snapshot() {
  const [items, revisions, links, approvals, publications, inReview] = await Promise.all([
    db.editorialItem.count(),
    db.editorialRevision.count(),
    db.editorialTargetLink.count(),
    db.editorialApproval.count(),
    db.editorialPublication.count(),
    db.editorialItem.count({ where: { workflowStatus: "IN_REVIEW" } })
  ]);
  return { items, revisions, links, approvals, publications, inReview };
}

function diff(before: Awaited<ReturnType<typeof snapshot>>, after: Awaited<ReturnType<typeof snapshot>>) {
  return {
    items: after.items - before.items,
    revisions: after.revisions - before.revisions,
    links: after.links - before.links,
    approvals: after.approvals - before.approvals,
    publications: after.publications - before.publications,
    inReview: after.inReview - before.inReview
  };
}

function distribution(items: Draft[]) {
  return items.reduce<Record<string, number>>((acc, item) => {
    acc[item.family] = (acc[item.family] ?? 0) + 1;
    return acc;
  }, {});
}

function paragraphs(items: string[]) {
  return items.join("\n\n");
}

function slugPart(value: string) {
  return value.toLocaleLowerCase("tr-TR").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/ı/g, "i").replace(/ğ/g, "g").replace(/ü/g, "u").replace(/ş/g, "s").replace(/ö/g, "o").replace(/ç/g, "c").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

function hash(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

main().finally(async () => db.$disconnect());
