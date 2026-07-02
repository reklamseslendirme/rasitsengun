"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { auth } from "@/lib/auth/session";
import { canManageContent } from "@/lib/auth/roles";
import { db } from "@/lib/db/prisma";
import { slugify } from "@/config/slugify";
import { writeAuditLog } from "@/lib/security/audit";

const optionalText = (max = 4000) => z.string().max(max).optional().or(z.literal(""));
const checkbox = z.preprocess((value) => value === "on" || value === "true", z.boolean());

const calculatorToolSchema = z.object({
  id: optionalText(120),
  title: z.string().min(2).max(180),
  slug: z.string().min(2).max(160),
  category: z.string().min(2).max(120),
  description: z.string().min(10).max(800),
  seoTitle: z.string().min(2).max(180),
  seoDescription: z.string().min(10).max(320),
  disclaimer: z.string().min(10).max(1200),
  formulaVersion: z.string().min(1).max(80),
  isPublished: checkbox.default(false)
});

export async function upsertCalculatorToolAction(formData: FormData) {
  const session = await requireContentManager();
  const parsed = calculatorToolSchema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) redirect("/admin/hesaplama-araclari?error=validation");
  const data = parsed.data;
  const slug = slugify(data.slug);

  try {
    const item = data.id
      ? await db.calculatorTool.update({
          where: { id: data.id },
          data: { ...payload(data), slug }
        })
      : await db.calculatorTool.create({ data: { ...payload(data), slug } });
    await audit(session.sub, data.id ? "calculatorTool.update" : "calculatorTool.create", item.id, { slug });
  } catch {
    redirect("/admin/hesaplama-araclari?error=save");
  }

  revalidatePath("/admin/hesaplama-araclari");
  revalidatePath("/hesaplama-araclari");
  revalidatePath("/sitemap.xml");
  redirect("/admin/hesaplama-araclari?success=updated");
}

export async function toggleCalculatorToolPublishAction(formData: FormData) {
  const session = await requireContentManager();
  const id = String(formData.get("id") ?? "");
  if (!id) redirect("/admin/hesaplama-araclari?error=validation");
  const item = await db.calculatorTool.findUnique({ where: { id } });
  if (!item) redirect("/admin/hesaplama-araclari?error=validation");
  await db.calculatorTool.update({ where: { id }, data: { isPublished: !item.isPublished } });
  await audit(session.sub, "calculatorTool.toggle", id, { isPublished: !item.isPublished });
  revalidatePath("/admin/hesaplama-araclari");
  revalidatePath("/hesaplama-araclari");
  revalidatePath("/sitemap.xml");
  redirect("/admin/hesaplama-araclari?success=status");
}

async function requireContentManager() {
  const session = await auth();
  if (!session || !canManageContent(session.role)) redirect("/giris");
  return session;
}

function payload(data: z.infer<typeof calculatorToolSchema>) {
  return {
    title: data.title,
    category: data.category,
    description: data.description,
    seoTitle: data.seoTitle,
    seoDescription: data.seoDescription,
    disclaimer: data.disclaimer,
    formulaVersion: data.formulaVersion,
    isPublished: data.isPublished
  };
}

async function audit(actorId: string, action: string, entityId: string, metadata?: Record<string, unknown>) {
  await writeAuditLog({ actorId, action, entityType: "CalculatorTool", entityId, metadata });
}
