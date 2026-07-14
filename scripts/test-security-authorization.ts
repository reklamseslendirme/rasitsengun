import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { SignJWT } from "jose";
import { NextRequest } from "next/server";
import { PrismaClient } from "@prisma/client";
import { proxy } from "../proxy";
import { sessionCookieName } from "../lib/auth/constants";
import { authSecretBytes } from "../lib/auth/secret";
import {
  activeSessionUserWhere,
  appointmentAccessWhere,
  caseAccessWhere,
  documentAccessWhere,
  notificationAccessWhere
} from "../lib/auth/ownership";
import { safeClientActionPath, safeInternalRedirectPath } from "../lib/auth/redirects";
import { canAssignRole, canManageUserRecord } from "../lib/auth/roles";
import { isPresentationModeEnabledForHost } from "../lib/presentation-mode";
import { leadSchema } from "../lib/validations/lead";

loadDotEnv();
assert.ok(process.env.DATABASE_URL?.startsWith("file:"), "Authorization security tests require local SQLite.");

const prisma = new PrismaClient();
const marker = "SECURITY_AUTH_TEST_20260714";
const ids = {
  clientA: `${marker}_client_a`,
  clientB: `${marker}_client_b`,
  lawyerA: `${marker}_lawyer_a`,
  lawyerB: `${marker}_lawyer_b`,
  caseA: `${marker}_case_a`,
  caseB: `${marker}_case_b`,
  documentA: `${marker}_document_a`,
  documentB: `${marker}_document_b`,
  appointmentA: `${marker}_appointment_a`,
  appointmentB: `${marker}_appointment_b`,
  notificationA: `${marker}_notification_a`,
  notificationB: `${marker}_notification_b`
};

let assertions = 0;
const check = (condition: unknown, message: string) => {
  assert.ok(condition, message);
  assertions += 1;
};

async function main() {
  const previous = snapshotEnv();
  try {
    await cleanup();
    await seed();
    await verifyPolicies();
    await verifyOwnership();
    await verifyProxy();
    console.log(`Authorization security tests passed (${assertions} scenarios).`);
  } finally {
    restoreEnv(previous);
    await cleanup();
    await prisma.$disconnect();
  }
}

async function verifyPolicies() {
  check(safeInternalRedirectPath("/admin/leads?status=new", ["/admin"]) === "/admin/leads?status=new", "Internal admin redirect should be accepted.");
  check(safeInternalRedirectPath("https://example.com/admin", ["/admin"]) === "", "Absolute redirect must be rejected.");
  check(safeInternalRedirectPath("//example.com/admin", ["/admin"]) === "", "Protocol-relative redirect must be rejected.");
  check(safeInternalRedirectPath("/%5cexample.com/admin", ["/admin"]) === "", "Encoded backslash redirect must be rejected.");
  check(safeInternalRedirectPath("/admin/%0d%0aX-Test", ["/admin"]) === "", "Encoded control characters must be rejected.");
  check(safeClientActionPath("/admin/leads") === "/panel/bildirimlerim", "Client notification must not link to admin routes.");
  check(canAssignRole("ADMIN", "SUPER_ADMIN") === false, "ADMIN must not grant SUPER_ADMIN.");
  check(canAssignRole("SUPER_ADMIN", "SUPER_ADMIN") === true, "SUPER_ADMIN may manage the top role.");
  check(canManageUserRecord("ADMIN", "SUPER_ADMIN") === false, "ADMIN must not modify SUPER_ADMIN records.");
  assert.throws(() => authSecretBytes({ NODE_ENV: "production" }), /not configured/i);
  assertions += 1;

  const publicLead = leadSchema.parse({
    fullName: "Güvenlik Testi",
    phone: "05000000001",
    email: "security@example.test",
    city: "İstanbul",
    district: "Üsküdar",
    category: "Test",
    summary: "Bu yalnızca güvenli form doğrulama testidir.",
    urgency: "LOW",
    kvkkConsent: "on",
    legalDisclaimerConsent: "on",
    role: "SUPER_ADMIN",
    clientId: ids.clientB
  });
  check(!("role" in publicLead) && !("clientId" in publicLead), "Public form must strip role and owner identifiers.");

  Object.assign(process.env, { PRESENTATION_MODE: "true", NODE_ENV: "production" });
  check(isPresentationModeEnabledForHost("127.0.0.1") === false, "Presentation mode must fail closed in production.");
}

