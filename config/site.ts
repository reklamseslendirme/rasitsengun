function resolveSiteUrl() {
  if (process.env.NEXT_PUBLIC_SITE_URL) return process.env.NEXT_PUBLIC_SITE_URL;
  if (process.env.VERCEL_URL) return `https://${process.env.VERCEL_URL}`;
  return "https://rasitsengun.av.tr";
}

export const siteConfig = {
  name: "Av. Raşit ŞENGÜN",
  shortName: "Av. Raşit ŞENGÜN",
  defaultTitle: "Av. Raşit ŞENGÜN | Hukuki Bilgilendirme ve Randevu",
  description:
    "Av. Raşit ŞENGÜN tarafından hukuki bilgilendirme, ön görüşme ve randevu talebi için hazırlanmış hukuk platformu.",
  url: resolveSiteUrl(),
  locale: "tr_TR",
  city: "İstanbul",
  district: "Üsküdar",
  streetAddress: "Mimar Sinan Mah. Karagazi Sok. No:2 3/3",
  postalAddress: "Mimar Sinan Mah. Karagazi Sok. No:2 3/3 Üsküdar / İSTANBUL",
  barAssociation: "İstanbul 2. Nolu Baro Kurucu Üye",
  education: "Marmara Üniversitesi Hukuk Fakültesi Mezuniyet",
  phone: "0 532 669 20 91",
  email: "info@rasitsengun.av.tr",
  address: "Mimar Sinan Mah. Karagazi Sok. No:2 3/3 Üsküdar / İSTANBUL",
  serviceAreaText: "81 vilayette hukuki süreçler için ön bilgilendirme ve randevu talebi alınabilir.",
  teamLawyers: ["Av. Polat Hacıalioğlu", "Av. Arif ASLAN"],
  appointmentEnabled: true,
  socialLinks: {
    linkedin: "",
    instagram: "",
    x: ""
  },
  legalDisclaimer:
    "Bu web sitesi bilgilendirme amaçlıdır. Hukuki değerlendirme için avukat incelemesi gerekir.",
  aiDisclaimer:
    "Bu içerik hukuki tavsiye değildir, avukat incelemesi gerekir."
};
