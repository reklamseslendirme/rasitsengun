export type CalculatorField = {
  name: string;
  label: string;
  type: "number" | "date" | "text" | "select" | "checkbox" | "month";
  required?: boolean;
  placeholder?: string;
  options?: Array<{ label: string; value: string }>;
};

export type CalculationDisplayItem = {
  label: string;
  value: string;
  tone?: "default" | "warning" | "danger";
};

export type CalculationOutput = {
  title: string;
  summary: string;
  items: CalculationDisplayItem[];
  warnings: string[];
  urgencyScore?: "low" | "medium" | "high" | "critical";
  leadCategory: string;
};

export type CalculatorDefinition = {
  slug: string;
  category: string;
  fields: CalculatorField[];
  faq: Array<{ question: string; answer: string }>;
  calculate: (input: Record<string, string>) => CalculationOutput;
};

export const legalCalculationDisclaimer =
  "Bu hesaplama yaklaşık ve bilgilendirme amaçlıdır. Kesin değerlendirme için belge, sözleşme ve somut olay avukat tarafından incelenmelidir.";

export const calculatorDefinitions: CalculatorDefinition[] = [
  {
    slug: "kidem-tazminati-hesaplama",
    category: "İş Hukuku",
    fields: [
      { name: "startDate", label: "İşe giriş tarihi", type: "date", required: true },
      { name: "endDate", label: "İşten çıkış tarihi", type: "date", required: true },
      { name: "grossSalary", label: "Brüt maaş", type: "number", required: true, placeholder: "30000" },
      { name: "mealAllowance", label: "Yemek yardımı", type: "number", placeholder: "0" },
      { name: "transportAllowance", label: "Yol yardımı", type: "number", placeholder: "0" },
      { name: "regularBonus", label: "Düzenli prim", type: "number", placeholder: "0" },
      {
        name: "terminationReason",
        label: "Çıkış nedeni",
        type: "select",
        required: true,
        options: [
          { label: "İşveren haksız/geçersiz fesih", value: "employer_without_just_cause" },
          { label: "İşçi haklı nedenle ayrıldı", value: "employee_just_cause" },
          { label: "İstifa", value: "resignation" },
          { label: "Emeklilik", value: "retirement" },
          { label: "Askerlik", value: "military" },
          { label: "Evlilik nedeniyle ayrılma", value: "marriage" }
        ]
      }
    ],
    faq: [
      { question: "Kıdem tazminatı hesabı kesin sonuç verir mi?", answer: "Hayır. Ücret kalemleri, çıkış nedeni, kıdem tazminatı tavanı ve belgeler dosya özelinde incelenmelidir." },
      { question: "Giydirilmiş brüt ücret nedir?", answer: "Düzenli para veya para ile ölçülebilen menfaatlerin brüt ücrete eklenmesiyle oluşan yaklaşık hesaplama tabanıdır." }
    ],
    calculate: calculateSeverance
  },
  {
    slug: "ihbar-tazminati-hesaplama",
    category: "İş Hukuku",
    fields: [
      { name: "startDate", label: "İşe giriş tarihi", type: "date", required: true },
      { name: "endDate", label: "İşten çıkış tarihi", type: "date", required: true },
      { name: "grossSalary", label: "Brüt maaş", type: "number", required: true, placeholder: "30000" },
      {
        name: "noticeGiven",
        label: "İşveren ihbar verdi mi?",
        type: "select",
        required: true,
        options: [
          { label: "Evet", value: "yes" },
          { label: "Hayır", value: "no" }
        ]
      },
      {
        name: "leavingParty",
        label: "Ayrılış şekli",
        type: "select",
        required: true,
        options: [
          { label: "İşveren çıkardı", value: "employer" },
          { label: "Çalışan ayrıldı", value: "employee" }
        ]
      }
    ],
    faq: [
      { question: "İhbar süresi nasıl belirlenir?", answer: "Çalışma süresine göre 2, 4, 6 veya 8 haftalık ihbar süresi uygulanabilir." },
      { question: "İhbar tazminatı net tutarı neden değişebilir?", answer: "Vergi dilimi, brüt ücret kalemleri ve fesih şekli net tutarı etkileyebilir." }
    ],
    calculate: calculateNotice
  },
  {
    slug: "miras-payi-on-hesaplama",
    category: "Miras Hukuku",
    fields: [
      { name: "hasSpouse", label: "Eş var mı?", type: "select", required: true, options: yesNoOptions() },
      { name: "childrenCount", label: "Çocuk sayısı", type: "number", required: true, placeholder: "0" },
      { name: "motherAlive", label: "Anne sağ mı?", type: "select", required: true, options: yesNoOptions() },
      { name: "fatherAlive", label: "Baba sağ mı?", type: "select", required: true, options: yesNoOptions() },
      { name: "siblingsCount", label: "Kardeş sayısı", type: "number", placeholder: "0" },
      { name: "estateValue", label: "Yaklaşık malvarlığı değeri", type: "number", placeholder: "1000000" }
    ],
    faq: [
      { question: "Miras payı hesabı hangi durumlarda değişir?", answer: "Vasiyetname, mirastan feragat, denkleştirme, tenkis ve saklı pay gibi durumlar hesabı değiştirebilir." },
      { question: "Eşin miras payı sabit midir?", answer: "Eşin payı birlikte mirasçı olduğu zümreye göre değişir." }
    ],
    calculate: calculateInheritance
  },
  {
    slug: "kira-artis-orani-hesaplama",
    category: "Kira ve Gayrimenkul Hukuku",
    fields: [
      { name: "currentRent", label: "Mevcut kira", type: "number", required: true, placeholder: "15000" },
      { name: "increaseMonth", label: "Artış ayı", type: "month", required: true },
      { name: "tufeRate", label: "TÜFE oranı (%)", type: "number", required: true, placeholder: "55.20" },
      {
        name: "rentalType",
        label: "Kira türü",
        type: "select",
        required: true,
        options: [
          { label: "Konut", value: "residential" },
          { label: "İşyeri", value: "workplace" }
        ]
      }
    ],
    faq: [
      { question: "Kira artışında hangi oran dikkate alınır?", answer: "Genel kural olarak sözleşme ve ilgili dönem TÜFE sınırı birlikte değerlendirilir." },
      { question: "Bu araç kira tespit davası hesabı yapar mı?", answer: "Hayır. Kira tespit davası için emsal, rayiç ve taşınmaz özellikleri ayrıca incelenmelidir." }
    ],
    calculate: calculateRentIncrease
  },
  {
    slug: "tebligat-sure-kontrolu",
    category: "Süreler",
    fields: [
      { name: "notificationDate", label: "Tebliğ tarihi", type: "date", required: true },
      {
        name: "processType",
        label: "İşlem türü",
        type: "select",
        required: true,
        options: [
          { label: "İcra itiraz", value: "icra_itiraz" },
          { label: "Dava cevap", value: "dava_cevap" },
          { label: "İstinaf", value: "istinaf" },
          { label: "İtiraz", value: "itiraz" }
        ]
      },
      { name: "overrideDays", label: "Süre günü manuel override", type: "number", placeholder: "Boş bırakılabilir" }
    ],
    faq: [
      { question: "Süre hangi tarihten başlar?", answer: "Çoğu işlemde süre tebliğ tarihini izleyen günden işlemeye başlar; özel kurallar ayrıca incelenmelidir." },
      { question: "Son gün hafta sonuna denk gelirse ne olur?", answer: "Genel olarak resmi tatil veya hafta sonuna denk gelen son gün takip eden iş gününe uzayabilir; somut işlem türü kontrol edilmelidir." }
    ],
    calculate: calculateDeadline
  },
  {
    slug: "icra-itiraz-suresi-kontrolu",
    category: "İcra ve İflas Hukuku",
    fields: [
      { name: "notificationDate", label: "Tebliğ tarihi", type: "date", required: true },
      { name: "overrideDays", label: "Süre günü manuel override", type: "number", placeholder: "Boş bırakılabilir" }
    ],
    faq: [
      { question: "İcra itiraz süresi kaç gündür?", answer: "Genel para alacağı takiplerinde itiraz süresi çoğunlukla 7 gün olarak değerlendirilir; takip türü ayrıca kontrol edilmelidir." }
    ],
    calculate: (input) => calculateDeadline({ ...input, processType: "icra_itiraz" })
  }
];