async function verifyOwnership() {
  const clientA = { sub: ids.clientA, role: "CLIENT" as const };
  const lawyerA = { sub: ids.lawyerA, role: "LAWYER" as const };
  const admin = { sub: `${marker}_admin`, role: "ADMIN" as const };

  check(await exists("clientCase", caseAccessWhere(clientA, ids.caseA)), "Client A should read own case.");
  check(!(await exists("clientCase", caseAccessWhere(clientA, ids.caseB))), "Client A must not read Client B case.");
  check(await exists("document", documentAccessWhere(clientA, ids.documentA)), "Client A should read own document.");
  check(!(await exists("document", documentAccessWhere(clientA, ids.documentB))), "Client A must not read Client B document.");
  check(!(await exists("appointment", appointmentAccessWhere(clientA, ids.appointmentB))), "Client A must not read Client B appointment.");
  check(!(await exists("notification", notificationAccessWhere(clientA, ids.notificationB))), "Client A must not read Client B notification.");
  check(await exists("clientCase", caseAccessWhere(lawyerA, ids.caseA)), "Assigned lawyer should read assigned case.");
  check(!(await exists("clientCase", caseAccessWhere(lawyerA, ids.caseB))), "Lawyer must not read another lawyer case.");
  check(!(await exists("document", documentAccessWhere(lawyerA, ids.documentB))), "Lawyer must not read another lawyer document.");
  check(await exists("document", documentAccessWhere(admin, ids.documentB)), "Admin should read managed documents.");
  check(!(await exists("clientCase", { id: ids.caseB, clientId: ids.clientA })), "Forged caseId must not satisfy client ownership.");
  check(await exists("user", activeSessionUserWhere({ sub: ids.clientA, email: "security-client-a@example.test" })), "Active matching session user should resolve.");
  await prisma.user.update({ where: { id: ids.clientA }, data: { isActive: false } });
  check(!(await exists("user", activeSessionUserWhere({ sub: ids.clientA, email: "security-client-a@example.test" }))), "Inactive user session must be rejected.");
  await prisma.user.update({ where: { id: ids.clientA }, data: { isActive: true } });
}

async function verifyProxy() {
  Object.assign(process.env, { AUTH_SECRET: "security-test-secret-value", NODE_ENV: "development", PRESENTATION_MODE: "false" });
  for (const key of ["VERCEL", "NETLIFY", "CF_PAGES", "RENDER", "RAILWAY_ENVIRONMENT", "FLY_APP_NAME"]) delete process.env[key];

  const anonymous = await proxy(new NextRequest("http://127.0.0.1:3000/admin"));
  check(anonymous.status === 307 && new URL(anonymous.headers.get("location") ?? "", "http://127.0.0.1").pathname === "/giris", "Anonymous admin request must redirect to login.");

  const clientToken = await new SignJWT({ sub: ids.clientA, email: "security-client-a@example.test", role: "CLIENT" })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("5m")
    .sign(authSecretBytes());
  const clientAdmin = await proxy(new NextRequest("http://127.0.0.1:3000/admin", { headers: { cookie: `${sessionCookieName}=${clientToken}` } }));
  check(clientAdmin.status === 307 && new URL(clientAdmin.headers.get("location") ?? "", "http://127.0.0.1").pathname === "/panel", "Client must be rejected from admin route.");

  process.env.PRESENTATION_MODE = "true";
  const presentationWrite = await proxy(new NextRequest("http://127.0.0.1:3000/admin/leads", { method: "POST" }));
  check(presentationWrite.status === 403, "Presentation admin writes must be blocked.");
  const publicWrite = await proxy(new NextRequest("http://127.0.0.1:3000/on-gorusme", { method: "POST" }));
  check(publicWrite.status === 403, "Presentation public form writes must be blocked.");
  const directUpload = await proxy(new NextRequest("http://127.0.0.1:3000/uploads/client-documents/known.pdf"));
  check(directUpload.status === 404, "Direct local upload URL must be inaccessible.");
}

