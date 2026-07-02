# Sistem Mimarisi

## 1. Amaç
LegalOS mimarisinin katmanlarını ve bu katmanların mevcut projedeki karşılığını tanımlamak. Amaç, public web sitesi ile operasyonel CRM ve AI/SEO motorlarının aynı platform içinde kontrollü büyümesini sağlamaktır.

## 2. Mevcut Durum
Uygulama Next.js App Router ile yapılandırılmıştır. `app/(public)` public siteyi, `app/admin` admin panelini, `app/(client)/panel` müvekkil panelini, `app/actions` server action katmanını, `lib` ise auth, AI, SEO, storage, security ve entegrasyon servislerini taşır. Prisma veri modeli geniştir ve CRM, SEO, AI, knowledge, hesaplama ve audit alanlarını kapsar.

## 3. Hedef Mimari
Hedef mimari katmanlıdır: Public Website, Admin Panel, Müvekkil Paneli, CRM, Programmatic SEO, AI Assistant, AI Content Draft System, Knowledge Graph, Calculation Engine, Storage, Integrations, Analytics ve Security. Her katman kendi veri modeline ve yetki sınırlarına sahip olmalı, ortak servisler `lib` altında adapter mantığıyla yönetilmelidir.

## 4. Ana Modüller
- Public Website: ziyaretçi trafiği, SEO ve form dönüşümleri.
- Admin Panel: operasyon ve içerik yönetimi.
- Müvekkil Paneli: müvekkil self-servis ekranları.
- CRM: Lead, Appointment, ClientCase, Task, Hearing, Notification.
- AI: konuşma, lead qualification, içerik taslağı.
- SEO: metadata, schema, sitemap, robots, programmatic landing.
- Storage: şimdilik local, hedef S3/R2.
- Integrations: event queue mevcut, gerçek provider eksik.

## 5. Veri Akışı
Public etkileşimler server action ile doğrulanır, Prisma üzerinden ilgili modele yazılır, gerekiyorsa ConsentLog, AuditLog, ConversionEvent ve IntegrationEvent oluşturulur. Admin kullanıcıları RBAC ile korunmuş sayfalardan bu kayıtları yönetir. SEO sayfaları DB ve config verisinden metadata, schema ve sitemap üretir.

## 6. Riskler
- Bazı servisler adapter arayüzüne sahip olsa da gerçek provider yoktur.
- Admin shell ve route koruması mevcut olsa da action-level RBAC ayrıca denetlenmelidir.
- Production Vercel ortamında local upload kalıcı değildir.
- Browser E2E ve izleme altyapısı eksiktir.

## 7. Sonraki Adımlar
Modül sınırları dokümante edilmeli, action permission matrisi çıkarılmalı, storage/integration providerları eklenmeli ve staging ortamında uçtan uca smoke test listesi oluşturulmalıdır.
