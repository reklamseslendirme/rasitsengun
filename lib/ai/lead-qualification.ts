import type { UrgencyLevel } from "@prisma/client";

export type LeadQualification = {
  caseType: string;
  urgencyLevel: UrgencyLevel;
  documentStatus: "none" | "partial" | "ready" | "unknown";
  hasDeadlineRisk: boolean;
  leadScore: "hot" | "medium" | "low";
  qualificationScore: number;
  nextQuestions: string[];
  reasons: string[];
};

const casePatterns: Array<[RegExp, string]> = [
  [/tapu|arazi|kadastro|tescil|gayrimenkul/i, "Tapu / Arazi Uyuşmazlığı"],
  [/boşanma|bosanma|nafaka|velayet|mal paylaş/i, "Aile Hukuku"],
  [/kıdem|ihbar|işe iade|isten|işten|mesai|maaş/i, "İş Hukuku"],
  [/miras|veraset|saklı pay|vasiyet|muris/i, "Miras Hukuku"],
  [/kira|tahliye|kiracı|ev sahibi/i, "Kira Hukuku"],
  [/icra|haciz|tebligat|itiraz/i, "İcra ve İflas Hukuku"],
  [/trafik|kaza|tazminat|iş kazası/i, "Tazminat Hukuku"],
  [/ceza|ifade|sorgu|tutuklama|şikayet/i, "Ceza Hukuku"]
];

export function qualifyLead(input: { category: string; message: string }): LeadQualification {
  const text = `${input.category} ${input.message}`.toLocaleLowerCase("tr-TR");
  const caseType = casePatterns.find(([pattern]) => pattern.test(text))?.[1] ?? input.category;
  const hasDeadlineRisk = /tebligat|süre|itiraz|duruşma|icra|haciz|çıkarıldım|işten|fesih|bugün|yarın|son gün|deadline/i.test(text);
  const hasDocuments = /belge|sözleşme|sozlesme|tutanak|tebligat|dilekçe|dekont|tapu|bordro|ihtar/i.test(text);
  const hasDate = /\b\d{1,2}[./-]\d{1,2}[./-]\d{2,4}\b|\b202\d\b|bugün|yarın|dün|geçen hafta|gecen hafta/i.test(text);
  const highIntent = /dava aç|randevu|avukat|başvur|başlat|itiraz|tazminat|tahliye|hak kaybı|ne yapmalıyım/i.test(text);

  let qualificationScore = 25;
  const reasons: string[] = [];
  if (hasDeadlineRisk) {
    qualificationScore += 30;
    reasons.push("Süre veya tebligat riski var.");
  }
  if (hasDocuments) {
    qualificationScore += 15;
    reasons.push("Belge veya evrak mevcut görünüyor.");
  }
  if (hasDate) {
    qualificationScore += 10;
    reasons.push("Olay tarihi veya zaman bilgisi var.");
  }
  if (highIntent) {
    qualificationScore += 20;
    reasons.push("Aksiyon niyeti yüksek.");
  }

  const urgencyLevel: UrgencyLevel = hasDeadlineRisk ? "HIGH" : highIntent ? "MEDIUM" : "LOW";
  const documentStatus = hasDocuments ? "partial" : "unknown";
  const leadScore = qualificationScore >= 70 ? "hot" : qualificationScore >= 45 ? "medium" : "low";

  return {
    caseType,
    urgencyLevel,
    documentStatus,
    hasDeadlineRisk,
    leadScore,
    qualificationScore: Math.min(100, qualificationScore),
    nextQuestions: nextQuestionsFor(caseType, hasDeadlineRisk, hasDocuments),
    reasons
  };
}

function nextQuestionsFor(caseType: string, hasDeadlineRisk: boolean, hasDocuments: boolean) {
  const questions = [
    "Olay veya tebligat tarihi nedir?",
    hasDocuments ? "Elinizdeki belgeler hangi türde?" : "Elinizde sözleşme, tebligat, tapu veya yazışma var mı?",
    "Karşı taraf kişi, şirket veya kamu kurumu mu?"
  ];

  if (caseType.includes("İş")) {
    questions.push("İşten çıkış bildirimi veya SGK çıkış kodu mevcut mu?");
    questions.push("Arabuluculuk başvurusu yapıldı mı?");
  } else if (caseType.includes("Tapu") || caseType.includes("Arazi")) {
    questions.push("Tapu kaydı, kroki veya kadastro tutanağı var mı?");
  } else if (caseType.includes("Kira")) {
    questions.push("Kira sözleşmesi ve ihtarname mevcut mu?");
  } else if (caseType.includes("Miras")) {
    questions.push("Veraset ilamı veya tapu bilgileri çıkarıldı mı?");
  }

  if (hasDeadlineRisk) questions.unshift("Tebligat size hangi tarihte ulaştı?");
  return questions.slice(0, 5);
}
