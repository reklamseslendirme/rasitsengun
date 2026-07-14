import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db/prisma";
import { verifyPassword } from "@/lib/auth/password";
import { canAccessAdmin } from "@/lib/auth/roles";
import { legacySessionCookieNames, sessionCookieName, signSession } from "@/lib/auth/session";
import { writeAuditLog } from "@/lib/security/audit";
import { isPathWithin, safeInternalRedirectPath } from "@/lib/auth/redirects";
import { checkRateLimit } from "@/lib/security/rate-limit";

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8),
  next: z.string().optional()
});

export async function POST(request: NextRequest) {
  const formData = await request.formData();
  const parsed = loginSchema.safeParse({
    email: formData.get("email"),
    password: formData.get("password"),
    next: formData.get("next")
  });

  if (!parsed.success) {
    return redirectToLogin(request, String(formData.get("next") ?? ""));
  }

  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || request.headers.get("x-real-ip") || request.nextUrl.hostname;
  const rate = checkRateLimit(`login:${ip}:${parsed.data.email.toLowerCase()}`, 8, 10 * 60_000);
  if (!rate.allowed) return redirectToLogin(request, parsed.data.next);

  const user = await db.user.findUnique({ where: { email: parsed.data.email } });
  if (!user?.passwordHash || !user.isActive) {
    return redirectToLogin(request, parsed.data.next);
  }

  const isValid = await verifyPassword(parsed.data.password, user.passwordHash);
  if (!isValid) {
    return redirectToLogin(request, parsed.data.next);
  }

  const defaultPath = canAccessAdmin(user.role) ? "/admin" : "/panel";
  const nextPath = safeInternalRedirectPath(parsed.data.next, ["/admin", "/panel"]);
  const targetPath =
    nextPath &&
    ((isPathWithin(nextPath, "/admin") && canAccessAdmin(user.role)) ||
      (isPathWithin(nextPath, "/panel") && user.role === "CLIENT"))
      ? nextPath
      : defaultPath;

  const targetUrl = new URL(targetPath, request.url);
  const response = loginSuccessResponse(targetUrl);
  const token = await signSession({
    sub: user.id,
    email: user.email,
    name: user.name,
    role: user.role
  });
  const cookieOptions = sessionCookieOptionsForRequest(request);
  response.cookies.set(sessionCookieName, token, cookieOptions);
  for (const cookieName of legacySessionCookieNames) {
    response.cookies.set(cookieName, "", { ...cookieOptions, maxAge: 0 });
  }

  await writeAuditLog({
    actorId: user.id,
    action: "auth.login",
    entityType: "User",
    entityId: user.id
  });

  return response;
}

function loginSuccessResponse(targetUrl: URL) {
  const response = NextResponse.redirect(targetUrl, { status: 303 });
  response.headers.set("cache-control", "no-store");
  return response;
}

function redirectToLogin(request: NextRequest, next?: string) {
  const url = new URL("/giris", request.url);
  url.searchParams.set("error", "invalid");
  const nextPath = safeInternalRedirectPath(next, ["/admin", "/panel"]);
  if (nextPath) url.searchParams.set("next", nextPath);
  const response = NextResponse.redirect(url, { status: 303 });
  response.headers.set("cache-control", "no-store");
  return response;
}


function sessionCookieOptionsForRequest(request: NextRequest) {
  const isLocalHost = request.nextUrl.hostname === "localhost" || request.nextUrl.hostname === "127.0.0.1";
  const forwardedProto = request.headers.get("x-forwarded-proto") ?? request.nextUrl.protocol.replace(":", "");
  const secure = process.env.NODE_ENV === "production" && !isLocalHost && forwardedProto === "https";

  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure,
    path: "/",
    maxAge: 60 * 60 * 8
  };
}
