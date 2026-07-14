import Image from "next/image";
import Link from "next/link";
import { ArrowRight, CalendarCheck, FileText, Phone } from "lucide-react";
import { LegalDisclaimer } from "@/components/legal-disclaimer";
import { buttonVariants } from "@/components/ui/button";
import { getPublicSiteSettings } from "@/lib/content/public-content";

export async function Hero() {
  const settings = await getPublicSiteSettings();

  return (
    <section className="relative overflow-hidden bg-primary text-primary-foreground">
      <Image
        src="/images/hero-legal-office.webp"
        alt="Hukuk ofisinde çalışma masası, dosyalar ve adalet terazisi"
        width={1920}
        height={1080}
        priority
        sizes="100vw"
        className="absolute inset-0 h-full w-full object-cover opacity-[0.24]"
      />
      <div className="absolute inset-0 bg-primary/72" aria-hidden />
      <div className="container-page relative grid min-h-[calc(92svh-4rem)] content-center gap-6 py-10 sm:min-h-[calc(100svh-4rem)] sm:gap-8 sm:py-16 lg:grid-cols-[1.05fr_0.7fr]">
        <div className="max-w-4xl space-y-5 sm:space-y-7">
          <p className="text-xs font-medium uppercase tracking-[0.18em] text-bronze-100 sm:text-sm">İstanbul / Üsküdar hukuk platformu</p>
          <h1 className="max-w-4xl text-[2.15rem] font-semibold leading-[1.12] tracking-normal sm:text-4xl md:text-6xl">
            <span className="sm:hidden">Av. Raşit ŞENGÜN ile güvenli ön görüşme.</span>
            <span className="hidden sm:inline">{settings.heroTitle}</span>
          </h1>
          <p className="max-w-2xl text-base leading-7 text-primary-foreground/85 sm:hidden">
            Hukuki süreciniz için ön bilgilendirme, randevu ve güvenli başvuru alanı.
          </p>
          <p className="hidden max-w-2xl text-lg leading-8 text-primary-foreground/85 sm:block">{settings.heroDescription}</p>
          <div className="grid gap-3 sm:flex sm:flex-row">
            <Link href="/on-gorusme" className={buttonVariants({ variant: "accent", size: "lg", className: "w-full sm:w-auto" })}>
              <FileText className="h-5 w-5" aria-hidden />
              Ön Görüşme
            </Link>
            <Link href="tel:+905326692091" className={buttonVariants({ variant: "secondary", size: "lg", className: "w-full sm:hidden" })}>
              <Phone className="h-5 w-5" aria-hidden />
              Ara: {settings.phone}
            </Link>
            <Link href="/ai-asistan" className={buttonVariants({ variant: "secondary", size: "lg", className: "w-full sm:w-auto" })}>
              AI Ön Değerlendirme
              <ArrowRight className="h-5 w-5" aria-hidden />
            </Link>
          </div>
        </div>
        <div className="self-end rounded-lg border border-white/20 bg-white/12 p-4 backdrop-blur sm:p-5">
          <div className="flex items-start gap-3 sm:gap-4">
            <span className="rounded-md bg-white/15 p-3">
              <CalendarCheck className="h-6 w-6" aria-hidden />
            </span>
            <div className="space-y-2">
              <p className="text-base font-semibold sm:text-lg">{settings.appointmentEnabled ? "Randevu talebi açıktır" : "Randevu talebi şu anda kapalıdır"}</p>
              <p className="text-sm leading-6 text-primary-foreground/80">
                Telefon: <Link href="tel:+905326692091" className="font-medium underline">{settings.phone}</Link>
              </p>
              <p className="text-sm leading-6 text-primary-foreground/80">E-posta: {settings.email}</p>
              <p className="text-sm leading-6 text-primary-foreground/80">{settings.address}</p>
            </div>
          </div>
        </div>
      </div>
      <div className="container-page relative -mt-4 pb-6 md:-mt-10 md:pb-8">
        <LegalDisclaimer className="bg-white text-foreground" />
      </div>
    </section>
  );
}
