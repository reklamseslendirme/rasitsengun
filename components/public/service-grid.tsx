import { getPublicServiceAreas } from "@/lib/content/public-content";
import { ServiceCard } from "@/components/public/service-card";

export async function ServiceGrid({ limit }: { limit?: number }) {
  const items = await getPublicServiceAreas(limit);

  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {items.map((service) => (
        <ServiceCard key={service.slug} service={service} />
      ))}
    </div>
  );
}
