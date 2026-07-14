import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { PrismaClient } from "@prisma/client";
import type { StorageProvider } from "../lib/storage/types";
import { persistUploadedFile, StorageCompensationError } from "../lib/storage/compensation";
import {
  appointmentSlot,
  assertFutureAppointment,
  canTransitionAppointmentStatus,
  canTransitionCaseStatus,
  canTransitionHearingStatus,
  canTransitionLeadStatus,
  canTransitionTaskStatus,
  isOperationalCase,
  isRecentDuplicateAppointment,
  isRecentDuplicateLead,
  normalizeEmail,
  normalizePhone,
  safeNotificationActionPath
} from "../lib/workflows/integrity";
import {
  convertLeadToAppointmentRecord,
  convertLeadToCaseRecord,
  convertLeadToClientRecord
} from "../lib/workflows/lead-conversion";

loadDotEnv();
assert.ok((process.env.DATABASE_URL ?? "").startsWith("file:"), "Critical workflow tests require local SQLite.");

const db = new PrismaClient();
const marker = "CRITICAL_WORKFLOW_TEST_2026";
let assertions = 0;

function check(condition: unknown, message: string) {
  assert.ok(condition, message);
  assertions += 1;
}

async function main() {
  try {
    await cleanup();
    verifyPurePolicies();
    await verifyLeadTransactions();
    await verifyStorageCompensation();
    verifyActionContracts();
    console.log(`Critical workflow integrity tests passed (${assertions} scenarios).`);
  } finally {
    await cleanup();
    await db.$disconnect();
  }
}

function verifyPurePolicies() {
  check(normalizeEmail("  Demo.Client@Example.TEST ") === "demo.client@example.test", "Email must be normalized.");
  check(normalizePhone("0532 669 20 91") === "+905326692091", "Local phone must be normalized.");
  check(normalizePhone("+90 (532) 669 20 91") === "+905326692091", "Country-code phone must be normalized.");
  check(appointmentSlot("2026-07-20", "9:05").time === "09:05", "Appointment time must be normalized.");
  assert.throws(() => appointmentSlot("2026-02-31", "10:00"), /integrity/i);
  assertions += 1;
  assert.throws(() => appointmentSlot("2026-07-20", "25:00"), /integrity/i);
  assertions += 1;
  assert.throws(() => assertFutureAppointment("2020-01-01", "10:00", new Date("2026-07-14T10:00:00+03:00")), /integrity/i);
  assertions += 1;

  check(isRecentDuplicateLead(
    { phone: "0532 669 20 91", email: "A@EXAMPLE.TEST", category: "Tapu", summary: "Ayni basvuru ozeti" },
    { phone: "+90 532 669 20 91", email: "a@example.test", category: " tapu ", summary: "Ayni   basvuru ozeti" }
  ), "Equivalent lead submission must be detected.");
  check(!isRecentDuplicateLead(
    { phone: "0532 669 20 91", email: null, category: "Tapu", summary: "Birinci basvuru" },
    { phone: "0532 669 20 91", category: "Tapu", summary: "Farkli ve yeni basvuru" }
  ), "Different applications from the same person must remain possible.");
  check(isRecentDuplicateAppointment(
    { phone: "0500 000 00 01", email: null, preferredDate: new Date(2026, 6, 20), preferredTime: "10:00", legalCategory: "Aile" },
    { phone: "+905000000001", preferredDate: "2026-07-20", preferredTime: "10:00", legalCategory: "aile" }
  ), "Equivalent appointment submission must be detected.");

  check(canTransitionLeadStatus("new", "reviewing"), "New lead may enter review.");
  check(!canTransitionLeadStatus("case_opened", "new"), "Opened case lead must not move backwards.");
  check(canTransitionAppointmentStatus("PENDING", "APPROVED"), "Pending appointment may be approved.");
  check(!canTransitionAppointmentStatus("CANCELLED", "COMPLETED"), "Cancelled appointment must remain terminal.");
  check(canTransitionAppointmentStatus("COMPLETED", "COMPLETED"), "Same appointment status must be a no-op.");
  check(canTransitionCaseStatus("ACTIVE", "CLOSED"), "Active case may be closed.");
  check(!canTransitionCaseStatus("CLOSED", "ACTIVE"), "Closed case must not reopen implicitly.");
  check(canTransitionTaskStatus("open", "in_progress"), "Open task may start.");
  check(!canTransitionTaskStatus("done", "open"), "Completed task must not reopen implicitly.");
  check(canTransitionHearingStatus("postponed", "scheduled"), "Postponed hearing may be rescheduled.");
  check(!canTransitionHearingStatus("cancelled", "completed"), "Cancelled hearing must remain terminal.");
  check(isOperationalCase({ isActive: true, status: "ACTIVE" }), "Active case must accept operations.");
  check(!isOperationalCase({ isActive: false, status: "CLOSED" }), "Closed case must reject new operations.");
  check(safeNotificationActionPath("/panel/dosyalarim", "CLIENT") === "/panel/dosyalarim", "Client panel link must be accepted.");
  assert.throws(() => safeNotificationActionPath("https://example.com", "CLIENT"), /integrity/i);
  assertions += 1;
  assert.throws(() => safeNotificationActionPath("/admin/dosyalar", "CLIENT"), /integrity/i);
  assertions += 1;
}

