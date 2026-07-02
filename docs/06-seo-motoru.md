# SEO Motoru

## 1. Amaç
Public sitenin arama motoru görünürlüğünü ve LegalOS büyüme kanalını yöneten SEO altyapısını tanımlamak.

## 2. Mevcut Durum
Metadata helper, sitemap, robots, JSON-LD helperları, public article/service/glossary/calculator sayfaları ve programmatic landing sistemi mevcuttur. `SeoMeta` panelden path bazlı SEO override ve noindex bilgisi tutar.

## 3. Hedef Mimari
SEO motoru her public URL için title, description, canonical, robots, schema, internal link ve index/noindex kararını kontrollü üretmelidir. Search Console ve analytics verisi ileride geri besleme olarak kullanılmalıdır.

## 4. Ana Modüller
- Metadata: title, description, OG, Twitter, canonical.
- Canonical: self, parent service veya custom URL.
- Sitemap: static, service, article, glossary, calculator ve indexable landing.
- Robots: admin, panel ve login disallow.
- Schema: FAQ, Article, LegalService, Person, Organization, Breadcrumb, SoftwareApplication, WebPage.
- Noindex: funnel sayfaları, thin content, düşük özgünlük.
- Internal linking: hizmet, AI, ön görüşme, randevu, hesaplama bağlantıları.

## 5. Veri Akışı
Public route, DB veya config üzerinden içerik verisini alır. `createMetadata` canonical ve OG metadata üretir. JSON-LD helperları schema oluşturur. Sitemap, public içerik ve programmatic indexable path listesini birleştirir.

## 6. Riskler
- Hizmet içerikleri şablon ve zayıftır.
- Programmatic adayların çoğu gerçek landing değildir.
- Yanlış canonical/noindex kararı organik büyümeyi etkiler.
- Avukatlık reklam yasağına aykırı dil SEO içeriklerinde risk yaratır.

## 7. Sonraki Adımlar
Öncelikli hizmet içerikleri güçlendirilmeli, Search Console bağlanmalı, schema çıktıları test edilmeli, noindex kararları panelden izlenebilir hale getirilmelidir.
