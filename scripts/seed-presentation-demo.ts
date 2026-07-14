import fs from "node:fs";
import path from "node:path";
import bcrypt from "bcryptjs";
import {
  AppointmentStatus,
  AppointmentType,
  CaseStatus,
  PrismaClient,
  Role,
  UrgencyLevel
} from "@prisma/client";

const DEMO_MARKER = "PRESENTATION_DEMO_2026";
const DEMO_PASSWORD = "DemoClient!2026";

loadDotEnv();

const prisma = new PrismaClient();

type SeedMode = "seed" | "clear";
type DemoCounts = Record<string, number>;

const ids = {
  clients: Array.from({ length: 4 }, (_, index) => `presentation-demo-client-${pad(index + 1)}`),
  leads: Array.from({ length: 8 }, (_, index) => `presentation-demo-lead-${pad(index + 1)}`),
  appointments: Array.from({ length: 5 }, (_, index) => `presentation-demo-appointment-${pad(index + 1)}`),
  cases: Array.from({ length: 6 }, (_, index) => `presentation-demo-case-${pad(index + 1)}`),
  hearings: Array.from({ length: 4 }, (_, index) => `presentation-demo-hearing-${pad(index + 1)}`),
  tasks: Array.from({ length: 8 }, (_, index) => `presentation-demo-task-${pad(index + 1)}`),
  documents: Array.from({ length: 6 }, (_, index) => `presentation-demo-document-${pad(index + 1)}`),
  aiConversations: Array.from({ length: 5 }, (_, index) => `presentation-demo-ai-conversation-${pad(index + 1)}`),
  notifications: Array.from({ length: 8 }, (_, index) => `presentation-demo-notification-${pad(index + 1)}`),
  timelineEvents: Array.from({ length: 6 }, (_, index) => `presentation-demo-timeline-${pad(index + 1)}`),
  internalNotes: Array.from({ length: 6 }, (_, index) => `presentation-demo-note-${pad(index + 1)}`)
};

const demoClientEmails = [
  "demo.client@example.test",
  "demo-client-02@example.test",
  "demo-client-03@example.test",
  "demo-client-04@example.test"
];

async function main() {
  assertLocalSqlite();
  const mode = parseMode(process.argv[2]);

  if (mode === "clear") {
    const counts = await clearDemoData();
    console.log(JSON.stringify({ ok: true, mode, marker: DEMO_MARKER, counts }, null, 2));
    return;
  }

  const cleared = await clearDemoData();
  const result = await seedDemoData();
  console.log(JSON.stringify({ ok: true, mode, marker: DEMO_MARKER, cleared, ...result }, null, 2));
}

async function seedDemoData() {
  const now = new Date();
  const today = startOfDay(now);
  const passwordHash = await bcrypt.hash(DEMO_PASSWORD, 12);
  const lawyers = await findAssignmentUsers();
  const clients = await seedClients(passwordHash);
  const leads = await seedLeads(lawyers);
  const appointments = await seedAppointments(clients, leads, lawyers, today);
  const cases = await seedCases(clients, leads, lawyers, today);
  const hearings = await seedHearings(cases, today);
  const tasks = await seedTasks(cases, leads, appointments, lawyers, today);
  const documents = await seedDocuments(clients, cases, leads, today);
  const aiConversations = await seedAiConversations(clients, leads, appointments, today);
  const notifications = await seedNotifications(clients, cases, tasks, today, lawyers.primary?.id);
  const timelineEvents = await seedTimelineEvents(cases, lawyers.primary?.id, today);
  const internalNotes = await seedInternalNotes(cases, leads, appointments, lawyers.primary?.id);

  return {
    counts: {
      leads,
      appointments,
      clients,
      cases,
      hearings,
      tasks,
      documents,
      aiConversations,
      notifications,
      timelineEvents,
      internalNotes
    },
    assignments: lawyers.report,
    demoClient: {
      email: demoClientEmails[0],
      password: DEMO_PASSWORD
    }
  };
}

