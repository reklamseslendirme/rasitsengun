# LegalOS Master Blueprint v1.0 - Vizyon

## 1. Amaç
Bu belge, Av. Raşit ŞENGÜN için başlayan projenin yalnızca bir avukat web sitesi değil, uzun vadede hukuk odaklı bir LegalOS çekirdeğine dönüşmesini tanımlar. Hedef; SEO, CRM, AI asistan, içerik fabrikası, bilgi tabanı, müvekkil paneli ve entegrasyon altyapısını tek mimaride birleştirmektir.

## 2. Mevcut Durum
Proje Next.js, Prisma, SQLite geliştirme veritabanı ve PostgreSQL production hazırlığı ile kuruludur. Public site, admin panel, CRM, programmatic SEO, AI asistan, AI içerik taslakları, hesaplama araçları ve başlangıç müvekkil paneli mevcuttur. AI, RAG, storage, mail ve WhatsApp tarafı mock veya adapter seviyesindedir.

## 3. Hedef Mimari
Hedef mimari, tek avukat markasıyla başlayan ama çoklu ofis/SaaS potansiyeli taşıyan modüler bir hukuk operasyon platformudur. Public site yeni talep üretir, CRM bu talebi işler, AI ön hazırlık yapar, içerik fabrikası SEO büyümesini destekler, bilgi grafı ise hem arama hem AI cevap kalitesini besler.

## 4. Ana Modüller
- Public Website: SEO odaklı bilgilendirme ve dönüşüm kanalı.
- Admin Panel: içerik, CRM, SEO, AI ve operasyon yönetimi.
- Müvekkil Paneli: dosya, belge, randevu ve bildirim alanı.
- CRM: lead, randevu, müvekkil, dosya, görev ve duruşma akışları.
- SEO Motoru: metadata, schema, sitemap, canonical ve internal linking.
- Programmatic SEO: şehir + hizmet landing sistemi.
- AI Motoru: public asistan ve admin içerik üretimi.
- Knowledge Graph: hukuk kavramları, hizmetler, şehirler, içerikler ve belgeler arası ilişki katmanı.
- Integrations: mail, WhatsApp, storage, analytics, monitoring.

## 5. Veri Akışı
Ziyaretçi public site, SEO landing, hesaplama aracı veya AI asistan üzerinden gelir. Sistem bu etkileşimi Lead, AIConversation, CalculationResult veya ConversionEvent olarak kaydeder. Admin panelde lead randevuya, müvekkile ve dosyaya dönüştürülür; dosya içinde Document, Task, InternalNote, Hearing ve Notification kayıtları oluşur.

## 6. Riskler
- Ürünün vizyonu geniş, mevcut entegrasyonların bir kısmı mock seviyesindedir.
- Gerçek hukuk içerikleri ve KVKK metinleri tamamlanmadan production riski yüksektir.
- AI ve belge yükleme özel nitelikli veri riski doğurur.
- Çok modüllü yapı, RBAC ve test kapsamı güçlendirilmeden büyütülürse yönetim zorlaşır.

## 7. Sonraki Adımlar
Önce blueprint onaylanmalı, ardından gerçek avukat/iletişim/KVKK içerikleri tamamlanmalıdır. Staging PostgreSQL kurulumu, R2/S3 storage, mail/WhatsApp provider ve gerçek OpenAI/RAG katmanı fazlar halinde eklenmelidir.
