import "server-only";

import type { Role } from "@prisma/client";
import { jwtVerify, SignJWT } from "jose";
import { cookies, headers } from "next/headers";
import { legacySessionCookieNames, sessionCookieName } from "@/lib/auth/constants";
import { authSecretBytes } from "@/lib/auth/secret";
import { activeSessionUserWhere } from "@/lib/auth/ownership";
import { db } from "@/lib/db/prisma";
import { demoClientPresentationEmail, isPresentationModeEnabledForHost, presentationHeaderName } from "@/lib/presentation-mode";

export { legacySessionCookieNames, sessionCookieName };

export type SessionPayload = {
  sub: string;
  email: string;
  name?: string | null;
  role: Role;
};

const validRoles = new Set<Role>(["SUPER_ADMIN", "ADMIN", "LAWYER", "ASSISTANT", "EDITOR", "CLIENT"]);

async function shouldUseSecureCookie() {
  const headerStore = await headers();
  const host = headerStore.get("host") ?? "";
  const forwardedProto = headerStore.get("x-forwarded-proto") ?? "";
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL ?? "";
  const isLocalHost = host.startsWith("localhost") || host.startsWith("127.0.0.1");
  if (isLocalHost) return false;
  return process.env.NODE_ENV === "production" && (forwardedProto === "https" || siteUrl.startsWith("https://"));
}

export async function sessionCookieOptions(maxAge = 60 * 60 * 8) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: await shouldUseSecureCookie(),
    path: "/",
    maxAge
  };
}

export async function signSession(payload: SessionPayload) {
  return new SignJWT({ ...payload })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("8h")
    .sign(authSecretBytes());
}

export async function verifySessionToken(token: string): Promise<SessionPayload | null> {
  try {
    const { payload } = await jwtVerify(token, authSecretBytes());
    if (typeof payload.sub !== "string" || typeof payload.email !== "string" || !validRoles.has(payload.role as Role)) return null;
    return {
      sub: payload.sub,
      email: payload.email,
      name: typeof payload.name === "string" ? payload.name : null,
      role: payload.role as Role
    };
  } catch {
    return null;
  }
}

export async function setSessionCookie(payload: SessionPayload) {
  const token = await signSession(payload);
  const cookieStore = await cookies();

  cookieStore.set(sessionCookieName, token, await sessionCookieOptions());
  for (const cookieName of legacySessionCookieNames) {
    cookieStore.set(cookieName, "", await sessionCookieOptions(0));
  }
}

export async function clearSessionCookie() {
  const cookieStore = await cookies();
  cookieStore.set(sessionCookieName, "", await sessionCookieOptions(0));
  for (const cookieName of legacySessionCookieNames) {
    cookieStore.set(cookieName, "", await sessionCookieOptions(0));
  }
}

export async function auth() {
  const headerStore = await headers();
  const presentation = await presentationSession(headerStore);
  if (presentation) return presentation;

  const cookieStore = await cookies();
  const token = cookieStore.get(sessionCookieName)?.value;
  if (!token) return null;
  const verified = await verifySessionToken(token);
  if (!verified) return null;

  const user = await db.user.findFirst({
    where: activeSessionUserWhere(verified),
    select: { id: true, email: true, name: true, role: true, isActive: true }
  });
  if (!user) return null;
  return { sub: user.id, email: user.email, name: user.name, role: user.role };
}

async function presentationSession(headerStore: Awaited<ReturnType<typeof headers>>): Promise<SessionPayload | null> {
  const routeKind = headerStore.get(presentationHeaderName);
  if (!routeKind || !isPresentationModeEnabledForHost(headerStore.get("host"))) return null;

  if (routeKind === "admin") {
    return {
      sub: "presentation-super-admin",
      email: "presentation.admin@example.test",
      name: "Av. Raşit ŞENGÜN",
      role: "SUPER_ADMIN"
    };
  }

  if (routeKind === "panel") {
    const demoClient = await db.user.findUnique({
      where: { email: demoClientPresentationEmail() },
      select: { id: true, email: true, name: true, role: true }
    });

    if (!demoClient || demoClient.role !== "CLIENT") return null;
    return {
      sub: demoClient.id,
      email: demoClient.email,
      name: demoClient.name,
      role: demoClient.role
    };
  }

  return null;
}
