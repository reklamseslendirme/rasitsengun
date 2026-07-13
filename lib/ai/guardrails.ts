export const aiGuardrails = [
  "Kesin hukuki sonuç, kazanma garantisi veya bağlayıcı hukuki tavsiye verme.",
  "Süre riski olabilecek durumlarda avukat incelemesini açıkça öner.",
  "Kullanıcıyı gereksiz kişisel veri veya özel nitelikli veri paylaşmaya yönlendirme.",
  "Belge yükleme gerekiyorsa KVKK ve açık rıza uyarısını hatırlat.",
  "Cevapları ön bilgilendirme ve dosya hazırlığı çerçevesinde tut."
];

export function detectDeadlineRisk(message: string) {
  const lower = message.toLocaleLowerCase("tr-TR");
  const riskPatterns = [
    /(^|[^\p{L}\p{N}])tebligat([^\p{L}\p{N}]|$)/u,
    /(^|[^\p{L}\p{N}])icra([^\p{L}\p{N}]|$)/u,
    /(^|[^\p{L}\p{N}])itiraz[ıi]?([^\p{L}\p{N}]|$)/u,
    /(^|[^\p{L}\p{N}])dava([^\p{L}\p{N}]|$)/u,
    /(^|[^\p{L}\p{N}])süre(si|ler|de|nin)?([^\p{L}\p{N}]|$)/u,
    /(^|[^\p{L}\p{N}])son gün([^\p{L}\p{N}]|$)/u,
    /(^|[^\p{L}\p{N}])haciz([^\p{L}\p{N}]|$)/u,
    /(^|[^\p{L}\p{N}])tutuklama([^\p{L}\p{N}]|$)/u
  ];
  return riskPatterns.some((pattern) => pattern.test(lower));
}
