"use server";

import { createHash, randomUUID } from "node:crypto";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import type { Prisma } from "@prisma/client";
import { auth } from "@/lib/auth/session";
import { trackConversionEvent, type ConversionStage } from "@/lib/analytics/conversion";
import { db } from "@/lib/db/prisma";
import { getCalculatorDefinition, legalCalculationDisclaimer, type CalculationOutput } from "@/lib/calculators/registry";

export type CalculatorActionState = {
  ok: boolean;
  error?: string;
  resultId?: string;
  calculatorSlug?: string;
  sourcePath?: string;
  result?: CalculationOutput;
};

export async function calculateToolAction(_previous: CalculatorActionState, formData: FormData): Promise<CalculatorActionState> {
  const slug = String(formData.get("calculatorSlug") ?? "");
  const sourcePath = String(formData.get("sourcePath") ?? `/hesaplama-araclari/${slug}`);
  const definition = getCalculatorDefinition(slug);
  const tool = await db.calculatorTool.findUnique({ where: { slug } });

  if (!tool?.isPublished) {
    return { ok: false, error: "Bu hesaplama aracı yayında değil." };
  }
  if (!definition) {
    const result = fallbackResult(tool.title, tool.category);
    const saved = await saveCalculationResult({ slug, sourcePath, inputData: formDataToRecord(formData), result });
    return { ok: true, resultId: saved.id, calculatorSlug: slug, sourcePath, result };
  }

  const inputData = formDataToRecord(formData);
  const result = definition.calculate(inputData);
  const saved = await saveCalculationResult({ slug, sourcePath, inputData, result });

  await Promise.all([
    trackConversionEvent({
      stage: "calculator_submit",
      sourcePath,
      entityType: "CalculatorTool",
      entityId: tool.id,
      metadata: { calculatorSlug: slug, formulaVersion: tool.formulaVersion }
    }),
    trackConversionEvent({
      stage: "calculator_result",
      sourcePath,
      entityType: "CalculationResult",
      entityId: saved.id,
      metadata: { calculatorSlug: slug, urgencyScore: result.urgencyScore }
    })
  ]);

  return { ok: true, resultId: saved.id, calculatorSlug: slug, sourcePath, result };
}

export async function calculatorCtaRedirectAction(formData: FormData) {
  const slug = String(formData.get("calculatorSlug") ?? "");
  const resultId = String(formData.get("resultId") ?? "");
  const sourcePath = String(formData.get("sourcePath") ?? `/hesaplama-araclari/${slug}`);
  const target = String(formData.get("target") ?? "");
  const category = String(formData.get("category") ?? "");
  const stage = ctaStage(target);

  if (stage) {
    await trackConversionEvent({
      stage,
      sourcePath,
      entityType: "CalculationResult",
      entityId: resultId || null,
      metadata: { calculatorSlug: slug, target }
    });
  }

  if (target === "ai") {
    redirect(`/ai-asistan?category=${encodeURIComponent(category || slug)}&sourcePath=${encodeURIComponent(sourcePath)}`);
  }
  if (target === "appointment") {
    redirect(`/randevu?sourcePath=${encodeURIComponent(sourcePath)}&calculatorSlug=${encodeURIComponent(slug)}&calculationResultId=${encodeURIComponent(resultId)}`);
  }
  redirect(`/on-gorusme?category=${encodeURIComponent(category || slug)}&sourcePath=${encodeURIComponent(sourcePath)}&calculatorSlug=${encodeURIComponent(slug)}&calculationResultId=${encodeURIComponent(resultId)}`);
}

async function saveCalculationResult(input: {
  slug: string;
  sourcePath: string;
  inputData: Record<string, string>;
  result: CalculationOutput;
}) {
  const session = await auth();
  const headerStore = await headers();
  const ip = headerStore.get("x-forwarded-for")?.split(",")[0]?.trim() || headerStore.get("x-real-ip") || "";
  return db.calculationResult.create({
    data: {
      calculatorSlug: input.slug,
      inputData: input.inputData as Prisma.InputJsonValue,
      resultData: input.result as unknown as Prisma.InputJsonValue,
      visitorId: randomUUID(),
      userId: session?.sub ?? null,
      sourcePath: input.sourcePath,
      ipHash: ip ? createHash("sha256").update(ip).digest("hex") : null,
      userAgent: headerStore.get("user-agent")
    }
  });
}

function formDataToRecord(formData: FormData) {
  const record: Record<string, string> = {};
  for (const [key, value] of formData.entries()) {
    if (typeof value === "string" && !["calculatorSlug", "sourcePath"].includes(key)) {
      record[key] = value;
    }
  }
  return record;
}

function fallbackResult(title: string, category: string): CalculationOutput {
  return {
    title: `${title} ön bilgilendirme`,
    summary: "Bu araç için özel formül henüz aktif değil; girilen bilgiler ön değerlendirme kaydı olarak alındı.",
    leadCategory: category,
    items: [
      { label: "Durum", value: "Formül hazırlık aşamasında", tone: "warning" }
    ],
    warnings: [legalCalculationDisclaimer]
  };
}

function ctaStage(target: string): ConversionStage | null {
  if (target === "ai") return "calculator_to_ai";
  if (target === "lead") return "calculator_to_lead";
  if (target === "appointment") return "calculator_to_appointment";
  return null;
}
