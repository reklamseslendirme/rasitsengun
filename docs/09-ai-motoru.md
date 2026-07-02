# AI Motoru

## 1. Amaç
LegalOS içinde iki ayrı AI kullanımını tanımlamak: public ziyaretçi asistanı ve admin içerik üretim sistemi.

## 2. Mevcut Durum
`lib/ai/provider.ts` içinde MockAIProvider vardır; OpenAIProvider henüz yapılandırılmamıştır. AIConversation ve AIMessage modelleri konuşmayı tutar. Admin içerik tarafında MockContentAIProvider, ContentDraft modeli ve risk notları vardır. RAG ve OCR eksiktir.

## 3. Hedef Mimari
Public AI Assistant ziyaretçiyle konuşmalı, hukuki tavsiye vermeden ön bilgi toplamalı, lead üretmeli ve süre riski varsa uyarı yapmalıdır. Admin AI Content System ise içerik taslağı üretmeli; editör incelemesi, avukat onayı ve admin yayını olmadan public içerik üretmemelidir.

## 4. Ana Modüller
- Public AI Assistant: kategori, mesajlar, deadline risk, lead qualification.
- Admin AI Content: SERVICE, CITY_SERVICE_LANDING, ARTICLE, FAQ, GLOSSARY, CALCULATOR taslakları.
- Guardrails: garanti vermeme, hukuki tavsiye vermeme, KVKK hatırlatma.
- Provider: mock mevcut, gerçek OpenAI eksik.
- RAG: KnowledgeSource/Chunk hazır, gerçek retrieval yok.
- OCR: DocumentAnalysis mock, gerçek OCR yok.

## 5. Veri Akışı
Ziyaretçi AI formunda consent verir, mesaj AIConversation ve AIMessage olarak kaydedilir. Mock provider cevap ve summary üretir. Admin içerikte prompt ContentDraft'a dönüşür, taslak statüleri AI_DRAFT -> EDITOR_REVIEW -> LAWYER_REVIEW -> APPROVED -> PUBLISHED akışında ilerler.

## 6. Riskler
- Gerçek provider yokken AI özellikleri yanlış beklenti yaratabilir.
- AI veri işleme KVKK metinlerinde açıkça düzenlenmelidir.
- Prompt injection, hallucination ve süre riski özel guardrail ister.
- RAG olmadan cevaplar kaynaklı ve doğrulanabilir değildir.

## 7. Sonraki Adımlar
OpenAI provider adapterı eklenmeli, model/temperature/log politikası belirlenmeli, RAG ve OCR roadmap'i çıkarılmalı, AI uyarı metinleri güçlendirilmeli ve admin onay akışı zorunlu tutulmalıdır.
