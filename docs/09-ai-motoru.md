# AI Motoru

## 1. Amaç
LegalOS içinde iki ayrı AI kullanımını tanımlamak: public ziyaretçi asistanı ve admin içerik üretim sistemi.

## 2. Mevcut Durum
Public AI asistan artık Hukuk Bilgi Merkezi kaynaklarını kullanan deterministik bir RAG akışına bağlıdır. `lib/ai/retrieval.ts` yalnızca yayınlanmış, AI/asistan/RAG kullanımı açık, indeks durumu `INDEXED` olan aktif `KnowledgeDocument` chunk'larını getirir. `lib/ai/grounded-assistant.ts` kaynak bulunursa kaynaklı ön değerlendirme, kaynak bulunmazsa genel model bilgisinden kesin cevap üretmeyen güvenli fallback üretir.

OpenAI credential yönetimi ve ayar ekranı hazırdır, ancak gerçek OpenAI cevap üretimi bu fazda çağrılmaz. AIConversation ve AIMessage konuşmayı tutar; RAG kaynak özeti ve provider/fallback bilgisi mevcut `AIConversation.qualification` JSON alanında saklanır. Admin içerik tarafında ContentDraft onay ve yayın akışı mevcuttur. OCR ve gerçek embedding/pgvector henüz yoktur.

## 3. Hedef Mimari
Public AI Assistant ziyaretçiyle konuşmalı, hukuki tavsiye vermeden ön bilgi toplamalı, uygun Hukuk Bilgi Merkezi kaynaklarını göstermeli, lead üretmeli ve süre riski varsa hızlı avukat yönlendirmesi yapmalıdır. Admin AI Content System ise içerik taslağı üretmeli; editör incelemesi, avukat onayı ve admin yayını olmadan public içerik üretmemelidir.

## 4. Ana Modüller
- Public AI Assistant: kategori, mesajlar, kaynaklı yanıt, deadline risk, lead qualification.
- RAG retrieval: `KnowledgeDocument` + aktif `KnowledgeChunk` üzerinden kontrollü lexical retrieval.
- Admin AI Conversations: RAG durumu, kaynaklar, fallback nedeni ve CTA görünürlüğü.
- Admin AI Content: SERVICE, CITY_SERVICE_LANDING, ARTICLE, FAQ, GLOSSARY, CALCULATOR taslakları.
- Guardrails: garanti vermeme, hukuki tavsiye vermeme, KVKK hatırlatma, kaynak yoksa kesin cevap üretmeme.
- Provider: OpenAI ayarı hazır, gerçek cevap üretimi kapalı; deterministik kaynaklı akış varsayılan.
- OCR: DocumentAnalysis mock, gerçek OCR yok.

## 5. Veri Akışı
Ziyaretçi AI formunda consent verir. Mesaj sanitize edilir, lead qualification çalışır, Hukuk Bilgi Merkezi chunk'ları aranır ve yanıt kaynak/fallback bilgisiyle birlikte AIConversation olarak kaydedilir. Admin ekranı konuşma mesajlarını, lead skorunu ve RAG kaynak özetini gösterir. Admin içerikte prompt ContentDraft'a dönüşür, taslak statüleri AI_DRAFT -> EDITOR_REVIEW -> LAWYER_REVIEW -> APPROVED -> PUBLISHED akışında ilerler.

## 6. Riskler
- Gerçek provider yokken kullanıcıya yanıltıcı "canlı AI" algısı verilmemelidir.
- AI veri işleme KVKK metinlerinde açıkça düzenlenmelidir.
- Lexical retrieval pgvector değildir; yüksek hacimli kaynaklarda sıralama kalitesi sınırlı kalabilir.
- Prompt injection, hallucination ve süre riski özel guardrail testleri istemeye devam eder.
- Kaynakların güncelliği ve avukat onayı production kalitesi için kritiktir.

## 7. Sonraki Adımlar
Gerçek OpenAI assistant generation güvenli prompt ve structured output sözleşmesiyle bağlanmalı, pgvector/embedding stratejisi tasarlanmalı, OCR ve belge analizi ayrı fazda eklenmeli, KVKK metinleri AI veri işleme açısından hukukçu tarafından onaylanmalı ve RAG kalite ölçüm seti hazırlanmalıdır.
