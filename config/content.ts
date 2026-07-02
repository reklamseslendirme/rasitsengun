import { slugify } from "@/config/slugify";

export type ArticleSeed = {
  title: string;
  slug: string;
  excerpt: string;
  content: string;
  category: string;
  isPublished: boolean;
};

export type FaqSeed = {
  question: string;
  answer: string;
  category: string;
  order: number;
};

export type GlossarySeed = {
  term: string;
  slug: string;
  definition: string;
};

export type CalculatorSeed = {
  title: string;
  slug: string;
  category: string;
  description: string;
  seoTitle?: string;
  seoDescription?: string;
  disclaimer?: string;
  formulaVersion?: string;
  isPublished?: boolean;
  fields: Array<{ name: string; label: string; type: "number" | "date" | "text" | "select" | "checkbox" | "month" }>;
};

export const articles: ArticleSeed[] = [
  {
    title: "Hukuki Ön Görüşmeye Hazırlık İçin Genel Notlar",
    slug: "hukuki-on-gorusmeye-hazirlik",
    excerpt:
      "Ön görüşme öncesinde olay tarihleri, belgeler ve temel taleplerin düzenlenmesi süreci daha verimli hale getirir.",
    content:
      "Hukuki ön görüşme, dosyanın ilk çerçevesinin anlaşılması için önemlidir. Olayların kronolojik sıralaması, tebligat veya resmi belge tarihleri, taraf bilgileri ve talep edilen sonucun açıkça belirtilmesi değerlendirmeye yardımcı olur. Bu içerik genel bilgilendirme niteliğindedir.",
    category: "Genel Bilgilendirme",
    isPublished: true
  },
  {
    title: "Tebligat Geldiğinde İlk Kontrol Edilecek Başlıklar",
    slug: "tebligat-geldiginde-ilk-kontrol",
    excerpt:
      "Tebligat tarihi, süreler, gönderen kurum ve belgenin konusu ilk aşamada dikkatle kontrol edilmelidir.",
    content:
      "Tebligatlarda süre hesabı dosyanın türüne göre değişebilir. Bu nedenle tebliğ tarihi, belge türü, kurum bilgisi ve itiraz veya cevap süresi olabilecek alanlar not edilmelidir. Somut değerlendirme için avukat incelemesi gerekir.",
    category: "Süreler",
    isPublished: true
  },
  {
    title: "Belge Yüklerken KVKK Açısından Dikkat Edilmesi Gerekenler",
    slug: "belge-yuklerken-kvkk",
    excerpt:
      "Yalnızca gerekli belgelerin paylaşılması, özel nitelikli verilerin farkında olunması ve açık rıza süreçleri önemlidir.",
    content:
      "Belge paylaşımında kişisel veri içeren alanlar dikkatle değerlendirilmelidir. Gereksiz belge ve özel nitelikli veri paylaşımından kaçınılmalı, yükleme öncesinde KVKK aydınlatması okunmalı ve açık rıza tercihleri bilinçli şekilde verilmelidir.",
    category: "KVKK",
    isPublished: true
  }
];

export const faqs: FaqSeed[] = [
  {
    question: "Bu platform üzerinden hukuki tavsiye veriliyor mu?",
    answer:
      "Hayır. Platform bilgilendirme, ön hazırlık ve randevu talebi amacıyla kullanılır. Hukuki değerlendirme için avukat incelemesi gerekir.",
    category: "Genel",
    order: 1
  },
  {
    question: "Ön görüşme formu doldurmak avukat-müvekkil ilişkisi kurar mı?",
    answer:
      "Hayır. Avukat-müvekkil ilişkisi, avukatın dosyayı kabulü ve gerekli süreçlerin tamamlanmasıyla kurulur.",
    category: "Genel",
    order: 2
  },
  {
    question: "Belge yüklemek zorunlu mu?",
    answer:
      "Hayır. Belge yükleme isteğe bağlıdır. Yalnızca değerlendirme için gerekli olduğunu düşündüğünüz belgeleri paylaşmanız önerilir.",
    category: "Belgeler",
    order: 3
  },
  {
    question: "AI asistanın cevapları bağlayıcı mıdır?",
    answer:
      "Hayır. AI asistan yalnızca ön bilgilendirme ve dosya özeti hazırlığı için tasarlanmıştır; hukuki tavsiye vermez.",
    category: "AI",
    order: 4
  }
];

