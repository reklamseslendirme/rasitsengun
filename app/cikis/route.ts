import { NextResponse, type NextRequest } from "next/server";
import { legacySessionCookieNames, sessionCookieName, sessionCookieOptions } from "@/lib/auth/session";

export async function GET(request: NextRequest) {
  const response = NextResponse.redirect(new URL("/", request.url));
  response.headers.set("cache-control", "no-store");
  const options = await sessionCookieOptions(0);
  response.cookies.set(sessionCookieName, "", options);
  for (const cookieName of legacySessionCookieNames) {
    response.cookies.set(cookieName, "", options);
  }
  return response;
}