async function seedClients(passwordHash: string) {
  await prisma.user.createMany({
    data: ids.clients.map((id, index) => ({
      id,
      name: `Demo Müvekkil ${pad(index + 1)}`,
      email: demoClientEmails[index],
      phone: `0500 000 00 ${pad(index + 1)}`,
      city: ["İstanbul", "Ankara", "Rize", "İzmir"][index],
      district: ["Üsküdar", "Çankaya", "Merkez", "Konak"][index],
      notes: `${DEMO_MARKER} - Kurgusal sunum müvekkili.`,
      clientStatus: index === 3 ? "follow_up" : "active",
      passwordHash,
      role: Role.CLIENT,
      isActive: true
    }))
  });

  return ids.clients.length;
}

async function seedLeads(lawyers: AssignmentUsers) {
  const categories = [
    "Tapu İptal ve Tescil",
    "Boşanma Davası",
    "İşe İade",
    "Kira Uyuşmazlığı",
    "Miras Paylaşımı",
    "Ticari Alacak",
    "İcra Takibi",
    "Tazminat Talebi"
  ];
  const statuses = ["new", "reviewing", "new", "reviewing", "contacted", "new", "reviewing", "closed"];

  await prisma.lead.createMany({
    data: ids.leads.map((id, index) => ({
      id,
      fullName: `Örnek Başvuru ${pad(index + 1)}`,
      phone: `0500 000 10 ${pad(index + 1)}`,
      email: `demo-lead-${pad(index + 1)}@example.test`,
      city: ["İstanbul", "Ankara", "Rize", "Bursa", "İzmir", "Antalya", "Konya", "Samsun"][index],
      district: index % 2 === 0 ? "Merkez" : "Demo İlçe",
      category: categories[index],
      summary: `${DEMO_MARKER} - Kurgusal ön görüşme özeti. Belge ve tarih kontrolü yapılacak.`,
      eventDate: addDays(new Date(), index - 3),
      hasCaseOrEnforcement: index % 3 === 0,
      opposingPartyType: index % 2 === 0 ? "individual" : "company",
      wantsDocumentUpload: index % 2 === 0,
      urgency: [UrgencyLevel.HIGH, UrgencyLevel.MEDIUM, UrgencyLevel.CRITICAL, UrgencyLevel.LOW][index % 4],
      kvkkConsent: true,
      contactConsent: true,
      legalDisclaimerConsent: true,
      status: statuses[index],
      internalNote: `${DEMO_MARKER} - Sunum için kurgusal lead notu.`,
      assignedUserId: lawyerForIndex(lawyers, index)?.id ?? null,
      leadScore: ["high", "medium", "high", "low"][index % 4],
      qualification: { marker: DEMO_MARKER, demo: true, score: 60 + index },
      sourcePath: `/demo/${DEMO_MARKER}/lead-${pad(index + 1)}`,
      citySlug: ["istanbul", "ankara", "rize", "bursa", "izmir", "antalya", "konya", "samsun"][index],
      serviceSlug: slugFromTitle(categories[index]),
      createdAt: addHours(addDays(new Date(), -index), -index),
      updatedAt: addHours(addDays(new Date(), -index), 1)
    }))
  });

  return ids.leads.length;
}