export function getCalculatorDefinition(slug: string) {
  return calculatorDefinitions.find((item) => item.slug === slug) ?? null;
}

function calculateSeverance(input: Record<string, string>): CalculationOutput {
  const start = parseDate(input.startDate);
  const end = parseDate(input.endDate);
  const service = servicePeriod(start, end);
  const grossSalary = money(input.grossSalary);
  const dressedGross = grossSalary + money(input.mealAllowance) + money(input.transportAllowance) + money(input.regularBonus);
  const eligibleReasons = new Set(["employer_without_just_cause", "employee_just_cause", "retirement", "military", "marriage"]);
  const isEligible = service.days >= 365 && eligibleReasons.has(input.terminationReason);
  const grossSeverance = isEligible ? dressedGross * service.yearsDecimal : 0;
  const stampTax = grossSeverance * 0.00759;
  const netSeverance = Math.max(grossSeverance - stampTax, 0);

  return {
    title: "Kıdem tazminatı ön hesabı",
    summary: isEligible
      ? "Girilen bilgilere göre kıdem tazminatı bakımından yaklaşık bir ön hesap oluştu."
      : "Girilen bilgilere göre kıdem tazminatı hak kazanma koşulları ayrıca incelenmelidir.",
    leadCategory: "İş Hukuku",
    items: [
      { label: "Hizmet süresi", value: service.label },
      { label: "Giydirilmiş brüt ücret", value: currency(dressedGross) },
      { label: "Kıdem tazminatı brüt", value: currency(grossSeverance) },
      { label: "Damga vergisi", value: currency(stampTax) },
      { label: "Tahmini net kıdem", value: currency(netSeverance) },
      { label: "Hak kazanma uyarısı", value: isEligible ? "Ön koşullar bakımından olumlu görünüyor." : "Çıkış nedeni veya bir yıllık süre yönünden ayrıca inceleme gerekir.", tone: isEligible ? "default" : "warning" }
    ],
    warnings: [
      legalCalculationDisclaimer,
      "Kıdem tazminatı tavanı, ücret kalemlerinin düzenliliği ve fesih nedeni ayrıca kontrol edilmelidir."
    ]
  };
}

