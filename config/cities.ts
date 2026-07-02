import { slugify } from "@/config/slugify";
import { turkeyCities } from "@/config/turkey-cities";

export type TargetCity = {
  name: string;
  slug: string;
  region?: string;
};

export const targetCities: TargetCity[] = [
  ...turkeyCities.map((city) => ({
    name: city.name,
    slug: slugify(city.name),
    region: city.region
  })),
  { name: "Üsküdar", slug: slugify("Üsküdar"), region: "İstanbul" }
];

export function getTargetCity(slug: string) {
  const normalized = slugify(slug);
  return targetCities.find((city) => city.slug === normalized) ?? null;
}
