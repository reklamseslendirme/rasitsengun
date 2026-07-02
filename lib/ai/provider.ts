import { appendLegalDisclaimer } from "@/lib/ai/disclaimer";
import { detectDeadlineRisk } from "@/lib/ai/guardrails";

export type AIMessageInput = {
  role: "user" | "assistant" | "system";
  content: string;
};

export type AIProviderResponse = {
  content: string;
  summary: string;
  urgencyLevel: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
  hasDeadlineRisk: boolean;
};

export interface AIProvider {
  complete(input: {
    category: string;
    messages: AIMessageInput[];
  }): Promise<AIProviderResponse>;
}

export class MockAIProvider implements AIProvider {
  async complete(input: { category: string; messages: AIMessageInput[] }): Promise<AIProviderResponse> {
    const lastUserMessage =
      [...input.messages].reverse().find((message) => message.role === "user")?.content ?? "";
    const hasDeadlineRisk = detectDeadlineRisk(lastUserMessage);
    const urgencyLevel: AIProviderResponse["urgencyLevel"] = hasDeadlineRisk ? "HIGH" : "MEDIUM";

    return {
      content: appendLegalDisclaimer(
        [
          `${input.category} başlığı için ön hazırlık notu oluşturuyorum.`,
          "Lütfen olay tarihini, varsa tebligat veya dava/icra evrakı tarihini, karşı taraf bilgisini ve ulaşmak istediğiniz sonucu kısa şekilde belirtin.",
          hasDeadlineRisk
            ? "Mesajınızda süre veya resmi işlem riski olabilecek ifadeler var. Bu nedenle randevu talebinde belge tarihlerini özellikle paylaşmanız uygun olur."
            : "Şimdilik genel ön değerlendirme yapılabilir; somut belge ve tarih bilgileri netleştiğinde avukat incelemesi gerekir."
        ].join(" ")
      ),
      summary: `Kategori: ${input.category}. Kullanıcı beyanı: ${lastUserMessage.slice(0, 500)}`,
      urgencyLevel,
      hasDeadlineRisk
    };
  }
}

// TODO: AI provider production ortamında bağlanacak
export class OpenAIProvider implements AIProvider {
  async complete(): Promise<AIProviderResponse> {
    throw new Error("OpenAIProvider henüz yapılandırılmadı.");
  }
}

export function getAIProvider(): AIProvider {
  return new MockAIProvider();
}