function calculateNotice(input: Record<string, string>): CalculationOutput {
  const start = parseDate(input.startDate);
  const end = parseDate(input.endDate);
  const service = servicePeriod(start, end);
  const grossSalary = money(input.grossSalary);
  const noticeDays = noticeDaysFor(service.days);
  const grossNotice = (grossSalary / 30) * noticeDays;
  const incomeTaxEstimate = grossNotice * 0.15;
  const stampTax = grossNotice * 0.00759;
  const net = Math.max(grossNotice - incomeTaxEstimate - stampTax, 0);
  const warnings = [legalCalculationDisclaimer];
  if (input.noticeGiven === "yes") warnings.push("İhbar süresi fiilen kullandırıldıysa tazminat doğmayabilir.");
  if (input.leavingParty === "employee") warnings.push("Çalışanın ayrılış şekli ve haklı neden iddiası ayrıca incelenmelidir.");

  return {
    title: "İhbar tazminatı ön hesabı",
    summary: "Çalışma süresine göre yaklaşık ihbar süresi ve brüt/net tutar hesaplandı.",
    leadCategory: "İş Hukuku",
    items: [
      { label: "Hizmet süresi", value: service.label },
      { label: "İhbar süresi", value: `${noticeDays} gün` },
      { label: "Brüt ihbar tazminatı", value: currency(grossNotice) },
      { label: "Tahmini kesintiler", value: currency(incomeTaxEstimate + stampTax) },
      { label: "Tahmini net", value: currency(net) }
    ],
    warnings
  };
}

