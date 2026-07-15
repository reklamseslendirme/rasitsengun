# Entegrasyonlar

## Faz 6C-2B-1 Storage Notu

S3-compatible storage provider önce disposable MinIO, ardından Cloudflare R2 EU staging private bucket üzerinde kabulden geçirildi. App proxy download modeli canonical kaldı; public object URL üretilmedi. Bucket-scoped Object Read & Write token ile upload/read/head/list/delete, compensation, reconciliation, outage ve çapraz bucket/admin retleri doğrulandı. Production bucket, lifecycle/versioning ve backup/export kararı ayrıdır.

## 1. Amaç
LegalOS'un dış servislerle nasıl bağlanacağını ve mevcut mock/adapter durumunu tanımlamak.

## 2. Mevcut Durum
OpenAI için admin ayar, credential saklama ve provider-backed grounded assistant generation altyapısı hazırdır. Public AI asistan, Hukuk Bilgi Merkezi retrieval sonucunda kaynak bulursa ve provider hazırsa OpenAI üzerinden kaynaklara bağlı structured JSON cevap üretir; kaynak yoksa veya provider güvenli çalışmazsa fallback kullanır.

Embedding provider sözleşmesi, vector guard yardımcıları ve hybrid semantic retrieval foundation hazırlanmıştır. PostgreSQL için ayrı `KnowledgeChunkEmbedding` tablosunu oluşturan pgvector migration dosyası ve native SQL semantic store katmanı hazırdır. Ancak migration uygulanmamıştır, production semantic retrieval kapalıdır ve gerçek embedding üretimi/backfill yapılmamıştır.

Mail için `IntegrationEvent` kuyruğu, mock provider, SMTP provider ve güvenli test aksiyonu hazırdır; background worker/cron yoktur. Storage tarafında Local ve S3/R2/MinIO uyumlu provider abstraction ile gerçek Cloudflare R2 staging private bucket kabulü tamamlanmıştır. Production storage konfigürasyonu yapılmamıştır. WhatsApp, Search Console ve monitoring entegrasyonları henüz yoktur.

## 3. Hedef Mimari
Tüm dış servisler adapter ve event queue üzerinden bağlanmalıdır. Kritik entegrasyonlar retry, hata kaydı, status güncelleme, audit ve güvenli secret yönetimiyle çalışmalıdır. Semantic retrieval tarafında önce shadow evaluation, sonra kontrollü feature flag ile aktivasyon hedeflenmelidir.

## 4. Ana Modüller
- OpenAI: admin ayar/credential altyapısı ve provider-backed grounded generation hazır; production provider doğrulaması ayrı faz.
- Embedding: provider sözleşmesi, model/dimension/timeout/batch ayarları, vector guard helper'ları, PostgreSQL semantic store repository ve dry-run backfill planlayıcısı hazır; gerçek provider çağrısı ve backfill ayrı faz.
- RAG: Hukuk Bilgi Merkezi chunk'larıyla kaynaklı lexical retrieval ve güvenli generation hazır; hybrid ranker, diversity ve shadow mode test altyapısı hazır, production pgvector rollout ayrı faz.
- R2/S3/MinIO: provider altyapısı ve gerçek R2 staging kabulü hazır; production bucket ayrı faz.
- SMTP/mail provider: lead, randevu ve iletişim bildirim şablonları ve event processor hazır, worker/cron ayrı faz.
- WhatsApp provider: internal lead ve randevu bildirimleri için eksik.
- Google Search Console: SEO performansı için eksik.
- Analytics: conversion funnel temeli var, gelişmiş analytics eksik.
- Monitoring: uptime, error ve latency takibi eksik.

## 5. Veri Akışı
Bir lead, randevu veya belge aksiyonu `IntegrationEvent` üretir. Mail servis katmanı queued event'i claim eder, provider ile işler ve status/error bilgisini günceller; bu işlem henüz otomatik worker olarak çalışmaz. Storage tarafında upload provider dosyayı saklar ve Document kaydı URL/metadata taşır.

AI tarafında OpenAI credential server-side saklanır; public asistan yalnızca getirilen Hukuk Bilgi Merkezi kaynaklarını provider bağlamı olarak kullanır ve güvenli metadata'yı AIConversation içinde tutar. Semantic retrieval için hazırlanan ayarlar varsayılan kapalıdır; synthetic test adapter ve dry-run planner dışında gerçek embedding provider çağrısı yapılmaz. Shadow mode kullanıcı sonucunu değiştirmeden yalnız toplu karşılaştırma metadata'sı üretmek üzere tasarlanmıştır.

## 6. Riskler
- Queue ve provider katmanları hazır olsa da otomatik worker/cron yoktur.
- Gerçek storage bucket bağlanmadan production belge upload açılmamalıdır.
- WhatsApp eksikliği operasyon bildirimlerini sınırlar.
- Production OpenAI ve embedding kullanımı için KVKK, loglama, secret yönetimi, maliyet limiti ve provider hata izleme ayrıca denetlenmelidir.
- Secret yönetimi ve kişisel veri aktarımı KVKK açısından kritik konudur.

## 7. Sonraki Adımlar
Production storage bucket ve SMTP bilgileri güvenli env ile bağlanmalı, mail worker/cron tasarlanmalı, WhatsApp provider seçilmeli, OpenAI provider production doğrulaması yapılmalı, backfill ayrı onayla uygulanmalı, RAG kalite test seti production içerikle genişletilmeli, monitoring ve alerting kurulmalıdır.

## 8. Faz 6C-1 Staging/Production Entegrasyon Sözleşmesi

Staging ve production entegrasyonları `docs/29-staging-production-readiness.md` ve `docs/30-environment-ve-secret-sozlesmesi.md` belgelerindeki environment sözleşmesine bağlandı. Production readiness testi `MAIL_PROVIDER=MOCK`, `STORAGE_PROVIDER=LOCAL`, public bucket işareti, HTTP canonical URL ve readiness onayı olmadan `hybrid_active` kullanımını reddeder.

Bu fazda gerçek SMTP, S3/R2, OpenAI, Supabase, Vercel veya production DB bağlantısı yapılmadı. Storage ve mail provider katmanları yalnız staging kabul matrisindeki kontrollü doğrulama fazlarında gerçek provider bilgisiyle çalıştırılmalıdır.

## 9. Faz 6C-2A-1A PostgreSQL Kabul Notu

Disposable PostgreSQL + pgvector kabul provası gerçek provider entegrasyonu kullanmadan tamamlandı. `KnowledgeChunkEmbedding` pgvector tablosu, mock vector insert/read, migration no-op, drift, seed ve backup/restore kontrolleri local Docker ortamında geçti. Gerçek Supabase/staging entegrasyonu için hâlâ staging-only credential, backup/PITR ve açık remote migration onayı gerekir.
## Faz 6C-2C-1 Mail Provider Kabulu

Mail provider katmani `MOCK` ve `SMTP` providerlarini destekler. SMTP yolu Nodemailer kullanir; timeout, From/Reply-To validation, TO/CC/BCC recipient allowlist ve header injection korumasi merkezi validator uzerinden calisir.

Disposable Mailpit kabulu `npm run test:mail:acceptance` ile yapilir. Bu kabul gercek staging SMTP yerine gecmez; release gate mail alani en fazla `ready_with_configuration` seviyesine cikar.
