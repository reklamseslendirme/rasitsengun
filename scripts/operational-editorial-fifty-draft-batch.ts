import { createHash } from "node:crypto";
import { Prisma, PrismaClient, type EditorialContentFamily } from "@prisma/client";

const db = new PrismaClient();
const batchId = "phase-7a-2b-first-50-editorial-drafts";
const previousBatchIds = ["phase-7a-2a-first-10-operational-drafts"];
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
  city?: string;
  service?: string;
};

type City = { name: string; slug: string; region: string | null };
type Service = { title: string; slug: string; order: number };

const cityPriority = ["rize", "trabzon", "artvin", "istanbul", "ankara", "samsun", "ordu", "giresun", "erzurum", "kocaeli", "bursa", "izmir", "antalya", "konya", "kayseri", "adana", "mersin", "gaziantep", "diyarbakir", "van"];
const cityServicePlan = [
  ["trabzon", "bosanma-davalari"], ["artvin", "miras-hukuku"], ["rize", "kira-hukuku"], ["istanbul", "velayet"], ["ankara", "kidem-tazminati"],
  ["trabzon", "icra-takibine-itiraz"], ["artvin", "ortakligin-giderilmesi"], ["rize", "is-kazasi"], ["istanbul", "nafaka"], ["ankara", "miras-hukuku"],
  ["samsun", "ise-iade"], ["ordu", "tahliye-davalari"], ["giresun", "tapu-iptal-ve-tescil"], ["erzurum", "ceza-hukuku"], ["kocaeli", "is-hukuku"],
  ["bursa", "kira-tespit-davasi"], ["izmir", "anlasmali-bosanma"], ["antalya", "trafik-kazasi-tazminati"], ["konya", "muris-muvazaasi"], ["kayseri", "fazla-mesai-alacagi"],
  ["adana", "dolandiricilik"], ["mersin", "hakaret"], ["gaziantep", "tehdit"], ["diyarbakir", "yaralama"], ["van", "vasiyetname-iptali"],
  ["rize", "mal-paylasimi"], ["trabzon", "cekismeli-bosanma"], ["artvin", "velayet"], ["istanbul", "icra-ve-iflas-hukuku"], ["ankara", "tahliye-davalari"],
  ["samsun", "nafaka"], ["ordu", "miras-hukuku"], ["giresun", "is-hukuku"], ["erzurum", "kidem-tazminati"], ["kocaeli", "ceza-hukuku"]
];
const guidePlan = ["aile-hukuku", "bosanma-davalari", "miras-hukuku", "is-hukuku", "ceza-hukuku", "icra-ve-iflas-hukuku", "kira-hukuku", "gayrimenkul-hukuku", "tazminat-hukuku", "tuketici-hukuku", "sirketler-hukuku", "idare-hukuku"];
const articlePlan = [
  ["Dava Öncesi Olay Kronolojisi Nasıl Hazırlanır?", "dava-oncesi-olay-kronolojisi"],
  ["Arabuluculuk Görüşmesine Giderken Belge Kontrolü", "arabuluculuk-gorusmesi-belge-kontrolu"],
  ["İcra Tebligatı Sonrası İlk Değerlendirme Notları", "icra-tebligati-sonrasi-ilk-degerlendirme"],
  ["Kira Uyuşmazlığında Yazışma ve Delil Düzeni", "kira-uyusmazligi-yazisma-delil-duzeni"],
  ["Miras Dosyasında Tapu ve Nüfus Kayıtlarının Önemi", "miras-dosyasinda-tapu-nufus-kayitlari"]
];
const faqPlan = [
  ["Avukat incelemesi öncesi belge listesi nasıl hazırlanır?", "avukat-incelemesi-oncesi-belge-listesi"],
  ["Tebligat tarihini neden ayrıca not etmek gerekir?", "tebligat-tarihini-not-etmek"],
  ["Ön görüşmede kesin sonuç söylenebilir mi?", "on-gorusmede-kesin-sonuc"],
  ["Eksik evrakla hukuki ön değerlendirme yapılabilir mi?", "eksik-evrakla-on-degerlendirme"]
];
const glossaryPlan = [
  ["Derdestlik", "derdestlik"],
  ["Yetki İtirazı", "yetki-itirazi"],
  ["Kesinleşme Şerhi", "kesinlesme-serhi"],
  ["İhtiyati Haciz", "ihtiyati-haciz"]
];

