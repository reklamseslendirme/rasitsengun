import "server-only";

export type DraftRiskReport = {
  seoRiskNotes: string[];
  legalRiskNotes: string[];
};

const advertisingRiskPatterns = [
  /en iyi avukat/i,
  /garanti/i,
  /kesin kazan/i,
  /sonu[cç] garantisi/i,
  /%100/i,
  /mutlaka kazan/i,
  /rakipsiz/i
];

const legalAdviceRiskPatterns = [
  /dava a[cç][ıi]n/i,
  /itiraz edin/i,
  /hemen ba[sş]vurun/i,
  /kesinlikle/i,
  /yapmal[ıi]s[ıi]n[ıi]z/i,
  /etmelisiniz/i
];

export function analyzeContentDraft(input: {
  title?: string | null;
  summary?: string | null;
  content?: string | null;
  faq?: Array<{ question: string; answer: string }>;
}) {
  const text = [input.title, input.summary, input.content, ...(input.faq ?? []).flatMap((item) => [item.question, item.answer])]
    .filter(Boolean)
    .join(" ");
  const wordCount = countWords(input.content ?? "");
  const summaryWords = countWords(input.summary ?? "");
  const seoRiskNotes: string[] = [];
  const legalRiskNotes: string[] = [];

  if (wordCount < 250) {
    seoRiskNotes.push("Ana içerik kısa görünüyor; yayın öncesi özgün yerel bağlam, süreç ve belge bölümleri genişletilmeli.");
  }
  if (!input.faq?.length) {
    seoRiskNotes.push("FAQ bulunmuyor; AEO/FAQ schema için en az 2-3 soru önerilir.");
  }
  if (summaryWords < 40 || summaryWords > 80) {
    seoRiskNotes.push("Kısa Cevap bloğu 40-80 kelime aralığında değil.");
  }
  if (isNearDuplicate(input.content ?? "")) {
    seoRiskNotes.push("Tekrarlı cümle yapısı tespit edildi; duplicate/near duplicate riski editör tarafından kontrol edilmeli.");
  }
  if (!input.summary?.toLocaleLowerCase("tr-TR").includes("hukuki tavsiye")) {
    legalRiskNotes.push("Kısa Cevap bloğunda hukuki tavsiye olmadığına dair güvenli ton editör tarafından kontrol edilmeli.");
  }
  if (advertisingRiskPatterns.some((pattern) => pattern.test(text))) {
    legalRiskNotes.push("Reklam yasağına veya sonuç garantisine aykırı olabilecek ifade tespit edildi.");
  }
  if (legalAdviceRiskPatterns.some((pattern) => pattern.test(text))) {
    legalRiskNotes.push("Hukuki tavsiye veya kesin yönlendirme gibi algılanabilecek ifade tespit edildi.");
  }
  if (!/belge|delil|tarih|s[üu]re/i.test(text)) {
    legalRiskNotes.push("Belge, delil veya süre bağlamı zayıf; hukuki güvenlik açısından somut dosya incelemesi uyarısı güçlendirilmeli.");
  }

  if (!seoRiskNotes.length) seoRiskNotes.push("Otomatik SEO kontrolünde kritik risk bulunmadı; yine de editör incelemesi zorunludur.");
  if (!legalRiskNotes.length) legalRiskNotes.push("Otomatik hukuki risk kontrolünde kritik ifade bulunmadı; avukat onayı zorunludur.");

  return { seoRiskNotes, legalRiskNotes };
}

function countWords(value: string) {
  return value.trim().split(/\s+/).filter(Boolean).length;
}

function isNearDuplicate(value: string) {
  const sentences = value
    .split(/[.!?]\s+/)
    .map((item) => item.trim().toLocaleLowerCase("tr-TR"))
    .filter((item) => item.length > 20);
  return new Set(sentences).size < sentences.length;
}
