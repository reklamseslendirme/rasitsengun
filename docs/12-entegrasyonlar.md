# Entegrasyonlar

## 1. Amaç
LegalOS'un dış servislerle nasıl bağlanacağını ve mevcut mock/adapter durumunu tanımlamak.

## 2. Mevcut Durum
OpenAI için admin ayar ve credential saklama altyapısı hazırdır; gerçek assistant/content generation bu fazda çağrılmaz. Public AI asistan deterministik Hukuk Bilgi Merkezi retrieval akışını kullanır. Mail için `IntegrationEvent` kuyruğu, mock provider, SMTP provider ve güvenli test aksiyonu hazırdır; background worker/cron yoktur. Storage tarafında Local ve S3/R2/MinIO uyumlu provider abstraction hazırdır; gerçek bucket konfigürasyonu yapılmamıştır. WhatsApp, Search Console ve monitoring entegrasyonları henüz yoktur.

## 3. Hedef Mimari
Tüm dış servisler adapter ve event queue üzerinden bağlanmalıdır. Kritik entegrasyonlar retry, hata kaydı, status güncelleme, audit ve güvenli secret yönetimiyle çalışmalıdır.

## 4. Ana Modüller
- OpenAI: admin ayar/credential altyapısı hazır, gerçek LLM cevap üretimi ayrı faz.
- RAG: Hukuk Bilgi Merkezi chunk'larıyla kaynaklı deterministik retrieval hazır, pgvector/embedding ayrı faz.
- R2/S3/MinIO: kalıcı belge storage için provider altyapısı hazır, gerçek bucket ayrı faz.
- SMTP/mail provider: lead, randevu ve iletişim bildirim şablonları ve event processor hazır, worker/cron ayrı faz.
- WhatsApp provider: internal lead ve randevu bildirimleri için eksik.
- Google Search Console: SEO performansı için eksik.
- Analytics: conversion funnel temeli var, gelişmiş analytics eksik.
- Monitoring: uptime, error ve latency takibi eksik.

## 5. Veri Akışı
Bir lead, randevu veya belge aksiyonu `IntegrationEvent` üretir. Mail servis katmanı queued event'i claim eder, provider ile işler ve status/error bilgisini günceller; bu işlem henüz otomatik worker olarak çalışmaz. Storage tarafında upload provider dosyayı saklar ve Document kaydı URL/metadata taşır. AI tarafında OpenAI credential server-side saklanır, ancak public asistan bu fazda bilgi merkezi kaynaklı güvenli yanıt akışını kullanır.

## 6. Riskler
- Queue ve provider katmanları hazır olsa da otomatik worker/cron yoktur.
- Gerçek storage bucket bağlanmadan production belge upload açılmamalıdır.
- WhatsApp eksikliği operasyon bildirimlerini sınırlar.
- Gerçek OpenAI/OCR/embedding açıldığında KVKK, loglama ve secret yönetimi ayrıca denetlenmelidir.
- Secret yönetimi ve kişisel veri aktarımı KVKK açısından kritik konudur.

## 7. Sonraki Adımlar
Gerçek storage bucket ve SMTP bilgileri güvenli env ile bağlanmalı, mail worker/cron tasarlanmalı, WhatsApp provider seçilmeli, gerçek OpenAI generation için prompt/guardrail testleri hazırlanmalı, monitoring ve alerting kurulmalıdır.
