import { z } from "zod";

const idempotencyKey = z.string().min(12).max(120).regex(/^[a-zA-Z0-9:_-]+$/);

export const createHumanEditorialRevisionSchema = z.object({
  itemId: z.string().min(8).max(128),
  expectedItemVersion: z.coerce.number().int().min(1).max(100000),
  expectedCurrentRevisionNumber: z.coerce.number().int().min(1).max(100000),
  title: z.string().min(5).max(180),
  summary: z.string().max(600).optional().or(z.literal("")),
  content: z.string().min(50).max(120000),
  changeSummary: z.string().min(10).max(1000),
  idempotencyKey,
  csrfToken: z.string().min(32).max(256)
}).strict();

export const requestEditorialChangesSchema = z.object({
  itemId: z.string().min(8).max(128),
  expectedItemVersion: z.coerce.number().int().min(1).max(100000),
  expectedCurrentRevisionNumber: z.coerce.number().int().min(1).max(100000),
  reason: z.string().min(10).max(2000),
  idempotencyKey,
  csrfToken: z.string().min(32).max(256)
}).strict();

export const reviewEditorialRevisionSchema = z.object({
  itemId: z.string().min(8).max(128),
  expectedItemVersion: z.coerce.number().int().min(1).max(100000),
  expectedCurrentRevisionNumber: z.coerce.number().int().min(1).max(100000),
  decision: z.enum(["APPROVED", "CHANGES_REQUESTED", "REJECTED"]),
  reason: z.string().max(2000).optional().or(z.literal("")),
  idempotencyKey,
  csrfToken: z.string().min(32).max(256)
}).strict();

export const publishEditorialRevisionSchema = z.object({
  itemId: z.string().min(8).max(128),
  expectedItemVersion: z.coerce.number().int().min(1).max(100000),
  expectedCurrentRevisionNumber: z.coerce.number().int().min(1).max(100000),
  idempotencyKey,
  csrfToken: z.string().min(32).max(256)
}).strict();

export function formDataToRecord(formData: FormData) {
  return Object.fromEntries(formData.entries());
}