async function seedAppointments(clientCount: number, leadCount: number, lawyers: AssignmentUsers, today: Date) {
  void clientCount;
  void leadCount;
  const appointmentDates = [today, addDays(today, 1), addDays(today, 3), addDays(today, 6), addDays(today, -2)];
  const statuses = [
    AppointmentStatus.PENDING,
    AppointmentStatus.PENDING,
    AppointmentStatus.APPROVED,
    AppointmentStatus.PENDING,
    AppointmentStatus.COMPLETED
  ];

  await prisma.appointment.createMany({
    data: ids.appointments.map((id, index) => ({
      id,
      fullName: `Demo Müvekkil ${pad((index % 4) + 1)}`,
      phone: `0500 000 20 ${pad(index + 1)}`,
      email: demoClientEmails[index % demoClientEmails.length],
      appointmentType: [AppointmentType.PHONE, AppointmentType.ONLINE, AppointmentType.OFFICE][index % 3],
      preferredDate: appointmentDates[index],
      preferredTime: ["09:30", "11:00", "14:15", "16:00", "10:45"][index],
      legalCategory: ["Tapu İptal ve Tescil", "Boşanma Davası", "İşe İade", "Kira Uyuşmazlığı", "Miras Paylaşımı"][index],
      note: `${DEMO_MARKER} - Kurgusal randevu notu.`,
      status: statuses[index],
      assignedLawyerId: lawyerForIndex(lawyers, index)?.id ?? null,
      clientId: ids.clients[index % ids.clients.length],
      leadId: ids.leads[index],
      adminNote: `${DEMO_MARKER} - Sunum takibi.`,
      createdAt: addDays(today, -index - 1),
      updatedAt: addHours(addDays(today, -index), 2)
    }))
  });

  return ids.appointments.length;
}

async function seedCases(clients: number, leads: number, lawyers: AssignmentUsers, today: Date) {
  void clients;
  void leads;
  const statuses = [
    CaseStatus.ACTIVE,
    CaseStatus.WAITING_DOCUMENTS,
    CaseStatus.COURT_PROCESS,
    CaseStatus.EVALUATION,
    CaseStatus.ACTIVE,
    CaseStatus.CLOSED
  ];

  await prisma.clientCase.createMany({
    data: ids.cases.map((id, index) => ({
      id,
      clientId: ids.clients[index % ids.clients.length],
      title: `Demo Dosya ${pad(index + 1)} - ${["Tapu", "Aile", "İş", "Kira", "Miras", "Alacak"][index]}`,
      category: ["Tapu Hukuku", "Aile Hukuku", "İş Hukuku", "Kira Hukuku", "Miras Hukuku", "Ticaret Hukuku"][index],
      status: statuses[index],
      assignedLawyerId: lawyerForIndex(lawyers, index)?.id ?? null,
      leadId: ids.leads[index],
      description: `${DEMO_MARKER} - Tamamen kurgusal sunum dosyası. Gerçek kişi, adres veya belge içermez.`,
      courtName: ["İstanbul Anadolu Adliyesi", "İstanbul Aile Mahkemesi", "İstanbul İş Mahkemesi", "Üsküdar Sulh Hukuk", "Ankara Sulh Hukuk", "İstanbul Asliye Ticaret"][index],
      caseNumber: `DEMO-2026/${100 + index}`,
      opposingParty: `Demo Karşı Taraf ${pad(index + 1)}`,
      notes: `${DEMO_MARKER} - Sunum notu.`,
      isActive: index !== 5,
      nextHearingDate: index < 4 ? addDays(today, index === 0 ? 0 : index + 1) : null,
      createdAt: addDays(today, -20 + index),
      updatedAt: addDays(today, -index)
    }))
  });

  return ids.cases.length;
}

async function seedHearings(cases: number, today: Date) {
  void cases;
  const dates = [today, addDays(today, 1), addDays(today, 4), addDays(today, 7)];

  await prisma.hearing.createMany({
    data: ids.hearings.map((id, index) => ({
      id,
      caseId: ids.cases[index],
      title: ["Ön inceleme", "Ara duruşma", "Delil değerlendirme", "Tahkikat"][index],
      courtName: ["İstanbul Anadolu 3. Asliye Hukuk", "İstanbul 2. Aile Mahkemesi", "İstanbul 5. İş Mahkemesi", "Üsküdar Sulh Hukuk"][index],
      hearingDate: dates[index],
      hearingTime: ["10:00", "11:30", "13:45", "15:15"][index],
      status: index === 2 ? "postponed" : "scheduled",
      notes: `${DEMO_MARKER} - Kurgusal duruşma kaydı.`,
      createdAt: addDays(today, -12 + index),
      updatedAt: addDays(today, -index)
    }))
  });

  return ids.hearings.length;
}

