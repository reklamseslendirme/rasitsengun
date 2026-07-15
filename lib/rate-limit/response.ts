import { NextResponse } from "next/server";
import type { RateLimitDecision } from "@/lib/rate-limit/types";

export function rateLimitExceededResponse(decision: RateLimitDecision, message = "Kısa süre içinde çok fazla deneme yapıldı. Lütfen biraz sonra tekrar deneyin.") {
  return NextResponse.json(
    { error: "rate_limit_exceeded", message },
    {
      status: 429,
      headers: {
        "Cache-Control": "no-store",
        ...decision.headers
      }
    }
  );
}