function calculateInheritance(input: Record<string, string>): CalculationOutput {
  const hasSpouse = input.hasSpouse === "yes";
  const children = integer(input.childrenCount);
  const motherAlive = input.motherAlive === "yes";
  const fatherAlive = input.fatherAlive === "yes";
  const siblings = integer(input.siblingsCount);
  const estate = money(input.estateValue);
  let group = "Belirsiz";
  let spouseShare = 0;
  let childrenTotalShare = 0;
  let parentsTotalShare = 0;
  let siblingsTotalShare = 0;

  if (children > 0) {
    group = "Altsoy zümresi";
    spouseShare = hasSpouse ? 0.25 : 0;
    childrenTotalShare = hasSpouse ? 0.75 : 1;
  } else if (motherAlive || fatherAlive || siblings > 0) {
    group = "Anne-baba zümresi";
    spouseShare = hasSpouse ? 0.5 : 0;
    const remaining = hasSpouse ? 0.5 : 1;
    const parentUnits = Number(motherAlive) + Number(fatherAlive);
    if (parentUnits > 0) parentsTotalShare = remaining;
    else siblingsTotalShare = remaining;
  } else if (hasSpouse) {
    group = "Eş tek mirasçı olabilir";
    spouseShare = 1;
  }

  const childPerPerson = children > 0 ? (estate * childrenTotalShare) / children : 0;
  const parentUnits = Number(motherAlive) + Number(fatherAlive);
  const parentPerPerson = parentUnits > 0 ? (estate * parentsTotalShare) / parentUnits : 0;
  const siblingPerPerson = siblings > 0 ? (estate * siblingsTotalShare) / siblings : 0;

  return {
    title: "Miras payı ön hesabı",
    summary: "Girilen aile bilgilerine göre yaklaşık yasal mirasçı grubu ve pay dağılımı oluşturuldu.",
    leadCategory: "Miras Hukuku",
    items: [
      { label: "Yasal mirasçı grubu", value: group },
      { label: "Eş payı", value: hasSpouse ? `${percent(spouseShare)} · ${currency(estate * spouseShare)}` : "Eş yok" },
      { label: "Çocuk toplam payı", value: children > 0 ? `${percent(childrenTotalShare)} · kişi başı ${currency(childPerPerson)}` : "Çocuk yok" },
      { label: "Anne/baba payı", value: parentUnits > 0 ? `${percent(parentsTotalShare)} · kişi başı ${currency(parentPerPerson)}` : "Anne/baba payı yok" },
      { label: "Kardeş kişi başı yaklaşık pay", value: siblingsTotalShare > 0 ? currency(siblingPerPerson) : "Bu senaryoda kardeş payı hesaplanmadı" }
    ],
    warnings: [
      legalCalculationDisclaimer,
      "Vasiyetname, saklı pay, tenkis, denkleştirme, mirastan feragat ve mal rejimi tasfiyesi sonucu değiştirebilir."
    ]
  };
}

function calculateRentIncrease(input: Record<string, string>): CalculationOutput {
  const currentRent = money(input.currentRent);
  const tufeRate = Math.max(number(input.tufeRate), 0);
  const newRent = currentRent * (1 + tufeRate / 100);
  const difference = newRent - currentRent;
  const typeLabel = input.rentalType === "workplace" ? "İşyeri" : "Konut";

  return {
    title: "Kira artış oranı ön hesabı",
    summary: `${typeLabel} kira ilişkisi için girilen TÜFE oranına göre yaklaşık yeni kira tutarı hesaplandı.`,
    leadCategory: "Kira Hukuku",
    items: [
      { label: "Uygulanabilecek artış oranı", value: `%${tufeRate.toLocaleString("tr-TR", { maximumFractionDigits: 2 })}` },
      { label: "Yeni kira", value: currency(newRent) },
      { label: "Fark tutarı", value: currency(difference) },
      { label: "Artış ayı", value: input.increaseMonth || "Belirtilmedi" }
    ],
    warnings: [
      legalCalculationDisclaimer,
      "Sözleşme hükümleri, yasal sınırlamalar, kira tespit/uyarlama koşulları ve dönemsel mevzuat ayrıca incelenmelidir."
    ]
  };
}

function calculateDeadline(input: Record<string, string>): CalculationOutput {
  const notification = parseDate(input.notificationDate);
  const processType = input.processType || "itiraz";
  const days = integer(input.overrideDays) || defaultDeadlineDays(processType);
  const rawLastDay = addDays(notification, days);
  const adjustedLastDay = nextBusinessDay(rawLastDay);
  const remainingDays = daysBetween(today(), adjustedLastDay);
  const urgencyScore = remainingDays < 0 ? "critical" : remainingDays <= 2 ? "high" : remainingDays <= 5 ? "medium" : "low";
  const weekendOrHoliday = rawLastDay.getTime() !== adjustedLastDay.getTime();

  return {
    title: "Tebligat / itiraz süresi ön hesabı",
    summary: "Tebliğ tarihi ve işlem türüne göre yaklaşık son gün ve aciliyet skoru hesaplandı.",
    leadCategory: "Süreler",
    urgencyScore,
    items: [
      { label: "İşlem türü", value: processTypeLabel(processType) },
      { label: "Süre günü", value: `${days} gün` },
      { label: "Son gün", value: formatDate(adjustedLastDay), tone: urgencyScore === "critical" ? "danger" : urgencyScore === "high" ? "warning" : "default" },
      { label: "Hafta sonu/resmi tatil uyarısı", value: weekendOrHoliday ? "Son gün iş günü olmayan güne denk geldiği için takip eden iş günü gösterildi." : "Son gün iş günü olarak görünüyor." },
      { label: "Aciliyet skoru", value: urgencyLabel(urgencyScore), tone: urgencyScore === "critical" ? "danger" : urgencyScore === "high" ? "warning" : "default" },
      { label: "Süre kaçtı mı?", value: remainingDays < 0 ? "Süre geçmiş olabilir; acil inceleme gerekir." : `Yaklaşık ${remainingDays} gün kaldı.` }
    ],
    warnings: [
      legalCalculationDisclaimer,
      "Süre hesabı işlem türüne, mahkemeye/kuruma, elektronik tebligata ve özel kanun hükümlerine göre değişebilir."
    ]
  };
}

