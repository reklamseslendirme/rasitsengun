# Programmatic SEO

## 1. Amaç
81 şehir x hizmet alanı mantığıyla ölçeklenebilir ama kalite kontrollü landing sayfaları üretmek.

## 2. Mevcut Durum
`City`, `ServiceArea`, `ServiceSeoProfile`, `CityServiceLanding`, `SeoContentBlock` ve `SeoAuditIssue` modelleri vardır. Local DB'de 81 şehir, 52 hizmet ve 3 indexlenebilir landing bulunmaktadır. Teorik aday sayısı 4212'dir; yalnızca kalite eşiğini geçen gerçek landingler sitemap'e girer.

## 3. Hedef Mimari
Her şehir+hizmet kombinasyonu otomatik indexlenmemelidir. Landing sayfası ancak yeterli yerel bağlam, özgün intro, FAQ, local examples, AI kısa cevap bloğu ve internal link yapısı varsa indexlenmelidir.

## 4. Ana Modüller
- City: şehir, slug, bölge, local context.
- ServiceArea: hizmet konusu ve temel içerik.
- CityServiceLanding: şehir+hizmet özel sayfa kaydı.
- SeoContentBlock: summary, process, documents, FAQ, costs, deadlines, examples, AI answer, CTA.
- ContentScore: içerik derinliği ölçümü.
- UniquenessScore: yerel özgünlük ölçümü.
- CanonicalMode: SELF, PARENT_SERVICE, CUSTOM.
- SeoAuditIssue: kalite ve noindex uyarıları.

## 5. Veri Akışı
Kullanıcı `/{sehir}/{hizmetSlug}` rotasına gelir. Sistem şehir ve hizmeti normalize eder, alias/canonical mapping uygular, DB landing varsa onu kullanır, yoksa fallback içerik üretir. ContentScore ve UniquenessScore eşiği geçerse index, geçmezse noindex/canonical parent yaklaşımı uygulanır.

## 6. Riskler
- Thin content üretimi domain kalitesini düşürebilir.
- Şehir özelinde gerçek bağlam yoksa sayfalar kopya görünür.
- Çok fazla noindex aday operasyonel olarak yanlış yorumlanabilir; bu bilinçli kalite filtresidir.
- Hukuki reklam yasağına aykırı lokal iddialar kullanılmamalıdır.

## 7. Sonraki Adımlar
Öncelikli şehir+hizmet listesi belirlenmeli, her landing için local examples ve FAQ eklenmeli, düşük skorlu sayfalar noindex bırakılmalı ve Search Console performansı ile kararlar güncellenmelidir.