async function seedTasks(cases: number, leads: number, appointments: number, lawyers: AssignmentUsers, today: Date) {
  void cases;
  void leads;
  void appointments;
  const dueDates = [
    addDays(today, -3),
    addDays(today, -1),
    today,
    today,
    addDays(today, 1),
    addDays(today, 3),
    addDays(today, 5),
    addDays(today, -2)
  ];
  const statuses = ["open", "in_progress", "open", "in_progress", "open", "done", "open", "open"];

  await prisma.task.createMany({
    data: ids.tasks.map((id, index) => ({
      id,
      title: [
        "Demo tapu kayıtlarını kontrol et",
        "Demo randevu teyidi yap",
        "Bugünkü duruşma hazırlığını tamamla",
        "Demo müvekkile belge listesini ilet",
        "Karşı taraf cevabını takip et",
        "Tamamlanan evrak kontrolünü kapat",
        "Duruşma sonrası notları işle",
        "Geciken demo görevini toparla"
      ][index],
      description: `${DEMO_MARKER} - Kurgusal görev açıklaması.`,
      status: statuses[index],
      priority: ["urgent", "high", "high", "normal", "normal", "low", "high", "urgent"][index],
      dueDate: dueDates[index],
      entityType: index % 3 === 0 ? "case" : index % 3 === 1 ? "lead" : "appointment",
      entityId: index % 3 === 0 ? ids.cases[index % ids.cases.length] : index % 3 === 1 ? ids.leads[index % ids.leads.length] : ids.appointments[index % ids.appointments.length],
      caseId: index % 3 === 0 ? ids.cases[index % ids.cases.length] : null,
      leadId: index % 3 === 1 ? ids.leads[index % ids.leads.length] : null,
      appointmentId: index % 3 === 2 ? ids.appointments[index % ids.appointments.length] : null,
      assignedUserId: lawyerForIndex(lawyers, index)?.id ?? null,
      createdById: lawyers.primary?.id ?? null,
      createdAt: addDays(today, -9 + index),
      updatedAt: addDays(today, -index)
    }))
  });

  return ids.tasks.length;
}

async function seedDocuments(clients: number, cases: number, leads: number, today: Date) {
  void clients;
  void cases;
  void leads;

  await prisma.document.createMany({
    data: ids.documents.map((id, index) => ({
      id,
      leadId: index >= 4 ? ids.leads[index] : null,
      clientId: ids.clients[index % ids.clients.length],
      caseId: ids.cases[index % ids.cases.length],
      fileName: `PRESENTATION_DEMO_${pad(index + 1)}_belge_notu.pdf`,
      fileUrl: `/presentation-demo/${DEMO_MARKER}/belge-${pad(index + 1)}.pdf`,
      mimeType: "application/pdf",
      size: 128_000 + index * 11_000,
      documentType: ["Tapu Kaydı", "Vekaletname", "Arabuluculuk Tutanağı", "Kira Sözleşmesi", "Nüfus Kayıt Örneği", "İhtarname"][index],
      aiExtractedSummary: `${DEMO_MARKER} - Kurgusal belge özeti. Gerçek dosya upload edilmemiştir.`,
      notes: `${DEMO_MARKER} - Metadata sunum kaydıdır; fiziksel/PDF dosya yoktur.`,
      isActive: true,
      uploadedAt: addDays(today, index < 4 ? -index : -10 - index)
    }))
  });

  return ids.documents.length;
}