async function main() {
  const before = await snapshot();
  const existingSlugs = await existingBatchSlugs();
  const cities = await db.city.findMany({ where: { isActive: true, slug: { in: cityPriority } }, select: { name: true, slug: true, region: true } });
  const services = await db.serviceArea.findMany({ where: { isPublished: true }, select: { title: true, slug: true, order: true } });
  const drafts = buildDrafts(cities, services, existingSlugs);
  let created = 0;
  let duplicate = 0;
  for (const draft of drafts) {
    if (await findExistingDraft(draft.slug)) {
      duplicate += 1;
      continue;
    }
    await db.$transaction(async (tx) => {
      const item = await tx.editorialItem.create({ data: { contentFamily: draft.family, workflowStatus: "IN_REVIEW", currentRevisionNumber: 1, publicVisibilityAllowed: false } });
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
          changeSummary: "50 taslak batch kapsamında avukat inceleme kuyruğuna eklendi.",
          contentScore: null,
          uniquenessScore: null
        }
      });
      await tx.auditLog.create({ data: { action: "editorial.fifty_draft_batch.created", entityType: "EditorialItem", entityId: item.id, metadata: { batchId, slug: draft.slug, family: draft.family, city: draft.city ?? null, service: draft.service ?? null, status: "IN_REVIEW" } } });
    });
    created += 1;
  }
  const after = await snapshot();
  console.log(JSON.stringify({ batchId, selected: drafts.length, created, duplicate, before, after, delta: diff(before, after), distribution: distribution(drafts), citySummary: citySummary(drafts), serviceSummary: serviceSummary(drafts) }, null, 2));
}

function buildDrafts(cities: City[], services: Service[], existingSlugs: Set<string>) {
  const cityMap = new Map(cities.map((city) => [city.slug, city]));
  const serviceMap = new Map(services.map((service) => [service.slug, service]));
  const drafts: Draft[] = [];
  for (const [citySlug, serviceSlug] of cityServicePlan) {
    if (drafts.filter((draft) => draft.family === "PROGRAMMATIC_LANDING").length >= 30) break;
    const city = cityMap.get(citySlug);
    const service = serviceMap.get(serviceSlug);
    if (!city || !service) continue;
    const slug = city.slug + "/" + routeSlug(service.slug);
    if (existingSlugs.has(slug)) continue;
    drafts.push(cityServiceDraft(city, service, slug));
  }
  for (const slug of guidePlan) {
    if (drafts.filter((draft) => draft.family === "SERVICE_AREA").length >= 10) break;
    const service = serviceMap.get(slug);
    if (!service) continue;
    const draftSlug = "rehber/" + service.slug + "-dosya-hazirligi";
    if (existingSlugs.has(draftSlug)) continue;
    drafts.push(guideDraft(service, draftSlug));
  }
  for (const [title, slug] of articlePlan) {
    if (drafts.filter((draft) => draft.family === "ARTICLE").length >= 4) break;
    const draftSlug = "makaleler/" + slug;
    if (!existingSlugs.has(draftSlug)) drafts.push(articleDraft(title, draftSlug));
  }
  for (const [question, slug] of faqPlan) {
    if (drafts.filter((draft) => draft.family === "FAQ").length >= 3) break;
    const draftSlug = "sss/" + slug;
    if (!existingSlugs.has(draftSlug)) drafts.push(faqDraft(question, draftSlug));
  }
  for (const [term, slug] of glossaryPlan) {
    if (drafts.filter((draft) => draft.family === "GLOSSARY_TERM").length >= 3) break;
    const draftSlug = "hukuk-sozlugu/" + slug;
    if (!existingSlugs.has(draftSlug)) drafts.push(glossaryDraft(term, draftSlug));
  }
  if (drafts.length !== 50) throw new Error("safe_candidate_count_mismatch:" + drafts.length);
  return drafts;
}