const glossaryTerms = [
  ["Tebligat", "Yetkili makamlarca yapılan resmi bildirim işlemi."],
  ["Dava Dilekçesi", "Davacının talep ve dayanaklarını mahkemeye sunduğu temel başvuru belgesi."],
  ["İcra Takibi", "Alacağın tahsili için icra dairesi nezdinde yürütülen takip süreci."],
  ["İhtiyati Tedbir", "Yargılama sonuçlanmadan önce hakkın korunması amacıyla istenebilen geçici hukuki koruma."],
  ["Arabuluculuk", "Tarafların uyuşmazlığı tarafsız üçüncü kişi yardımıyla çözmeye çalıştığı süreç."],
  ["Vekaletname", "Avukatın müvekkil adına işlem yapabilmesi için düzenlenen yetki belgesi."]
] as const;

export const glossary: GlossarySeed[] = glossaryTerms.map(([term, definition]) => ({
  term,
  slug: slugify(term),
  definition
}));

export const calculators: CalculatorSeed[] = [
  {
    title: "Kıdem Tazminatı Hesaplama",
    slug: "kidem-tazminati-hesaplama",
    category: "İş Hukuku",
    description: "İşe giriş, çıkış tarihi ve düzenli ücret kalemleriyle yaklaşık kıdem tazminatı ön hesabı.",
    seoTitle: "Kıdem Tazminatı Hesaplama | Yaklaşık Net Kıdem",
    seoDescription: "İşe giriş tarihi, çıkış tarihi, brüt maaş ve yan haklarla yaklaşık kıdem tazminatı hesabı yapın.",
    formulaVersion: "kidem-v1",
    isPublished: true,
    fields: [
      { name: "startDate", label: "İşe giriş tarihi", type: "date" },
      { name: "endDate", label: "İşten çıkış tarihi", type: "date" },
      { name: "grossSalary", label: "Brüt maaş", type: "number" },
      { name: "mealAllowance", label: "Yemek yardımı", type: "number" },
      { name: "transportAllowance", label: "Yol yardımı", type: "number" },
      { name: "regularBonus", label: "Düzenli prim", type: "number" },
      { name: "terminationReason", label: "Çıkış nedeni", type: "select" }
    ]
  },
  {
    title: "İhbar Tazminatı Hesaplama",
    slug: "ihbar-tazminati-hesaplama",
    category: "İş Hukuku",
    description: "Çalışma süresi ve brüt maaşa göre yaklaşık ihbar süresi ve tazminat tutarı.",
    seoTitle: "İhbar Tazminatı Hesaplama | İhbar Süresi ve Net Tutar",
    seoDescription: "İşe giriş, çıkış tarihi ve brüt maaş bilgisiyle yaklaşık ihbar tazminatı hesabı yapın.",
    formulaVersion: "ihbar-v1",
    isPublished: true,
    fields: [
      { name: "startDate", label: "İşe giriş tarihi", type: "date" },
      { name: "endDate", label: "İşten çıkış tarihi", type: "date" },
      { name: "grossSalary", label: "Brüt maaş", type: "number" },
      { name: "noticeGiven", label: "İşveren ihbar verdi mi?", type: "select" },
      { name: "leavingParty", label: "Ayrılış şekli", type: "select" }
    ]
  },
  {
    title: "İcra İtiraz Süresi Kontrolü",
    slug: "icra-itiraz-suresi-kontrolu",
    category: "İcra ve İflas Hukuku",
    description: "Tebliğ tarihi girilerek süre riski açısından ön kontrol.",
    seoTitle: "İcra İtiraz Süresi Hesaplama",
    seoDescription: "İcra takibinde tebliğ tarihine göre yaklaşık itiraz son gününü ve süre riskini kontrol edin.",
    formulaVersion: "sure-v1",
    isPublished: true,
    fields: [{ name: "notificationDate", label: "Tebliğ tarihi", type: "date" }]
  },
  {
    title: "Tebligat Süre Kontrolü",
    slug: "tebligat-sure-kontrolu",
    category: "Süreler",
    description: "Tebligat tarihine, işlem türüne ve süre gününe göre yaklaşık son gün kontrolü.",
    seoTitle: "Tebligat ve İtiraz Süresi Hesaplama",
    seoDescription: "Tebliğ tarihi ve işlem türüne göre son gün, hafta sonu/resmi tatil ve aciliyet uyarısını hesaplayın.",
    formulaVersion: "sure-v1",
    isPublished: true,
    fields: [
      { name: "notificationDate", label: "Tebliğ tarihi", type: "date" },
      { name: "processType", label: "İşlem türü", type: "select" },
      { name: "overrideDays", label: "Süre günü manuel override", type: "number" }
    ]
  },
  {
    title: "Trafik Kazası Tazminat Ön Değerlendirme",
    slug: "trafik-kazasi-tazminat-on-degerlendirme",
    category: "Trafik Kazaları ve Tazminat",
    description: "Kaza tarihi ve temel bilgilerle ön değerlendirme notu oluşturur.",
    formulaVersion: "placeholder-v1",
    isPublished: true,
    fields: [
      { name: "accidentDate", label: "Kaza tarihi", type: "date" },
      { name: "damageAmount", label: "Yaklaşık zarar", type: "number" }
    ]
  },
  {
    title: "Kira Tahliye Süreç Kontrolü",
    slug: "kira-tahliye-surec-kontrolu",
    category: "Kira ve Gayrimenkul Hukuku",
    description: "Kira ilişkisindeki tarih ve ihtar bilgilerine göre genel süreç kontrolü.",
    formulaVersion: "placeholder-v1",
    isPublished: true,
    fields: [
      { name: "leaseStart", label: "Kira başlangıcı", type: "date" },
      { name: "noticeDate", label: "İhtar tarihi", type: "date" }
    ]
  },
  {
    title: "Kira Artış Oranı Hesaplama",
    slug: "kira-artis-orani-hesaplama",
    category: "Kira ve Gayrimenkul Hukuku",
    description: "Mevcut kira ve TÜFE oranıyla yaklaşık yeni kira ve fark tutarını hesaplar.",
    seoTitle: "Kira Artış Oranı Hesaplama | Yeni Kira Tutarı",
    seoDescription: "Mevcut kira, artış ayı, TÜFE oranı ve konut/işyeri türüne göre yaklaşık kira artışını hesaplayın.",
    formulaVersion: "kira-artis-v1",
    isPublished: true,
    fields: [
      { name: "currentRent", label: "Mevcut kira", type: "number" },
      { name: "increaseMonth", label: "Artış ayı", type: "month" },
      { name: "tufeRate", label: "TÜFE oranı", type: "number" },
      { name: "rentalType", label: "Konut / işyeri", type: "select" }
    ]
  },
  {
    title: "Miras Payı Ön Hesaplama",
    slug: "miras-payi-on-hesaplama",
    category: "Miras Hukuku",
    description: "Eş, çocuk, anne-baba ve kardeş bilgisine göre yaklaşık yasal miras payı farkındalığı sağlar.",
    seoTitle: "Miras Payı Hesaplama | Yasal Mirasçı Ön Hesaplama",
    seoDescription: "Eş, çocuk, anne, baba ve kardeş bilgileriyle yaklaşık miras payı ön hesabı yapın.",
    formulaVersion: "miras-v1",
    isPublished: true,
    fields: [
      { name: "hasSpouse", label: "Eş var mı?", type: "select" },
      { name: "childrenCount", label: "Çocuk sayısı", type: "number" },
      { name: "motherAlive", label: "Anne sağ mı?", type: "select" },
      { name: "fatherAlive", label: "Baba sağ mı?", type: "select" },
      { name: "siblingsCount", label: "Kardeş sayısı", type: "number" },
      { name: "estateValue", label: "Yaklaşık malvarlığı değeri", type: "number" }
    ]
  },
  {
    title: "Dava Masrafı Ön Bilgilendirme",
    slug: "dava-masrafi-on-bilgilendirme",
    category: "Genel",
    description: "Dava türüne göre masraf kalemleri hakkında genel bilgilendirme.",
    formulaVersion: "placeholder-v1",
    isPublished: true,
    fields: [{ name: "caseType", label: "Dava türü", type: "text" }]
  }
];

export const pageMetas = [
  { path: "/", title: "Hukuki Bilgilendirme ve Randevu", description: "Ön görüşme, randevu ve hukuki bilgilendirme platformu." },
  { path: "/hakkimizda", title: "Hakkımızda", description: "Avukatlık hizmetlerine ilişkin genel yaklaşım ve platform bilgisi." },
  { path: "/kvkk", title: "KVKK Aydınlatma Metni", description: "Kişisel verilerin işlenmesine ilişkin bilgilendirme." },
  { path: "/ai-asistan", title: "AI Asistan Bilgilendirmesi", description: "AI destekli ön görüşme asistanının kapsamı ve sınırları." }
];
