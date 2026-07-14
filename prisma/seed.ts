import bcrypt from "bcryptjs";
import { AppointmentStatus, AppointmentType, CanonicalMode, CaseStatus, IndexMode, PrismaClient, Role, SeoBlockType, SeoIssueSeverity } from "@prisma/client";
import { articles, calculators, faqs, glossary, pageMetas } from "../config/content";
import { serviceAreas } from "../config/service-areas";
import { siteConfig } from "../config/site";
import { slugify } from "../config/slugify";
import { turkeyCities } from "../config/turkey-cities";

const prisma = new PrismaClient();

const defaultAdminEmail = "admin@example.com";
const defaultAdminPassword = "ChangeMe!2026";
const stagingAdminEmail = "staging-admin@example.test";
const stagingAdminPassword = "StagingAdmin!2026-change";

function seedProfile() {
  return (process.env.SEED_PROFILE ?? "").trim().toLowerCase();
}

function deploymentEnvironment() {
  return process.env.VERCEL_ENV ?? process.env.APP_ENV ?? process.env.NODE_ENV ?? "development";
}

function isProductionSeed() {
  return deploymentEnvironment() === "production";
}

function isStagingSeed() {
  return seedProfile() === "staging";
}

function seedAdminCredentials() {
  const email = process.env.ADMIN_EMAIL ?? (isStagingSeed() ? stagingAdminEmail : defaultAdminEmail);
  const password = process.env.ADMIN_PASSWORD ?? (isStagingSeed() ? stagingAdminPassword : defaultAdminPassword);

  if (isProductionSeed()) {
    if (!process.env.ADMIN_EMAIL || !process.env.ADMIN_PASSWORD) {
      throw new Error("Production seed requires ADMIN_EMAIL and ADMIN_PASSWORD.");
    }
    if (email === defaultAdminEmail || password === defaultAdminPassword) {
      throw new Error("Production seed cannot use default admin@example.com / ChangeMe!2026 credentials.");
    }
    if (password.length < 12) {
      throw new Error("Production ADMIN_PASSWORD must be at least 12 characters.");
    }
  }

  if (isStagingSeed()) {
    if (!email.endsWith(".test")) {
      throw new Error("Staging seed ADMIN_EMAIL must use a reserved .test domain.");
    }
    if (password.length < 12) {
      throw new Error("Staging seed ADMIN_PASSWORD must be at least 12 characters.");
    }
  }

  return { email, password };
}

