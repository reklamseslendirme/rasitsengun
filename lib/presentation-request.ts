import "server-only";

import { headers } from "next/headers";
import { isPresentationModeEnabledForHost } from "@/lib/presentation-mode";

export async function isPresentationRequest() {
  const headerStore = await headers();
  return isPresentationModeEnabledForHost(headerStore.get("host"));
}
