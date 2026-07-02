import { z } from "zod";

export const appointmentSchema = z.object({
  fullName: z.string().min(3).max(120),
  phone: z.string().min(7).max(40),
  email: z.string().email().optional().or(z.literal("")),
  appointmentType: z.enum(["ONLINE", "PHONE", "OFFICE"]),
  preferredDate: z.string().min(8),
  preferredTime: z.string().min(2).max(20),
  legalCategory: z.string().min(2).max(120),
  note: z.string().max(2000).optional().or(z.literal("")),
  sourcePath: z.string().max(240).optional().or(z.literal("")),
  calculatorSlug: z.string().max(140).optional().or(z.literal("")),
  calculationResultId: z.string().max(140).optional().or(z.literal("")),
  kvkkConsent: z.literal("on"),
  legalDisclaimerConsent: z.literal("on")
});
