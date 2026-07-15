import { NextResponse } from "next/server";
import { createReadinessSummary } from "@/lib/operations/readiness-summary";

export const dynamic = "force-dynamic";

export function GET() {
  return NextResponse.json(
    createReadinessSummary(),
    { headers: { "cache-control": "no-store" } }
  );
}
