# Entegrasyonlar

## 1. Amaç
LegalOS'un dış servislerle nasıl bağlanacağını ve mevcut mock/adapter durumunu tanımlamak.

## 2. Mevcut Durum
OpenAI provider placeholderdır. WhatsApp ve email için IntegrationEvent kuyruğu ve mock adapterlar vardır. Storage local provider'a sabittir. Analytics, Search Console ve monitoring entegrasyonları henüz yoktur.

## 3. Hedef Mimari
Tüm dış servisler adapter ve event queue üzerinden bağlanmalıdır. Kritik entegrasyonlar retry, hata kaydı, status güncelleme, audit ve güvenli secret yönetimiyle çalışmalıdır.

## 4. Ana Modüller
- OpenAI: gerçek LLM provider.
- R2/S3/MinIO: kalıcı belge storage.
- SMTP/mail provider: randevu, lead ve belge bildirimleri.
- WhatsApp provider: internal lead ve randevu bildirimleri.
- Google Search Console: SEO performansı.
- Analytics: conversion funnel.
- Monitoring: uptime, error ve latency takibi.

## 5. Veri Akışı
Bir lead, randevu veya belge aksiyonu IntegrationEvent üretir. Worker/provider katmanı queued event'i işler, dış servise gönderir, processedAt/status/errorMessage alanlarını günceller. Storage tarafında upload provider dosyayı saklar ve Document kaydı URL/metadata taşır.

## 6. Riskler
- Queue var ancak gerçek worker/provider yoktur.
- Local storage production'da veri kaybı riski taşır.
- WhatsApp/mail teslimat hataları operasyonu etkiler.
- Secret yönetimi ve kişisel veri aktarımı KVKK açısından kritik konudur.

## 7. Sonraki Adımlar
Önce storage provider seçilmeli, sonra mail ve WhatsApp provider eklenmeli, IntegrationEvent worker tasarlanmalı, monitoring ve alerting kurulmalıdır.