async function verifyLeadTransactions() {
  await db.lead.create({ data: leadData(`${marker}_client`, "critical-client@example.test", "0500 000 00 01") });
  const first = await convertLeadToClientRecord(db, `${marker}_client`);
  const second = await convertLeadToClientRecord(db, `${marker}_client`);
  check(!first.idempotent && second.idempotent, "Repeated lead-to-client conversion must be idempotent.");
  check(first.client.id === second.client.id, "Repeated conversion must return the same client.");
  check(await db.user.count({ where: { email: "critical-client@example.test" } }) === 1, "Repeated conversion must not duplicate clients.");
  const linkedLead = await db.lead.findUniqueOrThrow({ where: { id: `${marker}_client` } });
  check(linkedLead.convertedClientId === first.client.id && linkedLead.status === "client_converted", "Lead and client link must be consistent.");

  await db.lead.create({ data: leadData(`${marker}_appointment`, "critical-appointment@example.test", "0500 000 00 02") });
  const appointmentInput = {
    leadId: `${marker}_appointment`,
    appointmentType: "OFFICE" as const,
    preferredDate: new Date(2026, 6, 25),
    preferredTime: "11:00"
  };
  const appointmentFirst = await convertLeadToAppointmentRecord(db, appointmentInput);
  const appointmentSecond = await convertLeadToAppointmentRecord(db, appointmentInput);
  check(!appointmentFirst.idempotent && appointmentSecond.idempotent, "Repeated lead-to-appointment conversion must be idempotent.");
  check(appointmentFirst.appointment.id === appointmentSecond.appointment.id, "Repeated appointment conversion must reuse the same record.");
  check(await db.appointment.count({ where: { leadId: `${marker}_appointment` } }) === 1, "Repeated conversion must not duplicate appointments.");

  await db.lead.create({ data: leadData(`${marker}_case`, "critical-case@example.test", "0500 000 00 03") });
  const caseInput = {
    leadId: `${marker}_case`,
    title: "Critical workflow case",
    description: "Deterministic local transaction test case.",
    caseNumber: `${marker}-CASE-01`
  };
  const caseFirst = await convertLeadToCaseRecord(db, caseInput);
  const caseSecond = await convertLeadToCaseRecord(db, caseInput);
  check(!caseFirst.idempotent && caseSecond.idempotent, "Repeated lead-to-case conversion must be idempotent.");
  check(caseFirst.clientCase.id === caseSecond.clientCase.id, "Repeated case conversion must reuse the same record.");
  check(await db.clientCase.count({ where: { leadId: `${marker}_case` } }) === 1, "Repeated conversion must not duplicate cases.");

  const existingClient = await db.user.create({
    data: { id: `${marker}_existing_client`, name: marker, email: "critical-existing@example.test", role: "CLIENT" }
  });
  await db.clientCase.create({
    data: { id: `${marker}_existing_case`, clientId: existingClient.id, title: marker, category: marker, description: marker, caseNumber: `${marker}-DUPLICATE` }
  });
  await db.lead.create({ data: leadData(`${marker}_rollback`, "critical-rollback@example.test", "0500 000 00 04") });
  await assert.rejects(() => convertLeadToCaseRecord(db, {
    leadId: `${marker}_rollback`,
    title: "Rollback case",
    description: "Client creation must roll back with the case transaction.",
    caseNumber: `${marker}-DUPLICATE`
  }), /integrity/i);
  assertions += 1;
  check(await db.user.count({ where: { email: "critical-rollback@example.test" } }) === 0, "Failed case conversion must not leave a half-created client.");
  const rollbackLead = await db.lead.findUniqueOrThrow({ where: { id: `${marker}_rollback` } });
  check(!rollbackLead.convertedClientId && !rollbackLead.convertedCaseId && rollbackLead.status === "new", "Failed conversion must leave lead state unchanged.");

  await db.user.create({ data: { id: `${marker}_admin`, name: marker, email: "critical-conflict@example.test", role: "ADMIN" } });
  await db.lead.create({ data: leadData(`${marker}_conflict`, "critical-conflict@example.test", "0500 000 00 05") });
  await assert.rejects(() => convertLeadToClientRecord(db, `${marker}_conflict`), /integrity/i);
  assertions += 1;
  const conflictLead = await db.lead.findUniqueOrThrow({ where: { id: `${marker}_conflict` } });
  check(conflictLead.convertedClientId === null, "Conflicting account must not be linked as a client.");

  await assert.rejects(() => db.clientCase.create({
    data: { id: `${marker}_forged_case`, clientId: `${marker}_missing_client`, title: marker, category: marker, description: marker }
  }));
  assertions += 1;
}