async function main() {
  const { email: adminEmail, password: adminPassword } = seedAdminCredentials();
  const passwordHash = await bcrypt.hash(adminPassword, 12);
  const shouldSeedDemoData = !isStagingSeed() && (process.env.SEED_DEMO_DATA === "true" || !isProductionSeed());

  const admin = await prisma.user.upsert({
    where: { email: adminEmail },
    update: {
      name: "Av. Raşit ŞENGÜN",
      role: Role.SUPER_ADMIN,
      passwordHash
    },
    create: {
      name: "Av. Raşit ŞENGÜN",
      email: adminEmail,
      role: Role.SUPER_ADMIN,
      passwordHash
    }
  });

  await prisma.lawyerProfile.upsert({
    where: { userId: admin.id },
    update: {
      title: "Avukat",
      bio:
        "Av. Raşit ŞENGÜN, hukuki süreçlere ilişkin ön bilgilendirme, randevu talebi ve dosya hazırlığı konularında ölçülü ve bilgilendirici bir hizmet yaklaşımı benimser.",
      barAssociation: siteConfig.barAssociation,
      specialties: ["Aile Hukuku", "İş Hukuku", "Kira Hukuku"],
      languages: ["Türkçe"],
      education: [siteConfig.education],
      consultationTypes: ["online", "phone", "office"],
      experienceYears: 1,
      licenseVerified: false,
      seoSlug: "avukat-rasit-sengun",
      isPublished: true
    },
    create: {
      userId: admin.id,
      title: "Avukat",
      bio:
        "Av. Raşit ŞENGÜN, hukuki süreçlere ilişkin ön bilgilendirme, randevu talebi ve dosya hazırlığı konularında ölçülü ve bilgilendirici bir hizmet yaklaşımı benimser.",
      barAssociation: siteConfig.barAssociation,
      specialties: ["Aile Hukuku", "İş Hukuku", "Kira Hukuku"],
      languages: ["Türkçe"],
      education: [siteConfig.education],
      consultationTypes: ["online", "phone", "office"],
      experienceYears: 1,
      licenseVerified: false,
      seoSlug: "avukat-rasit-sengun",
      isPublished: true
    }
  });

  const serviceRecords = new Map<string, { id: string; title: string; slug: string }>();
  for (const service of serviceAreas) {
    const record = await prisma.serviceArea.upsert({
      where: { slug: service.slug },
      update: service,
      create: service
    });
    serviceRecords.set(service.slug, record);
  }

  const cityRecords = new Map<string, { id: string; name: string; slug: string }>();
  for (const city of turkeyCities) {
    const citySlug = slugify(city.name);
    const record = await prisma.city.upsert({
      where: { slug: citySlug },
      update: {
        name: city.name,
        region: city.region,
        plateCode: city.plateCode,
        isActive: true,
        seoTitleTemplate: "{city} {service} | Hukuki Bilgilendirme",
        seoDescriptionTemplate: "{city} {service} süreci, gerekli belgeler, süre riski ve ön değerlendirme hakkında genel bilgilendirme.",
        introTemplate: "{city} için {service} konusunda olay tarihi, belge durumu ve süre riski birlikte değerlendirilmelidir.",
        localContext: city.localContext ?? `${city.name} ve çevresindeki hukuki süreçlerde olayın geçtiği yer, resmi belgeler ve süreler ön değerlendirme açısından birlikte incelenmelidir.`
      },
      create: {
        name: city.name,
        slug: citySlug,
        region: city.region,
        plateCode: city.plateCode,
        isActive: true,
        seoTitleTemplate: "{city} {service} | Hukuki Bilgilendirme",
        seoDescriptionTemplate: "{city} {service} süreci, gerekli belgeler, süre riski ve ön değerlendirme hakkında genel bilgilendirme.",
        introTemplate: "{city} için {service} konusunda olay tarihi, belge durumu ve süre riski birlikte değerlendirilmelidir.",
        localContext: city.localContext ?? `${city.name} ve çevresindeki hukuki süreçlerde olayın geçtiği yer, resmi belgeler ve süreler ön değerlendirme açısından birlikte incelenmelidir.`
      }
    });
    cityRecords.set(citySlug, record);
  }

  const requiredSections = ["summary", "process", "documents", "faq", "deadlines", "costs", "examples", "aiAnswer"];
  const schemaTypes = ["BreadcrumbList", "FAQPage", "LegalService", "WebPage"];
  for (const service of serviceRecords.values()) {
    await prisma.serviceSeoProfile.upsert({
      where: { serviceAreaId: service.id },
      update: {
        searchIntent: `${service.title} süreci, dava şartları, gerekli belgeler ve süre riski`,
        primaryKeyword: service.title.toLocaleLowerCase("tr-TR"),
        secondaryKeywords: [
          `${service.title.toLocaleLowerCase("tr-TR")} avukatı`,
          `${service.title.toLocaleLowerCase("tr-TR")} nasıl açılır`,
          `${service.title.toLocaleLowerCase("tr-TR")} gerekli belgeler`
        ],
        contentDepth: 72,
        canonicalMode: CanonicalMode.SELF,
        indexMode: IndexMode.INDEX,
        aiSummary: `${service.title} konusunda ilk değerlendirme için olay tarihi, belge durumu, taraflar ve süre riski birlikte ele alınmalıdır.`,
        requiredSections,
        schemaTypes
      },
      create: {
        serviceAreaId: service.id,
        searchIntent: `${service.title} süreci, dava şartları, gerekli belgeler ve süre riski`,
        primaryKeyword: service.title.toLocaleLowerCase("tr-TR"),
        secondaryKeywords: [
          `${service.title.toLocaleLowerCase("tr-TR")} avukatı`,
          `${service.title.toLocaleLowerCase("tr-TR")} nasıl açılır`,
          `${service.title.toLocaleLowerCase("tr-TR")} gerekli belgeler`
        ],
        contentDepth: 72,
        canonicalMode: CanonicalMode.SELF,
        indexMode: IndexMode.INDEX,
        aiSummary: `${service.title} konusunda ilk değerlendirme için olay tarihi, belge durumu, taraflar ve süre riski birlikte ele alınmalıdır.`,
        requiredSections,
        schemaTypes
      }
    });
  }

  const landingSeeds = [
    {
      citySlug: "rize",
      serviceSlug: "tapu-iptal-ve-tescil",
      slug: "tapu-iptal-ve-tescil-davasi",
      customTitle: "Rize Tapu İptal ve Tescil Davası",
      customDescription:
        "Rize'de tapu iptal ve tescil davası süreci, gerekli belgeler ve dikkat edilmesi gereken hukuki adımlar hakkında bilgi alın.",
      customIntro:
        "Rize'de tapu iptal ve tescil davası değerlendirilirken taşınmazın kayıtları, tarafların hukuki dayanakları, kadastro geçmişi ve olası miras bağlantıları birlikte incelenmelidir.",
      localExamples: [
        "Aile içinde yapılan tapu devrinin muvazaa iddiasıyla tartışılması",
        "Arazi sınırı ve kayıt uyuşmazlığının tapu kaydıyla birlikte değerlendirilmesi"
      ],
      localFaq: [
        { question: "Rize'de tapu iptal davası için hangi belgeler hazırlanmalı?", answer: "Tapu kaydı, varsa kadastro evrakı, mirasçılık belgesi, sözleşmeler ve olay kronolojisi ön değerlendirme için hazırlanmalıdır." }
      ],
      aiAnswerBlock:
        "Rize'de tapu iptal ve tescil davası, tapu kaydının hukuka aykırı olduğu iddiasıyla açılabilen ve taşınmazın bulunduğu yerle bağlantılı değerlendirilen bir dava türüdür. Süreç, tapu kaydı, deliller, tarafların durumu ve varsa miras ilişkisine göre değişir."
    },
    {
      citySlug: "istanbul",
      serviceSlug: "bosanma-davalari",
      slug: "bosanma-davasi",
      customTitle: "İstanbul Boşanma Davası",
      customDescription:
        "İstanbul'da boşanma davası süreci, gerekli belgeler, velayet, nafaka ve mal paylaşımı başlıkları hakkında genel bilgi alın.",
      customIntro:
        "İstanbul'da boşanma davası açmadan önce evlilik birliğine ilişkin olaylar, çocukların durumu, ekonomik bilgiler ve malvarlığına dair belgeler düzenli şekilde hazırlanmalıdır.",
      localExamples: [
        "Çekişmeli boşanma sürecinde velayet ve nafaka taleplerinin birlikte değerlendirilmesi",
        "Anlaşmalı boşanma protokolünün eksik hükümler nedeniyle yeniden ele alınması"
      ],
      localFaq: [
        { question: "İstanbul'da boşanma davası için ön görüşmede ne sorulur?", answer: "Evlilik süresi, çocukların durumu, tarafların talepleri, gelir bilgileri ve mevcut belgeler ön görüşmede netleştirilir." }
      ],
      aiAnswerBlock:
        "İstanbul'da boşanma davası, anlaşmalı veya çekişmeli şekilde ilerleyebilir. Velayet, nafaka, mal paylaşımı ve tarafların talepleri dosyanın kapsamını belirler. Bu nedenle dava açmadan önce olay kronolojisi, gelir bilgileri ve varsa protokol taslağı dikkatle hazırlanmalıdır."
    },
    {
      citySlug: "ankara",
      serviceSlug: "ise-iade",
      slug: "ise-iade-davasi",
      customTitle: "Ankara İşe İade Davası",
      customDescription:
        "Ankara'da işe iade davası, arabuluculuk süreci, fesih bildirimi ve süre riski hakkında genel bilgilendirme.",
      customIntro:
        "Ankara'da işe iade değerlendirmesinde fesih bildirimi, işyerindeki çalışan sayısı, kıdem süresi ve arabuluculuk başvuru tarihi birlikte incelenmelidir.",
      localExamples: [
        "Fesih bildiriminin gerekçesiz yapılması",
        "Arabuluculuk son tutanağı sonrası dava açma süresinin hesaplanması"
      ],
      localFaq: [
        { question: "İşe iade için süre riski var mı?", answer: "İşe iade süreçlerinde arabuluculuk ve dava açma süreleri önemlidir; tarihlerin gecikmeden kontrol edilmesi gerekir." }
      ],
      aiAnswerBlock:
        "Ankara'da işe iade davası, iş sözleşmesinin geçerli neden olmadan feshedildiği iddiasıyla gündeme gelebilir. Başvuru ve dava süreleri kısa olduğu için fesih bildirimi, arabuluculuk tarihi ve işyerinin koşulları birlikte değerlendirilmelidir."
    }
  ];

  for (const landing of landingSeeds) {
    const city = cityRecords.get(landing.citySlug);
    const service = serviceRecords.get(landing.serviceSlug);
    if (!city || !service) continue;
    const record = await prisma.cityServiceLanding.upsert({
      where: { cityId_serviceAreaId: { cityId: city.id, serviceAreaId: service.id } },
      update: {
        slug: landing.slug,
        isActive: true,
        indexMode: IndexMode.INDEX,
        canonicalUrl: `/${city.slug}/${landing.slug}`,
        customTitle: landing.customTitle,
        customDescription: landing.customDescription,
        customIntro: landing.customIntro,
        localExamples: landing.localExamples,
        localFaq: landing.localFaq,
        localProcessNotes: "Başvuru öncesinde olay kronolojisi, resmi belgeler ve süre riski birlikte kontrol edilmelidir.",
        localDocumentNotes: "Tapu, nüfus, tebligat, sözleşme veya işyeri belgeleri somut konuya göre ayrıştırılmalıdır.",
        aiAnswerBlock: landing.aiAnswerBlock,
        contentScore: 84,
        uniquenessScore: 82,
        lastGeneratedAt: new Date()
      },
      create: {
        cityId: city.id,
        serviceAreaId: service.id,
        slug: landing.slug,
        isActive: true,
        indexMode: IndexMode.INDEX,
        canonicalUrl: `/${city.slug}/${landing.slug}`,
        customTitle: landing.customTitle,
        customDescription: landing.customDescription,
        customIntro: landing.customIntro,
        localExamples: landing.localExamples,
        localFaq: landing.localFaq,
        localProcessNotes: "Başvuru öncesinde olay kronolojisi, resmi belgeler ve süre riski birlikte kontrol edilmelidir.",
        localDocumentNotes: "Tapu, nüfus, tebligat, sözleşme veya işyeri belgeleri somut konuya göre ayrıştırılmalıdır.",
        aiAnswerBlock: landing.aiAnswerBlock,
        contentScore: 84,
        uniquenessScore: 82,
        lastGeneratedAt: new Date()
      }
    });

    await prisma.seoContentBlock.upsert({
      where: { id: `seed-block-${landing.citySlug}-${landing.slug}-ai` },
      update: {
        landingId: record.id,
        type: SeoBlockType.AI_ANSWER,
        title: "Kısa Cevap",
        content: landing.aiAnswerBlock,
        order: 1,
        isActive: true
      },
      create: {
        id: `seed-block-${landing.citySlug}-${landing.slug}-ai`,
        landingId: record.id,
        type: SeoBlockType.AI_ANSWER,
        title: "Kısa Cevap",
        content: landing.aiAnswerBlock,
        order: 1,
        isActive: true
      }
    });
  }

  for (const article of articles) {
    await prisma.article.upsert({
      where: { slug: article.slug },
      update: {
        ...article,
        authorId: admin.id,
        publishedAt: new Date()
      },
      create: {
        ...article,
        authorId: admin.id,
        publishedAt: new Date()
      }
    });
  }

  for (const faq of faqs) {
    await prisma.fAQ.upsert({
      where: { question: faq.question },
      update: faq,
      create: faq
    });
  }

  for (const term of glossary) {
    await prisma.glossaryTerm.upsert({
      where: { slug: term.slug },
      update: {
        ...term,
        content: term.definition
      },
      create: {
        ...term,
        content: term.definition
      }
    });
  }

  for (const calculator of calculators) {
    await prisma.calculatorTool.upsert({
      where: { slug: calculator.slug },
      update: {
        title: calculator.title,
        category: calculator.category,
        description: calculator.description,
        seoTitle: calculator.seoTitle ?? calculator.title,
        seoDescription: calculator.seoDescription ?? calculator.description,
        disclaimer: calculator.disclaimer ?? "Bu hesaplama yaklaşık ve bilgilendirme amaçlıdır. Kesin değerlendirme için belge, sözleşme ve somut olay avukat tarafından incelenmelidir.",
        isPublished: calculator.isPublished ?? true,
        formulaVersion: calculator.formulaVersion ?? "v1"
      },
      create: {
        title: calculator.title,
        slug: calculator.slug,
        category: calculator.category,
        description: calculator.description,
        seoTitle: calculator.seoTitle ?? calculator.title,
        seoDescription: calculator.seoDescription ?? calculator.description,
        disclaimer: calculator.disclaimer ?? "Bu hesaplama yaklaşık ve bilgilendirme amaçlıdır. Kesin değerlendirme için belge, sözleşme ve somut olay avukat tarafından incelenmelidir.",
        isPublished: calculator.isPublished ?? true,
        formulaVersion: calculator.formulaVersion ?? "v1"
      }
    });
  }

  const settings = [
    ["site-name", { label: "Site adı", type: "text", value: "Av. Raşit ŞENGÜN" }, "site"],
    ["lawyer-name", { label: "Avukat adı", type: "text", value: "Av. Raşit ŞENGÜN" }, "site"],
    ["phone", { label: "Telefon", type: "text", value: siteConfig.phone }, "contact"],
    ["email", { label: "E-posta", type: "text", value: siteConfig.email }, "contact"],
    ["address", { label: "Adres", type: "textarea", value: siteConfig.address }, "contact"],
    ["bar-association", { label: "Baro bilgisi", type: "text", value: siteConfig.barAssociation }, "site"],
    [
      "hero-title",
      {
        label: "Hero başlığı",
        type: "text",
        value: "Av. Raşit ŞENGÜN ile hukuki süreçleriniz için ön bilgilendirme ve randevu talebi oluşturun."
      },
      "homepage"
    ],
    [
      "hero-description",
      {
        label: "Hero açıklaması",
        type: "textarea",
        value: "Hukuki bilgilendirme, ön görüşme ve randevu talebi için güvenli bir başlangıç alanı."
      },
      "homepage"
    ],
    [
      "ai-disclaimer",
      { label: "AI uyarı metni", type: "textarea", value: "Bu içerik hukuki tavsiye değildir, avukat incelemesi gerekir." },
      "legal"
    ],
    ["appointment-enabled", { label: "Randevu aktif/pasif", type: "boolean", value: siteConfig.appointmentEnabled }, "appointments"]
  ] as const;

  for (const [key, value, group] of settings) {
    await prisma.siteSetting.upsert({
      where: { key },
      update: { value, group },
      create: { key, value, group }
    });
  }

  for (const meta of pageMetas) {
    const data = {
      ...meta,
      ogTitle: meta.title,
      ogDescription: meta.description
    };
    await prisma.seoMeta.upsert({
      where: { path: meta.path },
      update: data,
      create: data
    });
  }

  await prisma.seoMeta.upsert({
    where: { path: "/belge-yukle" },
    update: {
      title: "Belge Yükleme",
      description: "Ön değerlendirme için gerekli belgeleri KVKK onayıyla paylaşın.",
      noIndex: true,
      ogTitle: "Belge Yükleme",
      ogDescription: "Ön değerlendirme için gerekli belgeleri KVKK onayıyla paylaşın."
    },
    create: {
      path: "/belge-yukle",
      title: "Belge Yükleme",
      description: "Ön değerlendirme için gerekli belgeleri KVKK onayıyla paylaşın.",
      noIndex: true,
      ogTitle: "Belge Yükleme",
      ogDescription: "Ön değerlendirme için gerekli belgeleri KVKK onayıyla paylaşın."
    }
  });

  const seededIssues = [
    {
      path: "/programmatic",
      issueType: "thin-content-guard",
      severity: SeoIssueSeverity.MEDIUM,
      message: "Programmatic landing sayfalarında contentScore 40 altında kalırsa otomatik noindex uygulanır."
    },
    {
      path: "/belge-yukle",
      issueType: "noindex-funnel-page",
      severity: SeoIssueSeverity.LOW,
      message: "Belge yükleme sayfası varsayılan olarak noindex ve sitemap dışı tutulur."
    }
  ];

  for (const issue of seededIssues) {
    await prisma.seoAuditIssue.upsert({
      where: { path_issueType: { path: issue.path, issueType: issue.issueType } },
      update: {
        severity: issue.severity,
        message: issue.message
      },
      create: issue
    });
  }

  const knowledgeCategories = [
    { name: "Kanunlar", slug: "kanunlar", description: "Kanun metinleri ve kanuni dayanaklar." },
    { name: "Yönetmelikler", slug: "yonetmelikler", description: "Yönetmelik, tebliğ ve ikincil mevzuat kaynakları." },
    { name: "Yargıtay", slug: "yargitay", description: "Yargıtay kararları ve içtihat notları." },
    { name: "Danıştay", slug: "danistay", description: "Danıştay kararları ve idari yargı kaynakları." },
    { name: "Anayasa Mahkemesi", slug: "anayasa-mahkemesi", description: "AYM kararları ve bireysel başvuru notları." },
    { name: "AİHM", slug: "aihm", description: "AİHM kararları ve insan hakları kaynakları." },
    { name: "Makaleler", slug: "makaleler", description: "Hukuki bilgilendirme makaleleri." },
    { name: "Hizmet Alanları", slug: "hizmet-alanlari", description: "Public hizmet alanı içerikleriyle ilişkili kaynaklar." },
    { name: "SSS", slug: "sss", description: "Sık sorulan sorular ve kısa cevap kaynakları." },
    { name: "Hesaplama Araçları", slug: "hesaplama-araclari", description: "Hesaplama araçlarının açıklama ve metodoloji kaynakları." },
    { name: "Dilekçeler", slug: "dilekceler", description: "Dilekçe içerikleri ve başvuru notları." },
    { name: "Şablonlar", slug: "sablonlar", description: "İç kullanım ve belge hazırlığı şablonları." },
    { name: "İç Notlar", slug: "ic-notlar", description: "Yalnızca ofis içi değerlendirme ve çalışma notları." }
  ];

  for (const [index, category] of knowledgeCategories.entries()) {
    await prisma.knowledgeCategory.upsert({
      where: { slug: category.slug },
      update: {
        name: category.name,
        description: category.description,
        parentId: null,
        sortOrder: index + 1,
        isPublished: true,
        deletedAt: null
      },
      create: {
        name: category.name,
        slug: category.slug,
        description: category.description,
        sortOrder: index + 1,
        isPublished: true
      }
    });
  }

  if (shouldSeedDemoData) {
  const sampleClient = await prisma.user.upsert({
    where: { email: "client@example.com" },
    update: {
      name: "Örnek Müvekkil",
      phone: "05550000000",
      city: "İstanbul",
      district: "Üsküdar",
      role: Role.CLIENT,
      clientStatus: "active",
      isActive: true
    },
    create: {
      name: "Örnek Müvekkil",
      email: "client@example.com",
      phone: "05550000000",
      city: "İstanbul",
      district: "Üsküdar",
      role: Role.CLIENT,
      clientStatus: "active",
      isActive: true,
      passwordHash
    }
  });

  const sampleCase = await prisma.clientCase.upsert({
    where: { id: "seed-case-priority4" },
    update: {
      clientId: sampleClient.id,
      assignedLawyerId: admin.id,
      title: "Örnek iş hukuku dosyası",
      category: "İş Hukuku",
      status: CaseStatus.ACTIVE,
      description: "ÖNCELİK 4 timeline, görev, not ve duruşma görünürlüğünü test etmek için örnek dosya.",
      courtName: "İstanbul İş Mahkemesi",
      caseNumber: "2026/100",
      opposingParty: "Örnek işveren",
      isActive: true,
      nextHearingDate: new Date("2026-07-15T10:00:00.000Z")
    },
    create: {
      id: "seed-case-priority4",
      clientId: sampleClient.id,
      assignedLawyerId: admin.id,
      title: "Örnek iş hukuku dosyası",
      category: "İş Hukuku",
      status: CaseStatus.ACTIVE,
      description: "ÖNCELİK 4 timeline, görev, not ve duruşma görünürlüğünü test etmek için örnek dosya.",
      courtName: "İstanbul İş Mahkemesi",
      caseNumber: "2026/100",
      opposingParty: "Örnek işveren",
      isActive: true,
      nextHearingDate: new Date("2026-07-15T10:00:00.000Z")
    }
  });

  await prisma.appointment.upsert({
    where: { id: "seed-appointment-priority4" },
    update: {
      clientId: sampleClient.id,
      assignedLawyerId: admin.id,
      fullName: "Örnek Müvekkil",
      phone: "05550000000",
      email: "client@example.com",
      appointmentType: AppointmentType.PHONE,
      preferredDate: new Date("2026-07-01T09:00:00.000Z"),
      preferredTime: "12:00",
      legalCategory: "İş Hukuku",
      status: AppointmentStatus.PENDING,
      note: "ÖNCELİK 4 görünürlük testi için örnek randevu."
    },
    create: {
      id: "seed-appointment-priority4",
      clientId: sampleClient.id,
      assignedLawyerId: admin.id,
      fullName: "Örnek Müvekkil",
      phone: "05550000000",
      email: "client@example.com",
      appointmentType: AppointmentType.PHONE,
      preferredDate: new Date("2026-07-01T09:00:00.000Z"),
      preferredTime: "12:00",
      legalCategory: "İş Hukuku",
      status: AppointmentStatus.PENDING,
      note: "ÖNCELİK 4 görünürlük testi için örnek randevu."
    }
  });

  await prisma.task.upsert({
    where: { id: "seed-task-priority4" },
    update: {
      title: "Örnek dosya evraklarını kontrol et",
      description: "Dosya detayındaki görev görünürlüğünü test eder.",
      status: "open",
      priority: "high",
      dueDate: new Date("2026-07-05T09:00:00.000Z"),
      entityType: "case",
      entityId: sampleCase.id,
      caseId: sampleCase.id,
      assignedUserId: admin.id
    },
    create: {
      id: "seed-task-priority4",
      title: "Örnek dosya evraklarını kontrol et",
      description: "Dosya detayındaki görev görünürlüğünü test eder.",
      status: "open",
      priority: "high",
      dueDate: new Date("2026-07-05T09:00:00.000Z"),
      entityType: "case",
      entityId: sampleCase.id,
      caseId: sampleCase.id,
      assignedUserId: admin.id,
      createdById: admin.id
    }
  });

  await prisma.internalNote.upsert({
    where: { id: "seed-internal-note-priority4" },
    update: {
      content: "Örnek iç not: Müvekkil ilk görüşmede arabuluculuk evrakını iletecek.",
      entityType: "case",
      entityId: sampleCase.id,
      caseId: sampleCase.id,
      authorId: admin.id,
      isPinned: true
    },
    create: {
      id: "seed-internal-note-priority4",
      content: "Örnek iç not: Müvekkil ilk görüşmede arabuluculuk evrakını iletecek.",
      entityType: "case",
      entityId: sampleCase.id,
      caseId: sampleCase.id,
      authorId: admin.id,
      isPinned: true
    }
  });

  await prisma.hearing.upsert({
    where: { id: "seed-hearing-priority4" },
    update: {
      caseId: sampleCase.id,
      title: "Ön inceleme duruşması",
      courtName: "İstanbul İş Mahkemesi",
      hearingDate: new Date("2026-07-15T10:00:00.000Z"),
      hearingTime: "13:30",
      status: "scheduled",
      notes: "Örnek duruşma kaydı."
    },
    create: {
      id: "seed-hearing-priority4",
      caseId: sampleCase.id,
      title: "Ön inceleme duruşması",
      courtName: "İstanbul İş Mahkemesi",
      hearingDate: new Date("2026-07-15T10:00:00.000Z"),
      hearingTime: "13:30",
      status: "scheduled",
      notes: "Örnek duruşma kaydı."
    }
  });

  await prisma.caseTimelineEvent.upsert({
    where: { id: "seed-timeline-priority4" },
    update: {
      caseId: sampleCase.id,
      eventType: "seed",
      title: "ÖNCELİK 4 modülleri bağlandı",
      description: "Dosya timeline görünürlüğü için örnek aktivite.",
      actorId: admin.id,
      occurredAt: new Date()
    },
    create: {
      id: "seed-timeline-priority4",
      caseId: sampleCase.id,
      eventType: "seed",
      title: "ÖNCELİK 4 modülleri bağlandı",
      description: "Dosya timeline görünürlüğü için örnek aktivite.",
      actorId: admin.id
    }
  });

  await prisma.notification.upsert({
    where: { id: "seed-notification-priority4" },
    update: {
      userId: admin.id,
      title: "ÖNCELİK 4 modülleri hazır",
      body: "Görevler, notlar, duruşmalar ve bilgi tabanı admin menüsüne bağlandı.",
      type: "info",
      priority: "normal",
      channel: "in_app",
      entityType: "case",
      entityId: sampleCase.id,
      actionUrl: "/admin/dosyalar?detail=seed-case-priority4",
      isArchived: false
    },
    create: {
      id: "seed-notification-priority4",
      userId: admin.id,
      title: "ÖNCELİK 4 modülleri hazır",
      body: "Görevler, notlar, duruşmalar ve bilgi tabanı admin menüsüne bağlandı.",
      type: "info",
      priority: "normal",
      channel: "in_app",
      entityType: "case",
      entityId: sampleCase.id,
      actionUrl: "/admin/dosyalar?detail=seed-case-priority4",
      isArchived: false
    }
  });

  }

  const knowledgeSource = await prisma.knowledgeSource.upsert({
    where: { slug: "on-gorusme-akis-rehberi" },
    update: {
      title: "Ön görüşme akış rehberi",
      sourceType: "manual",
      status: "published",
      summary: "AI asistan ve CRM ön görüşme akışları için örnek bilgi kaynağı.",
      createdById: admin.id
    },
    create: {
      title: "Ön görüşme akış rehberi",
      slug: "on-gorusme-akis-rehberi",
      sourceType: "manual",
      status: "published",
      summary: "AI asistan ve CRM ön görüşme akışları için örnek bilgi kaynağı.",
      createdById: admin.id
    }
  });

  await prisma.knowledgeChunk.upsert({
    where: { id: "seed-knowledge-chunk-priority4" },
    update: {
      sourceId: knowledgeSource.id,
      title: "İlk temas soruları",
      content: "Kullanıcının olay tarihi, belge durumu, tebligat bilgisi ve aciliyet düzeyi netleştirilir.",
      order: 1
    },
    create: {
      id: "seed-knowledge-chunk-priority4",
      sourceId: knowledgeSource.id,
      title: "İlk temas soruları",
      content: "Kullanıcının olay tarihi, belge durumu, tebligat bilgisi ve aciliyet düzeyi netleştirilir.",
      order: 1
    }
  });

  const aiSettings = [
    ["provider", "mock"],
    ["lead_followup_enabled", true],
    ["deadline_risk_detection", true],
    ["knowledge_base_enabled", true]
  ] as const;

  for (const [key, value] of aiSettings) {
    await prisma.aISetting.upsert({
      where: { key },
      update: { value, group: "ai", isSecret: false },
      create: { key, value, group: "ai", isSecret: false }
    });
  }

  const databaseProvider = /^postgres(?:ql)?:\/\//i.test(process.env.DATABASE_URL ?? "") ? "postgresql" : "sqlite";

  await prisma.systemHealthCheck.upsert({
    where: { id: "seed-health-database" },
    update: {
      service: "database",
      status: "healthy",
      message: `${databaseProvider} veritabanı erişilebilir.`,
      latencyMs: 5,
      metadata: { provider: databaseProvider },
      checkedAt: new Date()
    },
    create: {
      id: "seed-health-database",
      service: "database",
      status: "healthy",
      message: `${databaseProvider} veritabanı erişilebilir.`,
      latencyMs: 5,
      metadata: { provider: databaseProvider }
    }
  });

  console.log(`Seed tamamlandı. Admin: ${adminEmail}${isProductionSeed() || isStagingSeed() ? "" : ` / ${adminPassword}`}`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