async function seedAiConversations(clients: number, leads: number, appointments: number, today: Date) {
  void clients;
  void leads;
  void appointments;

  for (const [index, id] of ids.aiConversations.entries()) {
    await prisma.aIConversation.create({
      data: {
        id,
        userId: index === 0 ? ids.clients[0] : index === 1 ? ids.clients[1] : null,
        visitorId: `presentation-demo-visitor-${pad(index + 1)}`,
        category: ["Tapu İptal", "Boşanma", "İşe İade", "Kira", "Miras"][index],
        summary: `${DEMO_MARKER} - Kurgusal AI ön görüşme özeti.`,
        urgencyLevel: [UrgencyLevel.HIGH, UrgencyLevel.MEDIUM, UrgencyLevel.CRITICAL, UrgencyLevel.LOW, UrgencyLevel.MEDIUM][index],
        hasDeadlineRisk: index === 2,
        consentAccepted: true,
        status: index === 4 ? "closed" : "open",
        internalNote: `${DEMO_MARKER} - Sunum için kurgusal AI ön görüşmesi.`,
        leadId: ids.leads[index],
        appointmentId: index < 3 ? ids.appointments[index] : null,
        leadScore: ["high", "medium", "high", "low", "medium"][index],
        qualificationScore: 65 + index * 5,
        qualification: { marker: DEMO_MARKER, demo: true },
        documentStatus: index % 2 === 0 ? "needed" : "not_required",
        caseType: ["property", "family", "labor", "rent", "inheritance"][index],
        nextQuestions: [`${DEMO_MARKER} - Kurgusal takip sorusu ${pad(index + 1)}`],
        sourcePath: `/demo/${DEMO_MARKER}/ai-${pad(index + 1)}`,
        createdAt: addDays(today, -index),
        updatedAt: addHours(addDays(today, -index), 2),
        messages: {
          create: [
            {
              id: `${id}-message-user`,
              role: "user",
              content: `${DEMO_MARKER} - Demo kullanıcı ön görüşme mesajı.`
            },
            {
              id: `${id}-message-assistant`,
              role: "assistant",
              content: `${DEMO_MARKER} - Demo asistan yanıtı; hukuki tavsiye değildir.`
            }
          ]
        }
      }
    });
  }

  return ids.aiConversations.length;
}

async function seedNotifications(clients: number, cases: number, tasks: number, today: Date, adminUserId?: string | null) {
  void clients;
  void cases;
  void tasks;
  const recipients = [ids.clients[0], ids.clients[0], ids.clients[1], ids.clients[2], ids.clients[3], adminUserId ?? ids.clients[0], adminUserId ?? ids.clients[1], ids.clients[0]];
  const actionUrls = [
    "/panel/dosyalarim",
    "/panel/randevularim",
    "/panel/dosyalarim",
    "/panel/bildirimlerim",
    "/panel/dosyalarim",
    adminUserId ? "/admin/leads" : "/panel/bildirimlerim",
    adminUserId ? "/admin/gorevler" : "/panel/bildirimlerim",
    "/panel/bildirimlerim"
  ];

  await prisma.notification.createMany({
    data: ids.notifications.map((id, index) => ({
      id,
      userId: recipients[index],
      title: [
        "Demo belge alındı",
        "Demo randevu hatırlatması",
        "Demo dosya güncellemesi",
        "Demo görev bilgilendirmesi",
        "Demo duruşma bildirimi",
        "Demo ön görüşme geldi",
        "Demo evrak kontrolü",
        "Demo panel bildirimi"
      ][index],
      body: `${DEMO_MARKER} - Kurgusal sunum bildirimi.`,
      type: "info",
      priority: index === 5 ? "high" : "normal",
      channel: "in_app",
      entityType: index % 2 === 0 ? "case" : "task",
      entityId: index % 2 === 0 ? ids.cases[index % ids.cases.length] : ids.tasks[index % ids.tasks.length],
      actionUrl: actionUrls[index],
      isArchived: false,
      readAt: index === 2 ? addDays(today, -1) : null,
      createdAt: addHours(addDays(today, -index), index)
    }))
  });

  return ids.notifications.length;
}