function cityServiceDraft(city: City, service: Service, slug: string): Draft {
  const title = city.name + " " + service.title + " Ön İnceleme Rehberi";
  const intent = intentForService(service.title);
  return baseDraft({
    family: "PROGRAMMATIC_LANDING",
    title,
    h1: city.name + " " + service.title + " Sürecinde İlk Kontroller",
    slug,
    canonical: siteUrl + "/" + slug,
    breadcrumb: ["Ana Sayfa", city.name, service.title],
    schemaType: "LegalService",
    relatedServices: relatedFor(service.title),
    city: city.name,
    service: service.title,
    opening: city.name + " içinde " + service.title.toLocaleLowerCase("tr-TR") + " konusunda arama yapan kişi çoğunlukla hangi belgeyi hazırlaması, hangi tarihin kritik olduğu ve dosyayı avukata nasıl özetlemesi gerektiğini öğrenmek ister. Bu taslak bu ihtiyacı doğrudan karşılar.",
    specifics: [intent, "Yerel uygulamaya ilişkin kesin iddia kurulmaz; görevli ve yetkili merci bilgisi dosya özelinde avukat tarafından doğrulanmalıdır.", city.region ? city.region + " bölgesindeki işlemlerde resmi kayıt, tebligat ve başvuru evrakı birlikte değerlendirilmelidir." : "Yerel bağlam avukat tarafından doğrulanmalıdır."]
  });
}

function guideDraft(service: Service, slug: string): Draft {
  return baseDraft({
    family: "SERVICE_AREA",
    title: service.title + " Dosya Hazırlığı ve Risk Kontrolü",
    h1: service.title + " İçin Dosya Hazırlığı",
    slug,
    canonical: siteUrl + "/hizmet-alanlari/" + service.slug,
    breadcrumb: ["Ana Sayfa", "Hizmet Alanları", service.title],
    schemaType: "LegalService",
    relatedServices: relatedFor(service.title),
    service: service.title,
    opening: service.title + " alanında başvuru hazırlığı, yalnız dilekçe başlığı seçmekten ibaret değildir. Olay kronolojisi, taraf bilgileri, resmi evrak ve süre riskleri birlikte düzenlenmelidir.",
    specifics: [intentForService(service.title), "Kaynak ve mevzuat atıfları avukat kontrolünden sonra eklenmelidir.", "Bu rehber genel hazırlık içindir; dosya stratejisi somut belgeler incelendikten sonra belirlenir."]
  });
}

function articleDraft(title: string, slug: string): Draft {
  return baseDraft({ family: "ARTICLE", title, h1: title, slug, canonical: siteUrl + "/" + slug, breadcrumb: ["Ana Sayfa", "Makaleler", title], schemaType: "Article", relatedServices: ["Sözleşmeler Hukuku", "Arabuluculuk"], opening: title + " konusu, hukuki süreci başlatmadan önce bilgi ve belge düzeninin kurulmasına odaklanır.", specifics: ["Tarih sıralaması ve belge ayrımı yapılmadan hukuki risk sağlıklı görülemez.", "Bu yazıda kanun maddesi veya karar numarası kullanılmamış; doğrulama avukat kontrolüne bırakılmıştır.", "Amaç kesin sonuç söylemek değil, hazırlık kalitesini artırmaktır."] });
}

