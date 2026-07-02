import { z } from "zod";

export const leadSchema = z.object({
  fullName: z.string().min(3).max(120),
  phone: z.string().min(7).max(40),
  email: z.string().email().optional().or(z.literal("")),
  city: z.string().min(2).max(80),
  district: z.string().max(80).optional().or(z.literal("")),
  category: z.string().min(2).max(120),
  sourcePath: z.string().max(240).optional().or(z.literal("")),
  citySlug: z.string().max(80).optional().or(z.literal("")),
  serviceSlug: z.string().max(120).optional().or(z.literal("")),
  aiConversationId: z.string().max(120).optional().or(z.literal("")),
  calculatorSlug: z.string().max(140).optional().or(z.literal("")),
  calculationResultId: z.string().max(140).optional().or(z.literal("")),
  summary: z.string().min(20).max(4000),
  eventDate: z.string().optional().or(z.literal("")),
  hasCaseOrEnforcement: z.coerce.boolean().default(false),
  opposingPartyType: z.string().max(80).optional().or(z.literal("")),
  wantsDocumentUpload: z.coerce.boolean().default(false),
  urgency: z.enum(["LOW", "MEDIUM", "HIGH", "CRITICAL"]).default("MEDIUM"),
  kvkkConsent: z.literal("on"),
  legalDisclaimerConsent: z.literal("on"),
  contactConsent: z.string().optional()
});