async function exists(model: "user" | "clientCase" | "document" | "appointment" | "notification", where: object | null) {
  if (!where) return false;
  const delegate = prisma[model] as unknown as { findFirst(args: { where: object; select: { id: true } }): Promise<{ id: string } | null> };
  return Boolean(await delegate.findFirst({ where, select: { id: true } }));
}

async function seed() {
  await prisma.user.createMany({
    data: [
      { id: ids.clientA, name: "Security Client A", email: "security-client-a@example.test", role: "CLIENT" },
      { id: ids.clientB, name: "Security Client B", email: "security-client-b@example.test", role: "CLIENT" },
      { id: ids.lawyerA, name: "Security Lawyer A", email: "security-lawyer-a@example.test", role: "LAWYER" },
      { id: ids.lawyerB, name: "Security Lawyer B", email: "security-lawyer-b@example.test", role: "LAWYER" }
    ]
  });
  await prisma.clientCase.createMany({
    data: [
      { id: ids.caseA, clientId: ids.clientA, assignedLawyerId: ids.lawyerA, title: "Security Case A", category: "Test", description: marker },
      { id: ids.caseB, clientId: ids.clientB, assignedLawyerId: ids.lawyerB, title: "Security Case B", category: "Test", description: marker }
    ]
  });
  await prisma.document.createMany({
    data: [
      { id: ids.documentA, clientId: ids.clientA, caseId: ids.caseA, fileName: "a.pdf", fileUrl: "/uploads/security/a.pdf", mimeType: "application/pdf", size: 10, documentType: "Test" },
      { id: ids.documentB, clientId: ids.clientB, caseId: ids.caseB, fileName: "b.pdf", fileUrl: "/uploads/security/b.pdf", mimeType: "application/pdf", size: 10, documentType: "Test" }
    ]
  });
  await prisma.appointment.createMany({
    data: [
      { id: ids.appointmentA, clientId: ids.clientA, assignedLawyerId: ids.lawyerA, fullName: "Security Client A", phone: "05000000001", appointmentType: "PHONE", preferredDate: new Date(), preferredTime: "10:00", legalCategory: "Test" },
      { id: ids.appointmentB, clientId: ids.clientB, assignedLawyerId: ids.lawyerB, fullName: "Security Client B", phone: "05000000002", appointmentType: "PHONE", preferredDate: new Date(), preferredTime: "11:00", legalCategory: "Test" }
    ]
  });
  await prisma.notification.createMany({
    data: [
      { id: ids.notificationA, userId: ids.clientA, title: marker, body: "A" },
      { id: ids.notificationB, userId: ids.clientB, title: marker, body: "B" }
    ]
  });
}

async function cleanup() {
  await prisma.notification.deleteMany({ where: { id: { in: [ids.notificationA, ids.notificationB] } } });
  await prisma.document.deleteMany({ where: { id: { in: [ids.documentA, ids.documentB] } } });
  await prisma.appointment.deleteMany({ where: { id: { in: [ids.appointmentA, ids.appointmentB] } } });
  await prisma.clientCase.deleteMany({ where: { id: { in: [ids.caseA, ids.caseB] } } });
  await prisma.user.deleteMany({ where: { id: { in: [ids.clientA, ids.clientB, ids.lawyerA, ids.lawyerB] } } });
}

function loadDotEnv() {
  if (process.env.DATABASE_URL || !existsSync(".env")) return;
  for (const line of readFileSync(".env", "utf8").split(/\r?\n/)) {
    const match = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (!match) continue;
    process.env[match[1]] = match[2].trim().replace(/^['"]|['"]$/g, "");
  }
}

function snapshotEnv() {
  return Object.fromEntries(["AUTH_SECRET", "NODE_ENV", "PRESENTATION_MODE", "VERCEL", "NETLIFY", "CF_PAGES", "RENDER", "RAILWAY_ENVIRONMENT", "FLY_APP_NAME"].map((key) => [key, process.env[key]]));
}

function restoreEnv(snapshot: Record<string, string | undefined>) {
  for (const [key, value] of Object.entries(snapshot)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}

void main().catch((error) => {
  console.error(error instanceof Error ? error.message : "Authorization security tests failed.");
  process.exitCode = 1;
});