async function seedTimelineEvents(cases: number, actorId: string | null | undefined, today: Date) {
  void cases;

  await prisma.caseTimelineEvent.createMany({
    data: ids.timelineEvents.map((id, index) => ({
      id,
      caseId: ids.cases[index % ids.cases.length],
      eventType: ["created", "document", "hearing", "note", "task", "status"][index],
      title: `Demo timeline olayı ${pad(index + 1)}`,
      description: `${DEMO_MARKER} - Kurgusal dosya zaman çizelgesi kaydı.`,
      actorId: actorId ?? null,
      occurredAt: addDays(today, -index),
      createdAt: addDays(today, -index)
    }))
  });

  return ids.timelineEvents.length;
}

async function seedInternalNotes(cases: number, leads: number, appointments: number, authorId: string | null | undefined) {
  void cases;
  void leads;
  void appointments;

  await prisma.internalNote.createMany({
    data: ids.internalNotes.map((id, index) => ({
      id,
      content: `${DEMO_MARKER} - Kurgusal iç not ${pad(index + 1)}. Sunum amacıyla oluşturuldu.`,
      entityType: index < 3 ? "case" : index < 5 ? "lead" : "appointment",
      entityId: index < 3 ? ids.cases[index] : index < 5 ? ids.leads[index] : ids.appointments[0],
      caseId: index < 3 ? ids.cases[index] : null,
      leadId: index >= 3 && index < 5 ? ids.leads[index] : null,
      appointmentId: index === 5 ? ids.appointments[0] : null,
      clientId: index < 2 ? ids.clients[index] : null,
      authorId: authorId ?? null,
      isPinned: index === 0
    }))
  });

  return ids.internalNotes.length;
}

async function clearDemoData(): Promise<DemoCounts> {
  const counts: DemoCounts = {};

  counts.aiMessages = (await prisma.aIMessage.deleteMany({
    where: {
      OR: [
        { conversationId: { in: ids.aiConversations } },
        { content: { contains: DEMO_MARKER } }
      ]
    }
  })).count;
  counts.notifications = (await prisma.notification.deleteMany({
    where: {
      OR: [
        { id: { in: ids.notifications } },
        { body: { contains: DEMO_MARKER } }
      ]
    }
  })).count;
  counts.timelineEvents = (await prisma.caseTimelineEvent.deleteMany({
    where: {
      OR: [
        { id: { in: ids.timelineEvents } },
        { description: { contains: DEMO_MARKER } }
      ]
    }
  })).count;
  counts.internalNotes = (await prisma.internalNote.deleteMany({
    where: {
      OR: [
        { id: { in: ids.internalNotes } },
        { content: { contains: DEMO_MARKER } }
      ]
    }
  })).count;
  counts.tasks = (await prisma.task.deleteMany({
    where: {
      OR: [
        { id: { in: ids.tasks } },
        { description: { contains: DEMO_MARKER } }
      ]
    }
  })).count;
  counts.hearings = (await prisma.hearing.deleteMany({
    where: {
      OR: [
        { id: { in: ids.hearings } },
        { notes: { contains: DEMO_MARKER } }
      ]
    }
  })).count;
  counts.documents = (await prisma.document.deleteMany({
    where: {
      OR: [
        { id: { in: ids.documents } },
        { notes: { contains: DEMO_MARKER } },
        { fileUrl: { contains: DEMO_MARKER } }
      ]
    }
  })).count;
  counts.aiConversations = (await prisma.aIConversation.deleteMany({
    where: {
      OR: [
        { id: { in: ids.aiConversations } },
        { internalNote: { contains: DEMO_MARKER } },
        { sourcePath: { contains: DEMO_MARKER } }
      ]
    }
  })).count;
  counts.appointments = (await prisma.appointment.deleteMany({
    where: {
      OR: [
        { id: { in: ids.appointments } },
        { note: { contains: DEMO_MARKER } },
        { adminNote: { contains: DEMO_MARKER } }
      ]
    }
  })).count;
  counts.cases = (await prisma.clientCase.deleteMany({
    where: {
      OR: [
        { id: { in: ids.cases } },
        { description: { contains: DEMO_MARKER } },
        { notes: { contains: DEMO_MARKER } }
      ]
    }
  })).count;
  counts.leads = (await prisma.lead.deleteMany({
    where: {
      OR: [
        { id: { in: ids.leads } },
        { internalNote: { contains: DEMO_MARKER } },
        { sourcePath: { contains: DEMO_MARKER } }
      ]
    }
  })).count;
  counts.clients = (await prisma.user.deleteMany({
    where: {
      OR: [
        { id: { in: ids.clients } },
        { email: { in: demoClientEmails } },
        { notes: { contains: DEMO_MARKER } }
      ]
    }
  })).count;

  return counts;
}

