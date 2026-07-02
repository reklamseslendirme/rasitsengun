"use server";

import { randomUUID } from "node:crypto";
import { z } from "zod";
import { getAIProvider } from "@/lib/ai/provider";
import { qualifyLead } from "@/lib/ai/lead-qualification";
import { trackConversionEvent } from "@/lib/analytics/conversion";
import { db } from "@/lib/db/prisma";
import { sanitizePlainText } from "@/lib/security/sanitize";
import { checkRateLimit } from "@/lib/security/rate-limit";

const aiRequestSchema = z.object({
  category: z.string().min(2).max(120),
  message: z.string().min(5).max(3000),
  sourcePath: z.string().max(240).optional(),
  consentAccepted: z.boolean()
});

export async function submitAIAssistantAction(input: z.infer<typeof aiRequestSchema>) {
  const parsed = aiRequestSchema.safeParse(input);

  if (!parsed.success || !parsed.data.consentAccepted) {
    return {
      ok: false,
      message: "AI asistanı kullanmadan önce bilgilendirme ve KVKK onayını kabul etmeniz gerekir."
    };
  }

  const rate = checkRateLimit(`ai:${parsed.data.category}`, 12, 60_000);
  if (!rate.allowed) {
    return {
      ok: false,
      message: "Kısa süre içinde çok fazla deneme yapıldı. Lütfen biraz sonra tekrar deneyin."
    };
  }

  const category = sanitizePlainText(parsed.data.category, 120);
  const userMessage = sanitizePlainText(parsed.data.message, 3000);
  const sourcePath = parsed.data.sourcePath ? sanitizePlainText(parsed.data.sourcePath, 240) : null;
  const qualification = qualifyLead({ category, message: userMessage });
  const provider = getAIProvider();
  const response = await provider.complete({
    category,
    messages: [{ role: "user", content: userMessage }]
  });

  const conversation = await db.aIConversation.create({
    data: {
      visitorId: randomUUID(),
      category,
      summary: response.summary,
      urgencyLevel: qualification.urgencyLevel,
      hasDeadlineRisk: qualification.hasDeadlineRisk || response.hasDeadlineRisk,
      consentAccepted: true,
      leadScore: qualification.leadScore,
      qualificationScore: qualification.qualificationScore,
      qualification,
      documentStatus: qualification.documentStatus,
      caseType: qualification.caseType,
      nextQuestions: qualification.nextQuestions,
      sourcePath,
      messages: {
        create: [
          { role: "user", content: userMessage },
          { role: "assistant", content: response.content }
        ]
      }
    }
  });

  await trackConversionEvent({
    stage: "ai_conversation",
    sourcePath,
    serviceSlug: category,
    entityType: "AIConversation",
    entityId: conversation.id,
    visitorId: conversation.visitorId,
    metadata: {
      caseType: qualification.caseType,
      leadScore: qualification.leadScore,
      qualificationScore: qualification.qualificationScore
    }
  });

  const followUp = qualification.nextQuestions.map((question) => `- ${question}`).join("\n");
  const scoredMessage = `${response.content}\n\nÖn sınıflandırma: ${leadScoreLabel(qualification.leadScore)} lead · ${qualification.caseType} · skor ${qualification.qualificationScore}/100\n\nAvukata bağlanmadan önce netleştirilmesi gerekenler:\n${followUp}`;

  return {
    ok: true,
    conversationId: conversation.id,
    message: scoredMessage,
    urgencyLevel: qualification.urgencyLevel,
    hasDeadlineRisk: qualification.hasDeadlineRisk || response.hasDeadlineRisk,
    leadScore: qualification.leadScore,
    qualificationScore: qualification.qualificationScore,
    caseType: qualification.caseType,
    documentStatus: qualification.documentStatus,
    nextQuestions: qualification.nextQuestions
  };
}

function leadScoreLabel(score: string) {
  const labels: Record<string, string> = {
    hot: "Sıcak",
    medium: "Orta",
    low: "Düşük"
  };
  return labels[score] ?? score;
}
