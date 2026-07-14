# AI Motoru

## 1. Amaç
LegalOS içinde iki ayrı AI kullanımını tanımlamak: public ziyaretçi asistanı ve admin içerik üretim sistemi.

## 2. Mevcut Durum
Public AI asistan Hukuk Bilgi Merkezi kaynaklarını kullanan RAG akışına bağlıdır. `lib/ai/retrieval.ts` yalnızca yayınlanmış, AI/asistan/RAG kullanımı açık, indeks durumu `INDEXED` olan aktif `KnowledgeDocument` chunk'larını getirir. `lib/ai/grounded-assistant.ts` kaynak bulunursa provider-backed grounded generation yapar; kaynak yoksa, provider hazır değilse, presentation mode aktifse veya provider cevabı güvenlik kontrolünden geçmezse genel model bilgisinden kesin cevap üretmeyen güvenli fallback üretir.

OpenAI credential yönetimi ve ayar ekranı hazırdır. Provider-backed generation yalnızca OpenAI provider seçili, asistan ve RAG açık, credential kayıtlı ve presentation mode kapalı olduğunda çalışır. AIConversation ve AIMessage konuşmayı tutar; RAG kaynak özeti, generation modu, model, fallback/hata kategorisi, süre, risk seviyesi ve insan incelemesi ihtiyacı mevcut `AIConversation.qualification` JSON alanında saklanır. Lexical retrieval için sentetik corpus ve deterministik kalite kapıları mevcuttur.

Hybrid semantic retrieval foundation eklenmiştir: embedding provider sözleşmesi, vector validation/cosine yardımcıları, merkezi ağırlıklı hybrid ranker, kaynak çeşitlendirme katmanı ve sentetik semantic test adaptörü vardır. PostgreSQL tarafında ayrı `KnowledgeChunkEmbedding` tablosu için pgvector migration dosyası ve semantic store repository katmanı hazırlanmıştır. Production retrieval varsayılan olarak lexical kalır; migration uygulanmamış, gerçek embedding backfill yapılmamış ve production semantic activation açılmamıştır. OCR henüz yoktur.

## 3. Hedef Mimari
Public AI Assistant ziyaretçiyle konuşmalı, hukuki tavsiye vermeden ön bilgi toplamalı, uygun Hukuk Bilgi Merkezi kaynaklarını göstermeli, lead üretmeli ve süre riski varsa hızlı avukat yönlendirmesi yapmalıdır. Admin AI Content System ise içerik taslağı üretmeli; editör incelemesi, avukat onayı ve admin yayını olmadan public içerik üretmemelidir.

## 4. Ana Modüller
- Public AI Assistant: kategori, mesajlar, provider-backed kaynaklı yanıt, deadline risk, lead qualification.
- RAG retrieval: `KnowledgeDocument` + aktif `KnowledgeChunk` üzerinden kontrollü lexical retrieval, sentetik kalite baseline'ı, production'da kapalı hybrid ranking foundation ve explicit shadow mode sözleşmesi.
- Admin AI Conversations: RAG durumu, generation modu, kaynaklar, model, hata/fallback nedeni, süre ve CTA görünürlüğü.
- Admin AI Content: SERVICE, CITY_SERVICE_LANDING, ARTICLE, FAQ, GLOSSARY, CALCULATOR taslakları.
- Guardrails: garanti vermeme, hukuki tavsiye vermeme, KVKK hatırlatma, kaynak yoksa kesin cevap üretmeme.
- Provider/store: OpenAI ayarı ve provider-backed grounded generation hazır; embedding provider sözleşmesi ve semantic store repository hazırlanmıştır, production provider/embedding doğrulaması ayrı fazdır.
- OCR: DocumentAnalysis mock, gerçek OCR yok.

## 5. Veri Akışı
Ziyaretçi AI formunda consent verir. Mesaj sanitize edilir, lead qualification çalışır, Hukuk Bilgi Merkezi chunk'ları aranır. Kaynak yoksa provider çağrılmaz. Kaynak varsa ve provider hazırsa OpenAI structured JSON cevabı yalnızca getirilen kaynak bağlamıyla istenir, çıktı doğrulanır ve kaynak/fallback metadata'sı AIConversation olarak kaydedilir. Metadata içinde retrieval mode, lexical/semantic aday sayısı, embedding provider kullanım durumu, hybrid ağırlıkları, diversity ve shadow karşılaştırma özeti için güvenli alanlar hazırlanmıştır; varsayılan production kayıtlarında `retrievalMode=lexical` ve `embeddingProviderUsed=false` kalır. Shadow metadata ham vector, query embedding, API key, tam SQL veya tam provider request saklamaz.

`npm run test:rag-quality` lexical retrieval mantığını production DB yerine sentetik fixture corpus üzerinde ölçer. `npm run test:rag-hybrid` aynı fixture setinde sentetik semantic sinyalle hybrid ranker'ı ölçer ve lexical baseline ile karşılaştırır. Admin ekranı konuşma mesajlarını, lead skorunu ve RAG/generation özetini gösterir. Admin içerikte prompt ContentDraft'a dönüşür, taslak statüleri AI_DRAFT -> EDITOR_REVIEW -> LAWYER_REVIEW -> APPROVED -> PUBLISHED akışında ilerler.

## 6. Riskler
- Production provider doğrulaması yapılmadan canlı AI kalitesi garanti edilmemelidir.
- AI veri işleme KVKK metinlerinde açıkça düzenlenmelidir.
- Lexical retrieval pgvector değildir; hybrid foundation testte iyileşme gösterse de production semantic kalite için gerçek embedding, pgvector migration, backfill ve shadow evaluation gerekir.
- Prompt injection, hallucination ve süre riski özel guardrail testleri istemeye devam eder.
- Kaynakların güncelliği ve avukat onayı production kalitesi için kritiktir.

## 7. Sonraki Adımlar
Production OpenAI provider doğrulaması yapılmalı, pgvector migration önce disposable/staging ortamda uygulanmalı, embedding backfill ayrı onayla çalıştırılmalı, OCR ve belge analizi ayrı fazda eklenmeli, KVKK metinleri AI veri işleme açısından hukukçu tarafından onaylanmalı ve RAG kalite seti production içerikle genişletilmelidir.

## 8. Resumable Backfill ve Shadow Durumu

Semantic backfill runner bağımlılıkları ayrılmış `plan`, `mock_write` ve kapalı `provider_write` modlarıyla hazırlanmıştır. Batch size `4`, maksimum retry `2`, deterministik cursor, stale hash versioning, abort/resume ve güvenli rapor sözleşmeleri test edilmiştir. Disposable pgvector üzerinde ilk write, idempotent ikinci koşu, değişen chunk için yeni sürüm ve eski sürümün korunması doğrulanmıştır.

34 soruluk corpus disposable pgvector mock embedding kayıtlarıyla hidden shadow değerlendirmeden geçirilmiştir. Public sonuç lexical kalmış, NO_SOURCES `%100` korunmuş ve shadow failure lexical fallback'i bozmadığı doğrulanmıştır. Mock embedding gerçek semantic kalite kanıtı değildir; production provider ve `hybrid_active` kapalıdır.
