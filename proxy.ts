import { jwtVerify } from "jose";
import { NextRequest, NextResponse } from "next/server";
import { sessionCookieName } from "@/lib/auth/constants";
import { authSecretBytes } from "@/lib/auth/secret";
import { isPresentationModeEnabledForHost, presentationHeaderName, presentationRouteKind } from "@/lib/presentation-mode";
import { applySecurityHeaders } from "@/lib/security/headers";
import { requestIdHeaderName, resolveRequestId } from "@/lib/security/request-id";

const protectedAdminRoles = ["SUPER_ADMIN", "ADMIN", "LAWYER", "ASSISTANT", "EDITOR"];
const presentationWriteRoutes = ["/iletisim", "/randevu", "/on-gorusme", "/belge-yukle", "/ai-asistan", "/hesaplama-araclari"];

async function readSession(request: NextRequest) {
  const token = request.cookies.get(sessionCookieName)?.value;
  if (!token) return null;

  try {
    const { payload } = await jwtVerify(token, authSecretBytes());
    return payload;
  } catch {
    return null;
  }
}

export async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const requestId = resolveRequestId(request.headers.get(requestIdHeaderName) ?? request.headers.get("x-correlation-id"));
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set(requestIdHeaderName, requestId);

  if (pathname.startsWith("/uploads/")) {
    return secureResponse(new NextResponse(null, { status: 404, headers: { "cache-control": "no-store" } }), pathname, requestId);
  }
  const presentationEnabled = isPresentationModeEnabledForHost(request.nextUrl.hostname);
  const isWriteRequest = !["GET", "HEAD", "OPTIONS"].includes(request.method);
  if (presentationEnabled && isWriteRequest && presentationWriteRoutes.some((route) => pathname === route || pathname.startsWith(`${route}/`))) {
    return secureResponse(NextResponse.json({ error: "Sunum modu salt okunurdur." }, { status: 403, headers: { "cache-control": "no-store" } }), pathname, requestId);
  }
  const routeKind = presentationRouteKind(pathname);

  if (routeKind && presentationEnabled) {
    if (isWriteRequest) {
      return secureResponse(NextResponse.json({ error: "Sunum modu salt okunurdur." }, { status: 403, headers: { "cache-control": "no-store" } }), pathname, requestId);
    }
    requestHeaders.set(presentationHeaderName, routeKind);
    const response = NextResponse.next({ request: { headers: requestHeaders } });
    response.headers.set("cache-control", "no-store");
    return secureResponse(response, pathname, requestId);
  }

  if (!routeKind) {
    return secureResponse(NextResponse.next({ request: { headers: requestHeaders } }), pathname, requestId);
  }

  const session = await readSession(request);

  if (!session) {
    const loginUrl = new URL("/giris", request.url);
    loginUrl.searchParams.set("next", `${pathname}${search}`);
    const response = NextResponse.redirect(loginUrl);
    response.headers.set("cache-control", "no-store");
    return secureResponse(response, pathname, requestId);
  }

  if (pathname.startsWith("/admin")) {
    const role = String(session.role ?? "");
    if (!protectedAdminRoles.includes(role)) {
      const response = NextResponse.redirect(new URL("/panel", request.url));
      response.headers.set("cache-control", "no-store");
      return secureResponse(response, pathname, requestId);
    }
  }

  return secureResponse(NextResponse.next({ request: { headers: requestHeaders } }), pathname, requestId);
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico).*)",
    "/admin/:path*",
    "/panel/:path*",
    "/uploads/:path*",
    "/iletisim",
    "/randevu",
    "/on-gorusme",
    "/belge-yukle",
    "/ai-asistan",
    "/hesaplama-araclari/:path*"
  ]
};

function secureResponse(response: NextResponse, pathname: string, requestId: string) {
  applySecurityHeaders(response.headers, { pathname, requestId });
  return response;
}
