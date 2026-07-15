import Link from "next/link";

export default function NotFoundPage() {
  return (
    <main className="min-h-screen bg-slate-50 px-6 py-16 text-slate-900">
      <div className="mx-auto max-w-xl rounded-lg border border-slate-200 bg-white p-8 shadow-sm">
        <p className="text-sm font-semibold uppercase tracking-wide text-slate-500">404</p>
        <h1 className="mt-3 text-2xl font-semibold">Sayfa bulunamadi</h1>
        <p className="mt-3 text-sm leading-6 text-slate-600">
          Aradiginiz sayfa tasinmis veya erisime kapatilmis olabilir.
        </p>
        <Link
          href="/"
          className="mt-6 inline-flex min-h-11 items-center rounded-md bg-slate-900 px-4 text-sm font-semibold text-white transition hover:bg-slate-700 focus:outline-none focus:ring-2 focus:ring-slate-400"
        >
          Ana sayfaya don
        </Link>
      </div>
    </main>
  );
}
