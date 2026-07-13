import { ClientHeader } from "@/components/client/client-header";

export default function ClientPanelLoading() {
  return (
    <main className="min-h-screen bg-secondary">
      <ClientHeader />
      <section className="container-page space-y-6 py-6 sm:py-8">
        <div className="grid gap-4 lg:grid-cols-[1fr_340px]">
          <SkeletonBlock className="h-44" />
          <SkeletonBlock className="h-44" />
        </div>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 6 }).map((_, index) => (
            <SkeletonBlock key={index} className="h-48" />
          ))}
        </div>
        <SkeletonBlock className="h-80" />
      </section>
    </main>
  );
}

function SkeletonBlock({ className }: { className: string }) {
  return (
    <div className={`overflow-hidden rounded-lg border border-white/70 bg-white p-5 shadow-sm ${className}`}>
      <div className="h-full animate-pulse rounded-lg bg-gradient-to-r from-secondary via-white to-secondary" />
    </div>
  );
}
