import Link from "next/link";
import { getPublicSiteSettings } from "@/lib/content/public-content";

const footerLinks = [
  { title: "KVKK", href: "/kvkk" },
  { title: "Çerez Politikası", href: "/cerez-politikasi" },
  { title: "Kullanım Şartları", href: "/kullanim-sartlari" },
  { title: "AI Asistan", href: "/ai-asistan" }
];

export async function PublicFooter() {
  const settings = await getPublicSiteSettings();

  return (
    <footer className="border-t bg-white">
      <div className="container-page grid gap-8 py-10 md:grid-cols-[1.4fr_1fr_1fr]">
        <div className="space-y-3">
          <p className="font-semibold">{settings.lawyerName}</p>
          <p className="max-w-xl text-sm leading-6 text-muted-foreground">
            Bu web sitesi bilgilendirme amaçlıdır. Hukuki değerlendirme için avukat incelemesi gerekir.
          </p>
          <p className="text-xs text-muted-foreground">
            Üsküdar / İstanbul · {settings.barAssociation}
          </p>
        </div>
        <div className="space-y-3 text-sm">
          <p className="font-semibold">İletişim</p>
          <p className="text-muted-foreground">Telefon: <Link href="tel:+905326692091" className="underline">{settings.phone}</Link></p>
          <p className="text-muted-foreground">E-posta: <Link href={`mailto:${settings.email}`} className="underline">{settings.email}</Link></p>
          <p className="text-muted-foreground">Adres: {settings.address}</p>
        </div>
        <div className="space-y-3 text-sm">
          <p className="font-semibold">Bilgilendirme</p>
          <div className="grid gap-2">
            {footerLinks.map((link) => (
              <Link key={link.href} href={link.href} className="text-muted-foreground hover:text-foreground">
                {link.title}
              </Link>
            ))}
          </div>
        </div>
      </div>
    </footer>
  );
}
