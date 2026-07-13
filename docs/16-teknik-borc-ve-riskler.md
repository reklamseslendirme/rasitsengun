# Teknik Borç ve Riskler

## 1. Amaç
Mevcut platformun canlıya çıkış ve LegalOS ölçeklenmesi önündeki teknik borçları açıkça listelemek.

## 2. Mevcut Durum
Kod tabanı lint, typecheck ve build seviyesinde sağlıklı görünmektedir. Ancak birçok kritik provider mock veya placeholder seviyesindedir. İçerikler ve hukuki metinler canlıya hazır değildir.

## 3. Hedef Mimari
Teknik borçlar fazlara bölünerek kapatılmalı; her risk için owner, öncelik, kabul kriteri ve test yöntemi belirlenmelidir. Production'a yalnızca doğrulanmış, izlenebilir ve geri alınabilir değişiklikler çıkmalıdır.

## 4. Ana Modüller
- OpenAI: credential/ayar altyapısı ve provider-backed grounded generation hazır; production provider doğrulaması eksik.
- RAG: Hukuk Bilgi Merkezi chunk'larıyla kaynaklı retrieval, güvenli generation ve sentetik kalite baseline'ı var; pgvector/semantic embedding yok.
- Upload: local davranış korunur, production için S3/R2/MinIO provider altyapısı hazır; gerçek bucket doğrulaması eksik.
- PostgreSQL: canlı/staging test tamamlanmadı.
- KVKK metinleri: placeholder.
- İçerikler: hizmet alanları ve profil zayıf.
- RBAC: action-level denetim gerekli.
- Browser E2E: eksik.
- Monitoring: production gözlemleme yok.

## 5. Veri Akışı
Risklerin çoğu veri akışında ortaya çıkar: kullanıcı kişisel veri gönderir, belge yükler, AI ile konuşur, admin aksiyon alır, entegrasyon event üretir. Bu akışlarda provider, yetki, consent, audit ve storage kontrolleri eksikse production riski artar.

## 6. Riskler
- Kişisel veri ve özel nitelikli belge sızıntısı.
- Yanlış AI cevabı, zayıf retrieval sıralaması veya hukuki tavsiye algısı.
- Eksik RBAC nedeniyle yetkisiz veri erişimi.
- Storage kaybı.
- SEO thin content ve reklam yasağı uyumsuzluğu.
- Bildirim entegrasyonu olmadığı için kaçan lead.

## 7. Sonraki Adımlar
P0 riskler: KVKK, production secrets, PostgreSQL staging, gerçek storage bucket doğrulaması, RBAC audit. P1 riskler: OpenAI production doğrulaması, production içerikle RAG kalite doğrulaması, pgvector/embedding, OCR, WhatsApp, mail worker/cron, E2E, monitoring. P2 riskler: SEO intelligence, advanced analytics, SaaS readiness.
