import { jwtVerify } from "jose";
import { NextRequest, NextResponse } from "next/server";
import { sessionCookieName } from "@/lib/auth/constants";
import { authSecretBytes } from "@/lib/auth/secret";
import { isPresentationModeEnabledForHost, presentationHeaderName, presentationRouteKind } from "@/lib/presentation-mode";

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
  if (pathname.startsWith("/uploads/")) {
    return new NextResponse(null, { status: 404, headers: { "cache-control": "no-store" } });
  }
  const presentationEnabled = isPresentationModeEnabledForHost(request.nextUrl.hostname);
  const isWriteRequest = !["GET", "HEAD", "OPTIONS"].includes(request.method);
  if (presentationEnabled && isWriteRequest && presentationWriteRoutes.some((route) => pathname === route || pathname.startsWith(`${route}/`))) {
    return NextResponse.json({ error: "Sunum modu salt okunurdur." }, { status: 403, headers: { "cache-control": "no-store" } });
  }
  const routeKind = presentationRouteKind(pathname);

  if (routeKind && presentationEnabled) {
    if (isWriteRequest) {
      return NextResponse.json({ error: "Sunum modu salt okunurdur." }, { status: 403, headers: { "cache-control": "no-store" } });
    }
    const requestHeaders = new Headers(request.headers);
    requestHeaders.set(presentationHeaderName, routeKind);
    const response = NextResponse.next({ request: { headers: requestHeaders } });
    response.headers.set("cache-control", "no-store");
    return response;
  }

  if (!routeKind) return NextResponse.next();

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
  matcher: [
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
