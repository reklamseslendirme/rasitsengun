import "server-only";

import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db/prisma";

type DocumentLike = {
  id: string;
  fileName: string;
  mimeType: string;
  documentType: string;
};

export function inferDocumentAnalysis(document: DocumentLike) {
  const text = `${document.fileName} ${document.documentType}`.toLocaleLowerCase("tr-TR");
  const documentKind = inferDocumentKind(text);
  const possibleCaseType = inferCaseType(text);

  return {
    documentKind,
    extractedDate: inferDateFromName(document.fileName),
    parties: [] as Prisma.InputJsonValue,
    possibleCaseType,
    confidence: documentKind === "Bilinmeyen belge" ? 45 : 70,
    rawText: null,
    metadata: {
      mock: true,
      mimeType: document.mimeType,
      fileName: document.fileName,
      extractedFields: ["documentKind", "extractedDate", "parties", "possibleCaseType"]
    } as Prisma.InputJsonValue
  };
}

export async function createMockDocumentAnalysis(
  document: DocumentLike,
  client: Pick<Prisma.TransactionClient, "documentAnalysis"> = db
) {
  const analysis = inferDocumentAnalysis(document);
  return client.documentAnalysis.create({
    data: {
      documentId: document.id,
      provider: "mock",
      ...analysis
    }
  });
}

function inferDocumentKind(text: string) {
  if (/tapu|kadastro/.test(text)) return "Tapu / Kadastro Belgesi";
  if (/tebligat|ihtar|ihtarname/.test(text)) return "Tebligat / İhtarname";
  if (/sözleşme|sozlesme|kontrat/.test(text)) return "Sözleşme";
  if (/bordro|sgk|maaş|maas/.test(text)) return "İşçilik Belgesi";
  if (/dilekçe|dilekce|tutanak/.test(text)) return "Dilekçe / Tutanak";
  return "Bilinmeyen belge";
}

function inferCaseType(text: string) {
  if (/tapu|arazi|kadastro/.test(text)) return "Tapu / Arazi Uyuşmazlığı";
  if (/kira|tahliye/.test(text)) return "Kira Hukuku";
  if (/bordro|sgk|iş|is|kıdem|ihbar/.test(text)) return "İş Hukuku";
  if (/miras|veraset/.test(text)) return "Miras Hukuku";
  if (/boşanma|bosanma|nafaka|velayet/.test(text)) return "Aile Hukuku";
  return "Ön analiz gerekli";
}

function inferDateFromName(fileName: string) {
  const match = fileName.match(/(20\d{2})[-_.](\d{1,2})[-_.](\d{1,2})/);
  if (!match) return null;
  return new Date(`${match[1]}-${match[2].padStart(2, "0")}-${match[3].padStart(2, "0")}T00:00:00.000Z`);
}