function faqDraft(question: string, slug: string): Draft {
  return baseDraft({ family: "FAQ", title: question, h1: question, slug, canonical: siteUrl + "/sss", breadcrumb: ["Ana Sayfa", "SSS", question], schemaType: "FAQPage", relatedServices: ["Arabuluculuk", "Sözleşmeler Hukuku"], opening: question + " sorusu, ön görüşme öncesi en sık karışan hazırlık başlıklarından biridir.", specifics: ["Kısa cevap: bilgiler düzenli hazırlanmalı, eksikler açıkça işaretlenmeli ve kesin hukuki sonuç beklenmemelidir.", "Her dosya kendi tarih ve belge düzenine göre incelenir.", "Kaynak eksikleri avukat tarafından tamamlanmalıdır."] });
}

function glossaryDraft(term: string, slug: string): Draft {
  return baseDraft({ family: "GLOSSARY_TERM", title: term + " Nedir?", h1: term, slug, canonical: siteUrl + "/" + slug, breadcrumb: ["Ana Sayfa", "Hukuk Sözlüğü", term], schemaType: "DefinedTerm", relatedServices: ["Genel Hukuki Bilgilendirme", "Dava Takibi"], opening: term + " kavramı, hukuki metinlerde karşılaşıldığında dosyanın yönünü etkileyebilecek teknik bir başlıktır.", specifics: ["Bu tanım genel bilgilendirme niteliğindedir ve somut dosyadaki kullanım bağlamı avukat tarafından değerlendirilmelidir.", "Kavramın sonuçları dosya türüne göre değişebilir.", "Kesin süre veya sonuç bilgisi verilmemiştir."] });
}

function baseDraft(input: { family: EditorialContentFamily; title: string; h1: string; slug: string; canonical: string; breadcrumb: string[]; schemaType: string; relatedServices: string[]; opening: string; specifics: string[]; city?: string; service?: string }): Draft {
  const faqs = [
    { question: "Bu içerik hukuki tavsiye yerine geçer mi?", answer: "Hayır. İçerik genel bilgilendirme içindir; somut olay avukat tarafından incelenmelidir." },
    { question: "Avukat incelemesi öncesi hangi bilgiler hazırlanmalı?", answer: "Olay özeti, tarihler, taraf bilgileri, tebligatlar ve mevcut belgeler ayrı başlıklar halinde hazırlanmalıdır." }
  ];
  return {
    family: input.family,
    title: input.title,
    seoTitle: input.title + " | Av. Raşit Şengün",
    metaDescription: input.title + " hakkında belge, süre, risk ve avukat kontrol maddelerini içeren ön bilgilendirme taslağı.",
    h1: input.h1,
    slug: input.slug,
    canonical: input.canonical,
    breadcrumb: input.breadcrumb,
    schemaType: input.schemaType,
    relatedServices: input.relatedServices,
    internalLinks: ["/on-gorusme", "/randevu", "/hizmet-alanlari"],
    faqs,
    lawyerChecklist: ["Görev/yetki ve başvuru yolu", "Tebligat ve süre riski", "Delil ve belge yeterliliği", "Zorunlu arabuluculuk veya ön şart", "Kaynak ve mevzuat doğrulaması", "Reklam yasağına uygun dil"],
    riskNotes: ["Kaynaklar avukat tarafından doğrulanmadan hukuki dayanak gibi sunulmamalıdır.", "Kesin sonuç veya süre vaadi verilmemelidir.", "Yerel uygulama iddiaları dosya özelinde kontrol edilmelidir."],
    sources: ["Somut dosya evrakı kaynak alanına eklenecek.", "Güncel mevzuat ve varsa içtihat atıfları avukat tarafından doğrulanacak."],
    body: body(input.opening, input.specifics),
    city: input.city,
    service: input.service
  };
}

