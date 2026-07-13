import { jwtVerify } from "jose";
import { NextRequest, NextResponse } from "next/server";
import { sessionCookieName } from "@/lib/auth/constants";
import { isPresentationModeEnabledForHost, presentationHeaderName, presentationRouteKind } from "@/lib/presentation-mode";

const encoder = new TextEncoder();
const protectedAdminRoles = ["SUPER_ADMIN", "ADMIN", "LAWYER", "ASSISTANT", "EDITOR"];

function getSecret() {
  return encoder.encode(process.env.AUTH_SECRET ?? "dev-secret-change-before-production");
}

async function readSession(request: NextRequest) {
  const token = request.cookies.get(sessionCookieName)?.value;
  if (!token) return null;

  try {
    const { payload } = await jwtVerify(token, getSecret());
    return payload;
  } catch {
    return null;
  }
}

export async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const routeKind = presentationRouteKind(pathname);

  if (routeKind && isPresentationModeEnabledForHost(request.nextUrl.hostname)) {
    const requestHeaders = new Headers(request.headers);
    requestHeaders.set(presentationHeaderName, routeKind);
    const response = NextResponse.next({ request: { headers: requestHeaders } });
    response.headers.set("cache-control", "no-store");
    return response;
  }

  const session = await readSession(request);

  if (!session) {
    const loginUrl = new URL("/giris", request.url);
    loginUrl.searchParams.set("next", `${pathname}${search}`);
    const response = NextResponse.redirect(loginUrl);
    response.headers.set("cache-control", "no-store");
    return response;
  }

  if (pathname.startsWith("/admin")) {
    const role = String(session.role ?? "");
    if (!protectedAdminRoles.includes(role)) {
      const response = NextResponse.redirect(new URL("/panel", request.url));
      response.headers.set("cache-control", "no-store");
      return response;
    }
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/admin/:path*", "/panel/:path*"]
};
