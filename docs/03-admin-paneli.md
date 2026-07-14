# Admin Paneli

## 1. Amaç
Admin panelinin LegalOS operasyon merkezi olarak rolünü tanımlamak. Panel; CRM, içerik, SEO, AI, hesaplama araçları, bilgi tabanı, kullanıcılar ve sistem sağlığı için ana kontrol yüzeyidir.

## 2. Mevcut Durum
`app/admin` altında dashboard, leads, randevular, müvekkiller, dosyalar, belgeler, görevler, notlar, duruşmalar, bildirimler, KPI, sistem sağlığı, kullanıcılar, AI içerik, AI görüşmeleri, bilgi tabanı, programatik SEO ve hesaplama araçları ekranları bulunur. Sidebar gruplu hale getirilmiştir. RBAC görünürlük kuralları role helper fonksiyonlarıyla uygulanır.

## 3. Hedef Mimari
Admin paneli modül bazlı, role-aware ve audit edilebilir bir çalışma alanı olmalıdır. Her aksiyonun yetki kontrolü, validasyonu, audit kaydı ve kullanıcıya anlaşılır geri bildirimi bulunmalıdır.

## 4. Ana Modüller
- Dashboard ve KPI: operasyon özeti.
- CRM: lead, randevu, müvekkil, dosya, belge.
- Operasyon: görev, not, duruşma, bildirim, log.
- İçerik & SEO: hizmet, makale, SSS, sözlük, SEO meta, programmatic SEO.
- AI & Bilgi Tabanı: AI içerik, bilgi kaynakları, AI ayarları.
- Yönetim: kullanıcılar, ekip avukatları, site ayarları, KVKK metinleri.

## 5. Veri Akışı
Admin kullanıcı giriş yaptıktan sonra cookie session ve role bilgisiyle panele erişir. Listeler Prisma sorguları ile DB'den çekilir. Formlar server actionlara gider; Zod validasyonundan geçer, ilgili model güncellenir ve gerektiğinde redirect/feedback üretilir.

## 6. Riskler
- Sayfa düzeyinde RBAC vardır ancak tüm server actionlar için ayrıntılı permission matrisi gözden geçirilmelidir.
- Bazı ekranlar MVP CRUD seviyesindedir.
- İçerik yayınında avukat onayı süreci UI'da görünse de süreç disiplinle işletilmelidir.

## 7. Sonraki Adımlar
Action-level RBAC audit'i yapılmalı, kritik aksiyonlara AuditLog eklenmeli, admin E2E testleri yazılmalı ve içerik onay akışı net statü kurallarıyla güçlendirilmelidir.

## 8. Sistem Sağlığı Operasyon Görünümü

`/admin/sistem-sagligi` veritabanı integrity, local storage, son backup, restore rehearsal, storage reconciliation, audit/compensation, provider yapılandırması, presentation mode, retrieval mode, sistem zamanı ve toplu disk bilgisini merkezi health-check katmanından gösterir. Kontroller birbirinden izoledir; bir kontrol hatası ekranın tamamını 500 durumuna düşürmez.

Ekran mutlak local path, database URL, belge adı, bucket credential, SMTP şifresi veya API key göstermez. Presentation mode sırasında gerçek provider testi otomatik çalıştırılmaz; yalnız yapılandırma özeti gösterilir.

Belge path onarım görünümü yalnız sağlıklı, problemli, manual-review ve missing-file sayılarını; son plan/prova durumunu ve aktif apply yapılmadığını gösterir. Hash'lenmemiş record ID, dosya adı veya local path ekrana çıkmaz.