function body(opening: string, specifics: string[]) {
  return [
    opening,
    specifics[0],
    "İlk hazırlıkta olay kronolojisi ayrı, talepler ayrı ve eldeki belgeler ayrı başlık altında tutulmalıdır. Bu ayrım, hangi eksiklerin avukat tarafından tamamlanacağını görünür hale getirir.",
    specifics[1],
    "Süre riski olabilecek tüm tarihler, özellikle tebliğ, bildirim, fesih, ödeme, tutanak ve başvuru tarihleri, kesin yorum yapılmadan listeye alınmalıdır. Süre hesabı dosya türüne göre değişebileceği için doğrulanmamış kesin gün bilgisi verilmez.",
    specifics[2],
    "Bu taslak yalnız genel bilgilendirme sağlar. Dosya kabulü, hukuki strateji ve başvuru adımı için avukat incelemesi gerekir. Uygun görülürse ön görüşme formuyla olay özeti paylaşılabilir."
  ].join("\n\n");
}

function metadata(draft: Draft): Prisma.InputJsonObject {
  return {
    batchId,
    slug: draft.slug,
    canonical: draft.canonical,
    seoTitle: draft.seoTitle,
    metaDescription: draft.metaDescription,
    h1: draft.h1,
    h2h3Plan: ["Kullanıcı niyeti", "Belge hazırlığı", "Süre ve risk kontrolü", "Avukat kontrol listesi", "SSS"],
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
    uniquenessScore: null,
    city: draft.city ?? null,
    service: draft.service ?? null
  };
}

function renderContent(draft: Draft) {
  return "# " + draft.h1 + "\n\n" + draft.body + "\n\n## SSS\n" + draft.faqs.map((faq) => "### " + faq.question + "\n" + faq.answer).join("\n\n") + "\n\n## Genel bilgilendirme notu\nBu içerik hukuki tavsiye değildir; somut dosya için avukat incelemesi gerekir.\n\n## Avukat kontrol maddeleri\n" + draft.lawyerChecklist.map((item) => "- " + item).join("\n");
}

async function existingBatchSlugs() {
  const rows = await db.auditLog.findMany({ where: { action: { in: ["editorial.first_draft_batch.created", "editorial.fifty_draft_batch.created"] } }, select: { metadata: true }, take: 1000, orderBy: { createdAt: "desc" } });
  return new Set(rows.map((row) => row.metadata).filter((metadata) => isBatchMetadata(metadata, previousBatchIds)).map((metadata) => String((metadata as Record<string, unknown>).slug)));
}

async function findExistingDraft(slug: string) {
  const rows = await db.auditLog.findMany({ where: { action: "editorial.fifty_draft_batch.created" }, select: { metadata: true }, take: 500, orderBy: { createdAt: "desc" } });
  return rows.some((row) => row.metadata && typeof row.metadata === "object" && !Array.isArray(row.metadata) && (row.metadata as Record<string, unknown>).batchId === batchId && (row.metadata as Record<string, unknown>).slug === slug);
}

async function snapshot() {
  const [items, revisions, links, approvals, publications, auditLogs, inReview] = await Promise.all([db.editorialItem.count(), db.editorialRevision.count(), db.editorialTargetLink.count(), db.editorialApproval.count(), db.editorialPublication.count(), db.auditLog.count(), db.editorialItem.count({ where: { workflowStatus: "IN_REVIEW" } })]);
  return { items, revisions, links, approvals, publications, auditLogs, inReview };
}

function diff(before: Awaited<ReturnType<typeof snapshot>>, after: Awaited<ReturnType<typeof snapshot>>) {
  return { items: after.items - before.items, revisions: after.revisions - before.revisions, links: after.links - before.links, approvals: after.approvals - before.approvals, publications: after.publications - before.publications, auditLogs: after.auditLogs - before.auditLogs, inReview: after.inReview - before.inReview };
}

function distribution(items: Draft[]) {
  return items.reduce<Record<string, number>>((acc, item) => { acc[item.family] = (acc[item.family] ?? 0) + 1; return acc; }, {});
}

function citySummary(items: Draft[]) {
  return topCounts(items.map((item) => item.city).filter((item): item is string => Boolean(item)));
}

