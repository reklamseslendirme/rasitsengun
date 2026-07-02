import { siteConfig } from "@/config/site";

export function appendLegalDisclaimer(content: string) {
  if (content.includes(siteConfig.aiDisclaimer)) return content;
  return `${content}\n\n${siteConfig.aiDisclaimer}`;
}
