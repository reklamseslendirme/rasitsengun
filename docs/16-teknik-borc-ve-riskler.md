# Teknik Borç ve Riskler

## 1. Amaç
Mevcut platformun canlıya çıkış ve LegalOS ölçeklenmesi önündeki teknik borçları açıkça listelemek.

## 2. Mevcut Durum
Kod tabanı lint, typecheck ve build seviyesinde sağlıklı görünmektedir. Ancak birçok kritik provider mock, hazırlık veya doğrulanmamış entegrasyon seviyesindedir. İçerikler ve hukuki metinler canlıya hazır değildir.

AI/RAG tarafında lexical retrieval, provider-backed grounded generation, RAG kalite baseline'ı ve hybrid semantic retrieval foundation hazırdır. Gerçek embedding storage, pgvector migration, backfill, production semantic retrieval ve OCR tamamlanmış değildir.

## 3. Hedef Mimari
Teknik borçlar fazlara bölünerek kapatılmalı; her risk için owner, öncelik, kabul kriteri ve test yöntemi belirlenmelidir. Production'a yalnızca doğrulanmış, izlenebilir ve geri alınabilir değişiklikler çıkmalıdır.

## 4. Ana Modüller
- OpenAI: credential/ayar altyapısı ve provider-backed grounded generation hazır; production provider doğrulaması eksik.
- Embedding/semantic retrieval: provider sözleşmesi, vector guard, hybrid ranker, diversity ve sentetik test adapter hazır; gerçek embedding, pgvector ve backfill eksik.
- RAG: Hukuk Bilgi Merkezi chunk'larıyla kaynaklı lexical retrieval, güvenli generation ve sentetik kalite baseline'ı var; production içerikle kalite doğrulaması eksik.
- Upload: local davranış korunur, production için S3/R2/MinIO provider altyapısı hazır; gerçek bucket doğrulaması eksik.
- PostgreSQL: canlı/staging test tamamlanmadı.
- KVKK metinleri: placeholder/onay bekleyen alanlar var.
- İçerikler: hizmet alanları ve profil için avukat onayı gerekir.
- RBAC: action-level denetim kritik kalmaya devam eder.
- Browser E2E: eksik.
- Monitoring: production gözlemleme yok.

## 5. Veri Akışı
Risklerin çoğu veri akışında ortaya çıkar: kullanıcı kişisel veri gönderir, belge yükler, AI ile konuşur, admin aksiyon alır, entegrasyon event üretir. Bu akışlarda provider, yetki, consent, audit ve storage kontrolleri eksikse production riski artar. Semantic retrieval devreye alınmadan önce embedding üretimi, saklama, model/dimension versioning, backfill idempotency ve rollback planı ayrıca doğrulanmalıdır.

## 6. Riskler
- Kişisel veri ve özel nitelikli belge sızıntısı.
- Yanlış AI cevabı, zayıf retrieval sıralaması veya hukuki tavsiye algısı.
- Sentetik semantic test sonucunun production semantic kalite kanıtı gibi yorumlanması.
- Eksik RBAC nedeniyle yetkisiz veri erişimi.
- Storage kaybı.
- SEO thin content ve reklam yasağı uyumsuzluğu.
- Bildirim entegrasyonu olmadığı için kaçan lead.
- pgvector migration/backfill sırasında maliyet, latency, model/dimension uyumsuzluğu veya rollback zorluğu.

## 7. Sonraki Adımlar
P0 riskler: KVKK, production secrets, PostgreSQL staging, gerçek storage bucket doğrulaması, RBAC audit. P1 riskler: OpenAI production doğrulaması, production içerikle RAG kalite doğrulaması, pgvector migration/backfill, OCR, WhatsApp, mail worker/cron, E2E, monitoring. P2 riskler: SEO intelligence, advanced analytics, SaaS readiness.

## 8. Semantic Storage Risk Notu
pgvector migration dosyasi ve semantic store kodu hazirdir. Migration zinciri project-scoped disposable Docker PostgreSQL + pgvector ortaminda basariyla uygulanmistir; bu test production veya Supabase dogrulamasi degildir. Mevcut lexical production davranisi korunur ve semantic retrieval varsayilan olarak kapali kalir.

Acik riskler: pgvector extension yetkisi, model/dimension karari, ANN index stratejisi, backfill maliyet limiti, stale embedding temizlik politikasi, latency gozlemi ve rollback proseduru. Gercek embedding backfill yalnizca production disi smoke ve avukat/onayli operasyon plani sonrasinda calistirilmalidir.

## 9. Backfill Sonrası Açık Riskler

Resumable runner, mock-write persistence, retry/cursor ve rollback sözleşmesi local disposable ortamda doğrulanmıştır. Buna rağmen aşağıdaki riskler açık kalır:

- Mock embedding gerçek semantic kaliteyi veya OpenAI maliyet/latency davranışını göstermez.
- Staging pgvector extension yetkisi ve migration rehearsal yapılmadı.
- Gerçek provider/model/dimension kararı verilmedi.
- Maliyet limiti, batch çalışma penceresi ve operasyon owner'ı belirlenmedi.
- Production içerikle shadow corpus ve hukuki kalite incelemesi yapılmadı.
- Eski embedding sürümleri korunur; retention/cleanup politikası ayrıca onaylanmalıdır.
- HNSW/IVFFLAT kararı hâlâ ertelenmiştir.

En güvenli rollback retrieval modunu `lexical` yapmak ve embedding kayıtlarını yerinde bırakmaktır. `vector` extension başka tablolarca kullanılabileceğinden kör biçimde drop edilmemelidir.

## 10. Local Demo Kabulü Sonrası Açık Riskler

- Ana sayfa hero görselinin harici Unsplash bağımlılığı kaldırıldı; optimize edilmiş yerel WebP asset ile local ve presentation ortamları offline çalışır. Production görsel kalite incelemesi yine içerik kabulünün parçası olmalıdır.
- Route smoke HTTP, metadata, görünür teknik metinler, presentation erişimi, temel veri izolasyonu ve hesaplama modu sözleşmelerini kontrol eder; tam tarayıcı E2E, görsel regresyon ve tüm form varyasyonlarının yerini tutmaz.
- Presentation bypass yalnız local host ve yönetilmeyen runtime için sınırlandırılmıştır. `PRESENTATION_MODE` production secret/config setine taşınmamalı ve production auth kabul testi ayrıca yapılmalıdır.
- Demo seed gerçek verileri hedeflemeyen ortak işaretle temizlenir; yine de sunumdan önce yerel DB yedeği ve `demo:clear` davranışı operasyonel olarak bilinmelidir.
- Formülü doğrulanmamış hesaplama araçları bilgi amaçlıdır. Hukukçu/mevzuat onayı olmadan yeniden hesaplama sonucu üretir hale getirilmemelidir.
- Mobil taşma için temel iPhone viewport kontrolü yapılmıştır; Safari cihaz matrisi, ekran okuyucu ve fiziksel cihaz form doldurma provası manuel olarak tamamlanmalıdır.