type AssignmentUsers = {
  primary: { id: string; name: string | null; email: string } | null;
  lawyers: Array<{ id: string; name: string | null; email: string }>;
  report: string[];
};

async function findAssignmentUsers(): Promise<AssignmentUsers> {
  const candidates = await prisma.user.findMany({
    where: { role: { in: [Role.SUPER_ADMIN, Role.ADMIN, Role.LAWYER] }, isActive: true },
    select: { id: true, name: true, email: true, role: true },
    orderBy: [{ role: "asc" }, { createdAt: "asc" }]
  });
  const preferredNames = [
    ["raşit", "rasit", "şengün", "sengun"],
    ["polat", "hacıalioğlu", "hacialioglu"],
    ["arif", "aslan"]
  ];
  const selected: Array<{ id: string; name: string | null; email: string }> = [];

  for (const names of preferredNames) {
    const found = candidates.find((user) => {
      const label = `${user.name ?? ""} ${user.email}`.toLocaleLowerCase("tr-TR");
      return names.some((name) => label.includes(name));
    });
    if (found && !selected.some((user) => user.id === found.id)) selected.push(found);
  }

  for (const candidate of candidates) {
    if (selected.length >= 3) break;
    if (!selected.some((user) => user.id === candidate.id)) selected.push(candidate);
  }

  return {
    primary: selected[0] ?? null,
    lawyers: selected,
    report: selected.length
      ? selected.map((user, index) => `${index + 1}. ${user.name ?? user.email}`)
      : ["Atanacak aktif admin/avukat bulunamadı; demo kayıtlar atamasız oluşturuldu."]
  };
}

function lawyerForIndex(users: AssignmentUsers, index: number) {
  if (!users.lawyers.length) return null;
  return users.lawyers[index % users.lawyers.length];
}

function assertLocalSqlite() {
  if (process.env.NODE_ENV === "production") {
    throw new Error("Presentation demo seed is blocked when NODE_ENV=production.");
  }

  const databaseUrl = process.env.DATABASE_URL ?? "";
  if (!databaseUrl.startsWith("file:")) {
    throw new Error("Presentation demo seed only works with local SQLite DATABASE_URL=file:...");
  }
}

function parseMode(value?: string): SeedMode {
  if (value === "clear" || value === "seed") return value;
  throw new Error("Usage: tsx scripts/seed-presentation-demo.ts <seed|clear>");
}

function loadDotEnv() {
  const envPath = path.join(process.cwd(), ".env");
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const match = trimmed.match(/^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);
    if (!match) continue;
    const [, key, rawValue] = match;
    if (process.env[key] !== undefined) continue;
    process.env[key] = rawValue.replace(/^['"]|['"]$/g, "");
  }
}

function startOfDay(value: Date) {
  const next = new Date(value);
  next.setHours(0, 0, 0, 0);
  return next;
}

function addDays(value: Date, days: number) {
  const next = new Date(value);
  next.setDate(next.getDate() + days);
  return next;
}

function addHours(value: Date, hours: number) {
  const next = new Date(value);
  next.setHours(next.getHours() + hours);
  return next;
}

function pad(value: number) {
  return String(value).padStart(2, "0");
}

function slugFromTitle(value: string) {
  return value
    .toLocaleLowerCase("tr-TR")
    .replace(/ğ/g, "g")
    .replace(/ü/g, "u")
    .replace(/ş/g, "s")
    .replace(/ı/g, "i")
    .replace(/ö/g, "o")
    .replace(/ç/g, "c")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