function serviceSummary(items: Draft[]) {
  return topCounts(items.map((item) => item.service ?? item.relatedServices[0]).filter(Boolean));
}

function topCounts(values: string[]) {
  const counts = values.reduce<Record<string, number>>((acc, value) => { acc[value] = (acc[value] ?? 0) + 1; return acc; }, {});
  return Object.entries(counts).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "tr")).slice(0, 12);
}

function routeSlug(serviceSlug: string) {
  const special: Record<string, string> = { "bosanma-davalari": "bosanma-davasi", "ise-iade": "ise-iade-davasi", "tapu-iptal-ve-tescil": "tapu-iptal-ve-tescil-davasi", "tahliye-davalari": "tahliye-davasi" };
  return special[serviceSlug] ?? serviceSlug;
}

function relatedFor(service: string) {
  if (service.includes("Boşanma") || service.includes("Velayet") || service.includes("Nafaka")) return ["Aile Hukuku", "Velayet", "Nafaka"];
  if (service.includes("Miras") || service.includes("Vasiyet") || service.includes("Muris")) return ["Miras Hukuku", "Muris Muvazaası", "Ortaklığın Giderilmesi"];
  if (service.includes("İş") || service.includes("Kıdem") || service.includes("Mesai")) return ["İş Hukuku", "İşe İade", "Kıdem Tazminatı"];
  if (service.includes("İcra") || service.includes("Haciz")) return ["İcra ve İflas Hukuku", "İcra Takibine İtiraz", "Menfi Tespit"];
  if (service.includes("Kira") || service.includes("Tahliye")) return ["Kira Hukuku", "Tahliye Davaları", "Kira Tespit Davası"];
  if (service.includes("Ceza") || service.includes("Hakaret") || service.includes("Tehdit")) return ["Ceza Hukuku", "İfade ve Sorgu Süreci", "Tutuklama ve İtiraz"];
  return [service, "Arabuluculuk", "Sözleşmeler Hukuku"];
}

function intentForService(service: string) {
  if (service.includes("Boşanma")) return "Boşanma dosyalarında taraf beyanları, çocukla kişisel ilişki, mal rejimi ve nafaka ihtimali birbirinden ayrılmalıdır.";
  if (service.includes("İş") || service.includes("Kıdem") || service.includes("Mesai")) return "İş hukuku dosyalarında fesih bildirimi, bordro, SGK kaydı, tanık ve ödeme belgeleri birlikte kontrol edilmelidir.";
  if (service.includes("Miras") || service.includes("Muris") || service.includes("Vasiyet")) return "Miras dosyalarında nüfus kayıtları, tapu hareketleri, tereke bilgisi ve işlem tarihleri özenle ayrıştırılmalıdır.";
  if (service.includes("İcra") || service.includes("Haciz")) return "İcra işlemlerinde takip türü, ödeme emri, tebliğ tarihi ve itiraz yolu ayrı ayrı değerlendirilmelidir.";
  if (service.includes("Kira") || service.includes("Tahliye")) return "Kira uyuşmazlıklarında sözleşme, ödeme düzeni, ihtar ve ihtiyaç iddiası gibi başlıklar belgeyle desteklenmelidir.";
  if (service.includes("Ceza") || service.includes("Hakaret") || service.includes("Tehdit") || service.includes("Yaralama")) return "Ceza dosyalarında ifade içeriği, delil toplama süreci, şikayet durumu ve kişisel veri riski dikkatle ele alınmalıdır.";
  return service + " bakımından olayın hukuki niteliği, belge düzeni ve başvuru şartları birlikte değerlendirilmelidir.";
}

function hash(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

function isBatchMetadata(metadata: unknown, allowedBatchIds: string[]) {
  return Boolean(metadata && typeof metadata === "object" && !Array.isArray(metadata) && allowedBatchIds.includes(String((metadata as Record<string, unknown>).batchId)));
}

main().finally(async () => db.$disconnect());
