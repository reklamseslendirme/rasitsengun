import type { Metadata } from "next";
import { LockKeyhole } from "lucide-react";
import { Field } from "@/components/forms/field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { createMetadata } from "@/lib/seo/metadata";

type PageProps = {
  searchParams?: Promise<{ error?: string; next?: string }>;
};

export const metadata: Metadata = createMetadata({
  title: "Giriş",
  description: "Admin ve müvekkil paneli girişi.",
  path: "/giris",
  noIndex: true
});

export default async function LoginPage({ searchParams }: PageProps) {
  const params = await searchParams;

  return (
    <main className="grid min-h-screen place-items-center bg-secondary px-4 py-10">
      <form action="/api/login" method="post" className="w-full max-w-md space-y-5 rounded-lg border bg-white p-6 shadow-soft">
        <input type="hidden" name="next" value={params?.next ?? ""} />
        <div className="space-y-2">
          <span className="flex h-11 w-11 items-center justify-center rounded-md bg-primary text-primary-foreground">
            <LockKeyhole className="h-5 w-5" aria-hidden />
          </span>
          <h1 className="text-2xl font-semibold">Panel girişi</h1>
          <p className="text-sm leading-6 text-muted-foreground">
            Yetkili kullanıcılar admin paneline, müvekkiller kendi paneline yönlendirilir.
          </p>
        </div>
        {params?.error ? (
          <p className="rounded-lg border bg-red-50 p-3 text-sm">E-posta veya şifre doğrulanamadı.</p>
        ) : null}
        <Field label="E-posta" name="email">
          <Input id="email" name="email" type="email" required autoComplete="email" />
        </Field>
        <Field label="Şifre" name="password">
          <Input id="password" name="password" type="password" required autoComplete="current-password" />
        </Field>
        <Button type="submit" className="w-full">
          Giriş yap
        </Button>
      </form>
    </main>
  );
}
