import "server-only";

import { programmaticServiceAliases } from "@/config/programmatic-seo";
import { getPublicServiceAreas } from "@/lib/content/public-content";
import { getProgrammaticLandingPage } from "@/lib/seo/programmatic";

export const landingServiceAliases = programmaticServiceAliases;

export async function getSeoLandingPage(citySlug: string, serviceSlug: string) {
  return getProgrammaticLandingPage(citySlug, serviceSlug);
}

export async function buildSeoContentSuggestions(limit = 18) {
  const services = await getPublicServiceAreas(16);
  const cityNames = ["Rize", "Trabzon", "Ankara", "İstanbul", "İzmir", "Bursa"];
  return cityNames
    .flatMap((city) =>
      services.slice(0, 8).flatMap((service) => [
        `${city} ${service.title} Nasıl Açılır?`,
        `${service.title} Ne Kadar Sürer?`
      ])
    )
    .slice(0, limit);
}
