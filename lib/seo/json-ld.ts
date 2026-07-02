import { siteConfig } from "@/config/site";
import { absoluteUrl } from "@/lib/utils";

export function organizationJsonLd() {
  return {
    "@context": "https://schema.org",
    "@type": "LegalService",
    name: siteConfig.shortName,
    url: siteConfig.url,
    telephone: siteConfig.phone,
    email: siteConfig.email,
    address: {
      "@type": "PostalAddress",
      streetAddress: siteConfig.streetAddress,
      addressLocality: siteConfig.district,
      addressRegion: siteConfig.city,
      addressCountry: "TR"
    },
    areaServed: {
      "@type": "Country",
      name: "Türkiye"
    },
    description: siteConfig.description
  };
}

export function personJsonLd() {
  return {
    "@context": "https://schema.org",
    "@type": "Person",
    name: siteConfig.shortName,
    url: absoluteUrl("/avukat-rasit-sengun"),
    jobTitle: "Avukat",
    telephone: siteConfig.phone,
    email: siteConfig.email,
    address: {
      "@type": "PostalAddress",
      streetAddress: siteConfig.streetAddress,
      addressLocality: siteConfig.district,
      addressRegion: siteConfig.city,
      addressCountry: "TR"
    },
    alumniOf: siteConfig.education,
    worksFor: {
      "@type": "LegalService",
      name: siteConfig.shortName,
      url: siteConfig.url,
      telephone: siteConfig.phone,
      email: siteConfig.email
    }
  };
}

function legalServiceProviderJsonLd() {
  return {
    "@type": "LegalService",
    name: siteConfig.shortName,
    url: siteConfig.url,
    telephone: siteConfig.phone,
    email: siteConfig.email,
    address: {
      "@type": "PostalAddress",
      streetAddress: siteConfig.streetAddress,
      addressLocality: siteConfig.district,
      addressRegion: siteConfig.city,
      addressCountry: "TR"
    }
  };
}

export function breadcrumbJsonLd(items: Array<{ name: string; path: string }>) {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: items.map((item, index) => ({
      "@type": "ListItem",
      position: index + 1,
      name: item.name,
      item: absoluteUrl(item.path)
    }))
  };
}

export function faqJsonLd(items: Array<{ question: string; answer: string }>) {
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: items.map((item) => ({
      "@type": "Question",
      name: item.question,
      acceptedAnswer: {
        "@type": "Answer",
        text: item.answer
      }
    }))
  };
}

export function articleJsonLd(input: { title: string; description: string; path: string }) {
  return {
    "@context": "https://schema.org",
    "@type": "Article",
    headline: input.title,
    description: input.description,
    url: absoluteUrl(input.path),
    author: {
      "@type": "Person",
      name: siteConfig.shortName
    }
  };
}

export function webPageJsonLd(input: { title: string; description: string; path: string }) {
  return {
    "@context": "https://schema.org",
    "@type": "WebPage",
    name: input.title,
    description: input.description,
    url: absoluteUrl(input.path),
    isPartOf: {
      "@type": "WebSite",
      name: siteConfig.name,
      url: siteConfig.url
    }
  };
}

export function serviceLegalServiceJsonLd(input: {
  serviceTitle: string;
  description: string;
  path: string;
  faq?: Array<{ question: string; answer: string }>;
}) {
  return {
    "@context": "https://schema.org",
    "@type": "LegalService",
    name: `${input.serviceTitle} - ${siteConfig.shortName}`,
    description: input.description,
    url: absoluteUrl(input.path),
    areaServed: {
      "@type": "Country",
      name: "Türkiye"
    },
    serviceType: input.serviceTitle,
    provider: {
      ...legalServiceProviderJsonLd()
    },
    mainEntity: input.faq?.map((item) => ({
      "@type": "Question",
      name: item.question,
      acceptedAnswer: {
        "@type": "Answer",
        text: item.answer
      }
    }))
  };
}

export function localLegalServiceJsonLd(input: {
  cityName: string;
  serviceTitle: string;
  description: string;
  path: string;
  faq?: Array<{ question: string; answer: string }>;
}) {
  return {
    "@context": "https://schema.org",
    "@type": "LegalService",
    name: `${input.cityName} ${input.serviceTitle}`,
    description: input.description,
    url: absoluteUrl(input.path),
    areaServed: {
      "@type": "City",
      name: input.cityName
    },
    serviceType: input.serviceTitle,
    provider: {
      ...legalServiceProviderJsonLd()
    },
    mainEntity: input.faq?.map((item) => ({
      "@type": "Question",
      name: item.question,
      acceptedAnswer: {
        "@type": "Answer",
        text: item.answer
      }
    }))
  };
}

export function softwareApplicationJsonLd(input: {
  name: string;
  description: string;
  path: string;
  category?: string;
}) {
  return {
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    name: input.name,
    description: input.description,
    url: absoluteUrl(input.path),
    applicationCategory: input.category ?? "Legal calculator",
    operatingSystem: "Web",
    offers: {
      "@type": "Offer",
      price: "0",
      priceCurrency: "TRY"
    },
    provider: {
      ...legalServiceProviderJsonLd()
    }
  };
}
