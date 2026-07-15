"use server";

import { randomUUID } from "node:crypto";
import { headers } from "next/headers";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { generateGroundedAssistantReply } from "@/lib/ai/grounded-assistant";
import { qualifyLead } from "@/lib/ai/lead-qualification";
import { trackConversionEvent } from "@/lib/analytics/conversion";
import { db } from "@/lib/db/prisma";
import { isPresentationModeEnabledForHost } from "@/lib/presentation-mode";
import { sanitizePlainText } from "@/lib/security/sanitize";
import { enforceRateLimit } from "@/lib/rate-limit/limiter";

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

  const headerStore = await headers();
  const rate = await enforceRateLimit({
    policyId: "ai_assistant",
    headers: headerStore,
    route: "/ai-asistan",
    method: "POST",
    identity: { category: parsed.data.category, sourcePath: parsed.data.sourcePath }
  });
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
  const response = await generateGroundedAssistantReply({
    category,
    message: userMessage,
    urgencyLevel: qualification.urgencyLevel,
    hasDeadlineRisk: qualification.hasDeadlineRisk,
    presentationMode: isPresentationModeEnabledForHost(headerStore.get("host"))
  });
  const enrichedQualification = {
    ...qualification,
    rag: {
      status: response.retrieval.status,
      ragStatus: response.retrieval.status,
      generationMode: response.providerStatus.generationMode,
      providerConfigured: response.providerStatus.providerConfigured,
      providerUsed: response.providerStatus.providerUsed,
      model: response.providerStatus.model,
      sourceCount: response.sources.length,
      usedSourceIds: response.providerStatus.usedSourceIds,
      fallbackReason: response.providerStatus.fallbackReason,
      providerErrorCategory: response.providerStatus.providerErrorCategory,
      durationMs: response.providerStatus.durationMs,
      needsHumanReview: response.providerStatus.needsHumanReview,
      riskLevel: response.providerStatus.riskLevel,
      queryTerms: response.retrieval.queryTerms,
      retrievalMode: response.retrieval.metadata.retrievalMode,
      lexicalCandidateCount: response.retrieval.metadata.lexicalCandidateCount,
      semanticCandidateCount: response.retrieval.metadata.semanticCandidateCount,
      embeddingProviderConfigured: response.retrieval.metadata.embeddingProviderConfigured,
      embeddingProviderUsed: response.retrieval.metadata.embeddingProviderUsed,
      embeddingModel: response.retrieval.metadata.embeddingModel,
      hybridWeights: response.retrieval.metadata.hybridWeights,
      diversityApplied: response.retrieval.metadata.diversityApplied,
      shadow: response.retrieval.metadata.shadow ?? null,
      sources: response.sources,
      ctas: response.ctas,
      providerStatus: response.providerStatus,
      config: response.retrieval.config
    }
  };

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
      qualification: enrichedQualification as Prisma.InputJsonValue,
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
      qualificationScore: qualification.qualificationScore,
      ragStatus: response.retrieval.status,
      ragSourceCount: response.sources.length,
      assistantProvider: response.providerStatus.effectiveProvider,
      generationMode: response.providerStatus.generationMode,
      providerUsed: response.providerStatus.providerUsed,
      providerErrorCategory: response.providerStatus.providerErrorCategory,
      durationMs: response.providerStatus.durationMs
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
    nextQuestions: qualification.nextQuestions,
    sources: response.sources,
    ctas: response.ctas,
    retrievalStatus: response.retrieval.status,
    providerStatus: response.providerStatus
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
