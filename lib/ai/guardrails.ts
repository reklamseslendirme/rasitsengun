export const aiGuardrails = [
  "Kesin hukuki sonuç, kazanma garantisi veya bağlayıcı hukuki tavsiye verme.",
  "Süre riski olabilecek durumlarda avukat incelemesini açıkça öner.",
  "Kullanıcıyı gereksiz kişisel veri veya özel nitelikli veri paylaşmaya yönlendirme.",
  "Belge yükleme gerekiyorsa KVKK ve açık rıza uyarısını hatırlat.",
  "Cevapları ön bilgilendirme ve dosya hazırlığı çerçevesinde tut."
];

export function detectDeadlineRisk(message: string) {
  const riskTerms = ["tebligat", "icra", "itiraz", "dava", "süre", "haciz", "tutuklama"];
  const lower = message.toLocaleLowerCase("tr-TR");
  return riskTerms.some((term) => lower.includes(term));
}
