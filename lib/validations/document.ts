import { z } from "zod";

export const allowedMimeTypes = [
  "application/pdf",
  "image/jpeg",
  "image/png",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
];

export const documentUploadSchema = z.object({
  documentType: z.string().min(2).max(100),
  kvkkConsent: z.literal("on"),
  specialCategoryConsent: z.literal("on")
});
