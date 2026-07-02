import { z } from "zod";

export const contactSchema = z.object({
  fullName: z.string().min(3).max(120),
  email: z.string().email().optional().or(z.literal("")),
  phone: z.string().max(40).optional().or(z.literal("")),
  subject: z.string().min(3).max(160),
  message: z.string().min(10).max(3000),
  kvkkConsent: z.literal("on")
});
