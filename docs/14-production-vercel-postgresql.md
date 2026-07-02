# Production: Vercel ve PostgreSQL

## 1. Amaç
Local geliştirmeden Vercel staging/production ortamına geçiş stratejisini tanımlamak.

## 2. Mevcut Durum
Local geliştirme SQLite kullanır. PostgreSQL için ayrı Prisma schema ve `prisma/postgresql/migrations/20260621100000_init` migration dosyası vardır. `vercel-build` script'i PostgreSQL Prisma Client üretip Next build çalıştırır. Migration/seed build sırasında otomatik çalışmaz.

## 3. Hedef Mimari
Staging ve production PostgreSQL ortamları ayrı olmalıdır. Migration kontrollü job veya manuel komutla uygulanmalı, seed production güvenlik kurallarına uymalıdır. Domain canonical değeri `https://rasitsengun.av.tr` olmalıdır.

## 4. Ana Modüller
- PostgreSQL DATABASE_URL ve DIRECT_URL.
- Vercel environment variables.
- Prisma generate ve migration scripts.
- Seed güvenliği: ADMIN_EMAIL, ADMIN_PASSWORD, SEED_DEMO_DATA.
- Upload storage: R2/S3 olmadan production upload kapalı.
- Canonical/domain: NEXT_PUBLIC_SITE_URL.

## 5. Veri Akışı
Deployment öncesi PostgreSQL migration uygulanır, gerekiyorsa güvenli seed çalışır. Vercel build PostgreSQL Prisma Client üretir ve Next.js build alır. Runtime DB bağlantısı DATABASE_URL üzerinden çalışır. Public SEO URL'leri NEXT_PUBLIC_SITE_URL ile canonical üretir.

## 6. Riskler
- PostgreSQL migration canlı ortamda henüz test edilmemiştir.
- Local SQLite migration geçmişi production'a doğrudan uygulanmamalıdır.
- R2/S3 olmadan upload açılırsa dosyalar kaybolabilir.
- Default admin bilgileri production'da kesinlikle kullanılmamalıdır.

## 7. Sonraki Adımlar
Supabase/Neon gibi PostgreSQL staging kurulmalı, migration + seed test edilmeli, Vercel env seti tamamlanmalı, storage provider bağlanmalı ve preview URL smoke testleri yapılmalıdır.