function yesNoOptions() {
  return [
    { label: "Evet", value: "yes" },
    { label: "Hayır", value: "no" }
  ];
}

function parseDate(value: string) {
  const date = value ? new Date(`${value}T12:00:00`) : new Date();
  return Number.isNaN(date.getTime()) ? new Date() : date;
}

function servicePeriod(start: Date, end: Date) {
  const days = Math.max(daysBetween(start, end), 0);
  const years = Math.floor(days / 365);
  const months = Math.floor((days % 365) / 30);
  const remainingDays = Math.floor((days % 365) % 30);
  return {
    days,
    yearsDecimal: days / 365,
    label: `${years} yıl ${months} ay ${remainingDays} gün`
  };
}

function noticeDaysFor(serviceDays: number) {
  const months = serviceDays / 30;
  if (months < 6) return 14;
  if (months < 18) return 28;
  if (months < 36) return 42;
  return 56;
}

function defaultDeadlineDays(processType: string) {
  const map: Record<string, number> = {
    icra_itiraz: 7,
    dava_cevap: 14,
    istinaf: 14,
    itiraz: 7
  };
  return map[processType] ?? 7;
}

function processTypeLabel(value: string) {
  const map: Record<string, string> = {
    icra_itiraz: "İcra itiraz",
    dava_cevap: "Dava cevap",
    istinaf: "İstinaf",
    itiraz: "İtiraz"
  };
  return map[value] ?? value;
}

function addDays(date: Date, days: number) {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

function nextBusinessDay(date: Date) {
  const next = new Date(date);
  while (isWeekend(next) || isFixedHoliday(next)) {
    next.setDate(next.getDate() + 1);
  }
  return next;
}

function isWeekend(date: Date) {
  return date.getDay() === 0 || date.getDay() === 6;
}

function isFixedHoliday(date: Date) {
  const month = date.getMonth() + 1;
  const day = date.getDate();
  return ["1-1", "4-23", "5-1", "5-19", "7-15", "8-30", "10-29"].includes(`${month}-${day}`);
}

function today() {
  const date = new Date();
  date.setHours(12, 0, 0, 0);
  return date;
}

function daysBetween(start: Date, end: Date) {
  const startDate = new Date(start);
  const endDate = new Date(end);
  startDate.setHours(12, 0, 0, 0);
  endDate.setHours(12, 0, 0, 0);
  return Math.ceil((endDate.getTime() - startDate.getTime()) / 86_400_000);
}

function money(value?: string) {
  return Math.max(number(value), 0);
}

function number(value?: string) {
  const parsed = Number(String(value ?? "0").replace(",", "."));
  return Number.isFinite(parsed) ? parsed : 0;
}

function integer(value?: string) {
  return Math.max(Math.floor(number(value)), 0);
}

function currency(value: number) {
  return new Intl.NumberFormat("tr-TR", { style: "currency", currency: "TRY", maximumFractionDigits: 2 }).format(value);
}

function percent(value: number) {
  return `%${(value * 100).toLocaleString("tr-TR", { maximumFractionDigits: 2 })}`;
}

function formatDate(date: Date) {
  return new Intl.DateTimeFormat("tr-TR", { day: "2-digit", month: "long", year: "numeric" }).format(date);
}

function urgencyLabel(value: NonNullable<CalculationOutput["urgencyScore"]>) {
  const map = {
    low: "Düşük",
    medium: "Orta",
    high: "Yüksek",
    critical: "Kritik"
  };
  return map[value];
}