async function verifyStorageCompensation() {
  let deletedKey = "";
  const provider: StorageProvider = {
    upload: async () => ({ fileName: "test.pdf", fileUrl: "/uploads/documents/test.pdf", storageKey: "documents/11111111-1111-4111-8111-111111111111.pdf", mimeType: "application/pdf", size: 5 }),
    delete: async (key) => { deletedKey = key; }
  };
  await assert.rejects(() => persistUploadedFile({
    provider,
    file: new File(["test"], "test.pdf", { type: "application/pdf" }),
    persist: async () => { throw new Error("metadata failed"); }
  }), StorageCompensationError);
  assertions += 1;
  check(deletedKey.endsWith(".pdf"), "Metadata failure must delete the uploaded object.");

  let cleanupReported = false;
  const failingCleanup: StorageProvider = {
    ...provider,
    delete: async () => { throw new Error("cleanup failed"); }
  };
  await assert.rejects(
    () => persistUploadedFile({
      provider: failingCleanup,
      file: new File(["test"], "test.pdf", { type: "application/pdf" }),
      persist: async () => { throw new Error("metadata failed"); },
      onCleanupFailure: async () => { cleanupReported = true; }
    }),
    (error: unknown) => error instanceof StorageCompensationError && error.cleanupFailed
  );
  assertions += 1;
  check(cleanupReported, "Cleanup failure must trigger safe reporting.");

  deletedKey = "";
  const saved = await persistUploadedFile({
    provider,
    file: new File(["test"], "test.pdf", { type: "application/pdf" }),
    persist: async (stored) => stored.fileName
  });
  check(saved === "test.pdf" && deletedKey === "", "Successful metadata persistence must not delete storage.");
}

function verifyActionContracts() {
  const adminCrm = readFileSync("app/actions/admin-crm-actions.ts", "utf8");
  const priority = readFileSync("app/actions/priority4-actions.ts", "utf8");
  const events = readFileSync("lib/integrations/events.ts", "utf8");
  check(adminCrm.indexOf("ensureLeadAccess(session, leadId)") < adminCrm.indexOf("convertLeadToClientRecord(db, leadId)"), "Lead conversion must authorize before mutation.");
  check(adminCrm.includes("case_client_change_forbidden"), "Case updates must reject uncontrolled client moves.");
  check(priority.includes("case_not_operational"), "Closed cases must reject new task and hearing operations.");
  check(priority.includes("safeNotificationActionPath"), "Notification links must use centralized internal-path validation.");
  check(priority.includes("ensureNotificationEntityTarget"), "Client notification entities must be ownership checked.");
  check(events.includes("catch") && events.includes("return null"), "Notification adapter failure must not roll back the main mutation.");
  check(adminCrm.indexOf("convertLeadToClientRecord(db, leadId)") < adminCrm.indexOf("lead.convert.client"), "Conversion audit must occur after successful mutation.");
  check(adminCrm.includes("isPresentationRequest"), "Critical admin actions must preserve presentation write protection.");
}

function leadData(id: string, email: string, phone: string) {
  return {
    id,
    fullName: marker,
    phone,
    email,
    city: "Istanbul",
    category: "Test",
    summary: "Deterministic critical workflow integrity test record.",
    kvkkConsent: true,
    legalDisclaimerConsent: true
  };
}

async function cleanup() {
  await db.documentAnalysis.deleteMany({ where: { document: { fileName: { contains: marker } } } });
  await db.document.deleteMany({ where: { OR: [{ fileName: { contains: marker } }, { notes: { contains: marker } }] } });
  await db.caseTimelineEvent.deleteMany({ where: { title: { contains: marker } } });
  await db.task.deleteMany({ where: { title: { contains: marker } } });
  await db.hearing.deleteMany({ where: { title: { contains: marker } } });
  await db.clientCase.deleteMany({ where: { OR: [{ id: { startsWith: marker } }, { title: { contains: marker } }] } });
  await db.appointment.deleteMany({ where: { OR: [{ id: { startsWith: marker } }, { leadId: { startsWith: marker } }] } });
  await db.consentLog.deleteMany({ where: { leadId: { startsWith: marker } } });
  await db.lead.deleteMany({ where: { id: { startsWith: marker } } });
  await db.user.deleteMany({ where: { OR: [{ id: { startsWith: marker } }, { email: { startsWith: "critical-" } }] } });
}

function loadDotEnv() {
  if (process.env.DATABASE_URL || !existsSync(".env")) return;
  for (const line of readFileSync(".env", "utf8").split(/\r?\n/)) {
    const match = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (!match) continue;
    process.env[match[1]] = match[2].trim().replace(/^['"]|['"]$/g, "");
  }
}

void main().catch((error) => {
  console.error(error instanceof Error ? error.message : "Critical workflow tests failed.");
  process.exitCode = 1;
});
