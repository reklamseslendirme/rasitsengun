# AI Motoru

## 1. Amaç
LegalOS içinde iki ayrı AI kullanımını tanımlamak: public ziyaretçi asistanı ve admin içerik üretim sistemi.

## 2. Mevcut Durum
Public AI asistan Hukuk Bilgi Merkezi kaynaklarını kullanan RAG akışına bağlıdır. `lib/ai/retrieval.ts` yalnızca yayınlanmış, AI/asistan/RAG kullanımı açık, indeks durumu `INDEXED` olan aktif `KnowledgeDocument` chunk'larını getirir. `lib/ai/grounded-assistant.ts` kaynak bulunursa provider-backed grounded generation yapar; kaynak yoksa, provider hazır değilse, presentation mode aktifse veya provider cevabı güvenlik kontrolünden geçmezse genel model bilgisinden kesin cevap üretmeyen güvenli fallback üretir.

OpenAI credential yönetimi ve ayar ekranı hazırdır. Provider-backed generation yalnızca OpenAI provider seçili, asistan ve RAG açık, credential kayıtlı ve presentation mode kapalı olduğunda çalışır. AIConversation ve AIMessage konuşmayı tutar; RAG kaynak özeti, generation modu, model, fallback/hata kategorisi, süre, risk seviyesi ve insan incelemesi ihtiyacı mevcut `AIConversation.qualification` JSON alanında saklanır. Lexical retrieval için sentetik corpus ve deterministik kalite kapıları mevcuttur. OCR ve gerçek embedding/pgvector henüz yoktur.

## 3. Hedef Mimari
Public AI Assistant ziyaretçiyle konuşmalı, hukuki tavsiye vermeden ön bilgi toplamalı, uygun Hukuk Bilgi Merkezi kaynaklarını göstermeli, lead üretmeli ve süre riski varsa hızlı avukat yönlendirmesi yapmalıdır. Admin AI Content System ise içerik taslağı üretmeli; editör incelemesi, avukat onayı ve admin yayını olmadan public içerik üretmemelidir.

## 4. Ana Modüller
- Public AI Assistant: kategori, mesajlar, provider-backed kaynaklı yanıt, deadline risk, lead qualification.
- RAG retrieval: `KnowledgeDocument` + aktif `KnowledgeChunk` üzerinden kontrollü lexical retrieval ve sentetik kalite baseline'ı.
- Admin AI Conversations: RAG durumu, generation modu, kaynaklar, model, hata/fallback nedeni, süre ve CTA görünürlüğü.
- Admin AI Content: SERVICE, CITY_SERVICE_LANDING, ARTICLE, FAQ, GLOSSARY, CALCULATOR taslakları.
- Guardrails: garanti vermeme, hukuki tavsiye vermeme, KVKK hatırlatma, kaynak yoksa kesin cevap üretmeme.
- Provider: OpenAI ayarı ve provider-backed grounded generation hazır; production provider doğrulaması ayrı fazdır.
- OCR: DocumentAnalysis mock, gerçek OCR yok.

## 5. Veri Akışı
Ziyaretçi AI formunda consent verir. Mesaj sanitize edilir, lead qualification çalışır, Hukuk Bilgi Merkezi chunk'ları aranır. Kaynak yoksa provider çağrılmaz. Kaynak varsa ve provider hazırsa OpenAI structured JSON cevabı yalnızca getirilen kaynak bağlamıyla istenir, çıktı doğrulanır ve kaynak/fallback metadata'sı AIConversation olarak kaydedilir. `npm run test:rag-quality` aynı lexical retrieval mantığını production DB yerine sentetik fixture corpus üzerinde ölçer. Admin ekranı konuşma mesajlarını, lead skorunu ve RAG/generation özetini gösterir. Admin içerikte prompt ContentDraft'a dönüşür, taslak statüleri AI_DRAFT -> EDITOR_REVIEW -> LAWYER_REVIEW -> APPROVED -> PUBLISHED akışında ilerler.

## 6. Riskler
- Production provider doğrulaması yapılmadan canlı AI kalitesi garanti edilmemelidir.
- AI veri işleme KVKK metinlerinde açıkça düzenlenmelidir.
- Lexical retrieval pgvector değildir; sentetik baseline geçse de yüksek hacimli kaynaklarda sıralama kalitesi sınırlı kalabilir.
- Prompt injection, hallucination ve süre riski özel guardrail testleri istemeye devam eder.
- Kaynakların güncelliği ve avukat onayı production kalitesi için kritiktir.

## 7. Sonraki Adımlar
Production OpenAI provider doğrulaması yapılmalı, pgvector/embedding stratejisi tasarlanmalı, OCR ve belge analizi ayrı fazda eklenmeli, KVKK metinleri AI veri işleme açısından hukukçu tarafından onaylanmalı ve RAG kalite seti pgvector geçişinde karşılaştırmalı ölçüm için genişletilmelidir.
