# Av. Raşit ŞENGÜN Hukuk Platformu

SEO odaklı, KVKK ve avukatlık reklam yasağı hassasiyetleri gözetilerek hazırlanmış Next.js tabanlı hukuk platformudur. Public site, CRM, admin ve müvekkil panelleri, hesaplama araçları, AI ön görüşme ve Hukuk Bilgi Merkezi local presentation verisiyle birlikte çalışır; production provider ve hukuki içerik onayları ayrı fazlarda tamamlanır.

## Kurulum

```bash
npm install
cp .env.example .env
npm run db:generate
npm run db:migrate
npm run db:seed
npm run dev
```

Uygulama varsayılan olarak `http://localhost:3000` adresinde çalışır. Production canonical/domain değeri `NEXT_PUBLIC_SITE_URL=https://rasitsengun.av.tr` üzerinden verilir.

## Test Komutları

- `npm run test:rag-quality`: Sentetik fixture corpus ile RAG retrieval kalite metriklerini ve regresyon kapılarını çalıştırır; gerçek DB, OpenAI veya network çağrısı yapmaz.
- `npm run test:ai-rag`: Grounded AI akışı için provider çağırmadan hedefli güvenlik, kaynak ve CTA testlerini çalıştırır.
- `npm run test:editorial-workflow`: Canonical editoryal status, transition, rol yeteneği, revision onayı, publication gate, risk/source ve sitemap sözleşmelerini DB/network kullanmadan doğrular.
- `npm run test:editorial:security-hardening:contract`: PostgreSQL-only editorial hardening migration'inin kapsam, siralama, default ACL ve secret-siz statik sozlesmesini dogrular.
- `npm run test:editorial:security-hardening:postgres`: Preserved rollback dump kopyasini disposable PostgreSQL 17 uzerinde restore eder; editorial privilege hardening migration, no-op, drift, runtime smoke ve post-hardening restore kabulunu gercek staging'e baglanmadan dogrular.
- `npm run test:editorial:backfill-executor:contract`: Deterministik legacy backfill executor sozlesmesini, approval/publication yazmama kapisini ve secret/PII sizdirmezlik kontrollerini DB/network kullanmadan dogrular.
- `npm run test:editorial:backfill-executor:postgres`: Preserved rollback dump kopyasini disposable PostgreSQL 17 uzerinde restore eder; `68` legacy public adayi `IN_REVIEW` + `IMPORT` olarak item/revision/target/audit kayitlarina tasir, replay/resume/rollback/concurrency ve post-backfill dump/restore kabulunu gercek staging'e baglanmadan dogrular.
- `npm run test:editorial:review-center`: Avukat Icerik Onay Merkezi read-only liste/detay, RBAC, filtre, no-mutation ve admin UI sozlesmesini DB/network kullanmadan dogrular.
- `npm run test:editorial:revision-workflow`: Insan revision ve duzeltme talebi foundation sozlesmesini, feature gate, RBAC, CSRF/origin, idempotency, append-only ve no approval/publication kapilarini DB/network kullanmadan dogrular.
- `npm run test:editorial:revision-workflow:postgres`: Preserved rollback dump kopyasini disposable PostgreSQL 17 uzerinde restore eder; `68/68/68/0/0` baseline'dan changes request ve HUMAN revision kabulunu `68/69/68/0/0` sonucuyla, concurrency ve dump/restore dahil dogrular.
- `npm run test:editorial:pilot-revision-manifest`: Deterministik aday secimi, exact offline Revision 2 payload, source/legal risk kapilari, checksum ve PII/secret sanitization sozlesmesini sentetik veriyle dogrular.
- `npm run test:staging:editorial:review-center`: Yalniz acik read-only staging onayiyle gercek staging queue sayimlarini, pagination/filter smoke'u, detail read'i ve metadata degismezligini secret/raw content yazdirmadan dogrular.
- `npm run test:staging:editorial:pilot-revision-analysis`: Yalniz acik salt-okunur onayla gercek staging `68` item inventory'sini repeatable-read snapshot icinde analiz eder, ignored exact manifesti uretir ve pre/post write `0` kapisini dogrular.
- `npm run test:staging:editorial:pilot-revision-rollout:contract`: Atomic primary rollout, exact manifest, actor, dump/restore, failure injection, idempotency, no approval/publication ve secret-safe runner sozlesmesini DB/network kullanmadan dogrular.
- `npm run test:staging:editorial:pilot-revision-rollout`: Yalniz iki exact runtime onayiyla taze dump, disposable kabul, tek primary HUMAN Revision 2 staging transaction'i, replay ve post-write restore zincirini calistirir.
- `npm run test:staging:editorial:security-hardening`: Yalniz acik staging hardening onayiyle exact migration/no-op, disposable replay, read-only post-check ve secret-safe kabul raporu calistirir.
- `npm run test:production-readiness`: Staging/production env sözleşmesini statik olarak doğrular; remote DB, SMTP, S3/R2, OpenAI veya Vercel bağlantısı yapmaz.
- `npm run test:rate-limit`: Provider-neutral rate-limit memory provider, HMAC key, client IP ve policy katalog testlerini remote servis kullanmadan çalıştırır.
- `npm run test:rate-limit:integration`: 429/header, provider outage fail mode, dry-run ve observability redaction davranışını doğrular.
- `npm run test:rate-limit:upstash`: Gerçek credential kullanmadan atomik EVAL/TTL, concurrency, timeout, auth/quota/network hata eşleme ve HMAC key privacy kontrollerini çalıştırır.
- `npm run test:staging:rate-limit:preflight`: Git-ignore edilen staging env ile secret-safe REST/TLS `PING` kontrolü yapar; key oluşturmaz.
- `npm run test:staging:rate-limit:acceptance`: Yalnız onaylı staging kaynağında kısa ömürlü sentetik HMAC key'leriyle atomik sayaç, TTL, concurrency, auth ve cleanup kabulünü çalıştırır.
- `npm run ops:rate-limit:check`: Rate-limit provider/env kararını secret veya key yazdırmadan raporlar; remote bağlantı yapmaz.
- `npm run test:routes:presentation`: Local SQLite ve geçici `127.0.0.1:3011` sunucusuyla temel public, admin ve panel rotalarını doğrular; test sonunda yalnız kendi açtığı sunucuyu kapatır.
- `npm run test:presentation-mode`: Presentation bypass'ın yalnız local hostlarda çalıştığını ve managed/production ortamlarda kapalı kaldığını doğrular.
- `npm run test:auth-roles`: Admin ve müvekkil presentation kimliklerinin rol ve veri kapsamını doğrular.
- `npm run test:security-authorization`: Local SQLite üzerinde geçici iki müvekkil/avukat veri setiyle route, rol, session durumu ve nesne sahipliği saldırı senaryolarını doğrular; test kayıtlarını sonunda temizler.
- `npm run test:storage-security`: MIME imzası, boyut sınırı, path traversal, UUID storage key ve güvenli indirme dosya adı kontrollerini dış servis kullanmadan çalıştırır.
- `npm run test:storage:acceptance`: Disposable local MinIO ile private S3-compatible upload/read/head/delete, compensation, reconciliation ve outage kabulünü çalıştırır; test sonunda container/volume temizler.
- `npm run test:staging:storage:preflight`: Yalnız onaylı Cloudflare R2 EU staging bucket kimliğini, private erişimi ve least-privilege sınırlarını secret göstermeden doğrular.
- `npm run test:staging:storage:acceptance`: Gerçek R2 staging bucket üzerinde sentetik fixture, proxy download sözleşmesi, compensation, reconciliation, outage ve cleanup kabulünü çalıştırır.
- `npm run ops:storage:check`: Storage env sözleşmesini remote bağlantı yapmadan ve endpoint/credential yazdırmadan raporlar.
- `npm run test:local-workflows`: Demo verisiyle temel local form ve hesaplama akışlarını dış provider çağrısı olmadan doğrular.
- `npm run test:vector-utils`: Embedding/vector yardımcılarının boyut, finite sayı, sıfır norm ve cosine guard testlerini çalıştırır.
- `npm run test:rag-hybrid`: Sentetik semantic test sinyaliyle lexical ve hybrid retrieval metriklerini yan yana karşılaştırır; gerçek embedding, DB veya OpenAI çağrısı yapmaz.
- `npm run test:semantic-store`: pgvector migration SQL'i, PostgreSQL schema temsili ve semantic store guard testlerini çalıştırır; remote DB kullanmaz.
- `npm run test:semantic-shadow`: lexical, hybrid shadow ve explicit hybrid active sözleşmesini mock semantic store ile doğrular.
- `npm run semantic:backfill:plan`: fixture tabanlı dry-run backfill planı üretir; provider çağrısı, DB write veya migration uygulaması yapmaz.
- `npm run semantic:backfill:mock`: Mevcut project-scoped disposable pgvector ortamında deterministik test provider ile resumable backfill smoke çalıştırır; production veya remote DB kullanmaz.
- `npm run test:semantic-backfill`: Plan/write, idempotency, stale version, retry, abort/resume ve güvenlik kapılarını bellek içi bağımlılıklarla doğrular.
- `npm run test:semantic-shadow-evaluation`: 34 soruluk corpus'u disposable pgvector mock embedding kayıtlarıyla lexical/hybrid shadow olarak karşılaştırır.
- `npm run test:pgvector`: Project-scoped disposable Docker PostgreSQL + pgvector ortamında PostgreSQL migration zincirini, `KnowledgeChunkEmbedding` tablosunu, vector upsert'i, exact cosine query'yi ve ikinci migration deploy no-op davranışını doğrular; test sonunda container ve volume temizlenir.
- `npm run test:postgres:acceptance`: Disposable `pgvector/pgvector:pg16` PostgreSQL üzerinde 4 migration, ikinci deploy no-op, drift, staging seed, workflow smoke, pg_dump/restore ve failure provasını doğrular.
- `npm run test:staging:postgres:acceptance`: Yalnız onaylı Supabase staging kimliğinde sentetik `.test` workflow, concurrency, mock pgvector ve zorunlu cleanup kabulünü çalıştırır; production URL'lerini reddeder.

## Local Presentation

Local sunum verisini hazırlamak için `npm run demo:seed`, yalnız `PRESENTATION_DEMO_2026` işaretli kayıtları temizlemek için `npm run demo:clear` kullanılır. Demo scripti `NODE_ENV=production` veya SQLite dışı `DATABASE_URL` ile güvenli biçimde durur.

`PRESENTATION_MODE=true` yalnız local hostlarda admin ve demo müvekkil sunum akışını kolaylaştırır. Managed runtime, public domain, gerçek OpenAI/embedding, SMTP ve production storage kullanımı bu modda devre dışı kalır; production authentication davranışının yerine geçmez.

Presentation mode `NODE_ENV=production` altında tamamen kapalıdır. Local presentation sırasında admin, panel ve public form POST istekleri salt okunur politika ile reddedilir; demo auth kalıcı veri veya provider işlemi başlatamaz.

## Yetkilendirme ve Belge Erişimi

Panel sorguları session kullanıcısının `sub` değeriyle ve ownership koşuluyla çalışır. Admin/avukat nesne güncellemeleri server action seviyesinde yeniden yetkilendirilir; yalnız arayüzde buton gizlemeye güvenilmez. Belge indirmeleri `/api/documents/[id]/download` üzerinden session + ownership kontrolünden geçer ve doğrudan `/uploads/...` erişimi kapalıdır.

Production S3/R2 kullanımı için bucket private ACL ve signed/server-side download doğrulaması ayrıca yapılmalıdır. Local güvenlik kapıları production bucket politikasının yerine geçmez.

Local kabul kapsamı ve manuel sunum kontrol listesi için [docs/22-local-kabul-ve-demo-kapanisi.md](./docs/22-local-kabul-ve-demo-kapanisi.md) belgesine bakın.

## Environment Variables

- `DATABASE_URL`: PostgreSQL bağlantı adresi.
- `DIRECT_URL`: Prisma migration için doğrudan PostgreSQL adresi.
- `APP_ENV`: `local`, `staging` veya `production` ortam adı. Staging/production ayrımı için `NODE_ENV` ile birlikte değerlendirilir.
- `AUTH_SECRET`: JWT oturum imzalama anahtarı. Production ortamında uzun ve rastgele olmalıdır.
- `NEXT_PUBLIC_SITE_URL`: Canonical, sitemap, OpenGraph ve schema URL’leri için site URL’si. Production: `https://rasitsengun.av.tr`.
- `PRESENTATION_MODE`: Yalnız local sunum için kullanılabilir; production ve staging readiness bunu reddeder.
- `RATE_LIMIT_PROVIDER`: Varsayılan `memory`. Local/test için `memory`, dağıtık staging/production hazırlığı için `upstash` desteklenir; `noop` ve `unconfigured` production'da reddedilir.
- `RATE_LIMIT_PREFIX`, `RATE_LIMIT_HASH_SECRET`, `RATE_LIMIT_TRUST_PROXY`, `RATE_LIMIT_DRY_RUN`, `RATE_LIMIT_PROVIDER_TIMEOUT_MS`, `RATE_LIMIT_DISTRIBUTED_ACCEPTANCE_PASSED`: Namespace, HMAC secret, proxy trust, dry-run, timeout ve gerçek staging kabul sözleşmesi.
- `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`: Yalnız server-side Upstash REST/TLS bağlantı alanlarıdır. Token secret'tır; URL ve token loglanmaz veya `NEXT_PUBLIC_` olarak tanımlanmaz.

Gerçek Upstash staging kabulü `rasit-sengun-staging-rate-limit` kaynağında tamamlandı. Acceptance key cleanup sonucu `0`, staging rate-limit gate `pass`, production rate-limit gate ise ayrı credential ve production kabulü beklediği için `blocked` durumundadır.
- `LOG_LEVEL`: Production'da `debug` veya `trace` kullanılmamalıdır.
- `MAX_UPLOAD_SIZE_MB`: Dosya yükleme üst limiti.
- `AI_PROVIDER`: Şimdilik `mock`.
- `SEMANTIC_RETRIEVAL_ENABLED`: Varsayılan `false`. Production retrieval bu değer açılmadan lexical kalır.
- `RETRIEVAL_MODE`: Varsayılan `lexical`. İzin verilen güvenli değerler `lexical`, `hybrid_shadow`, `hybrid_active`; active rollout bu fazda açılmamalıdır.
- `HYBRID_ACTIVE_READINESS_CONFIRMED`: `hybrid_active` için ayrı staging/production onay bayrağıdır; varsayılan `false`.
- `EMBEDDING_PROVIDER`, `EMBEDDING_MODEL`, `EMBEDDING_DIMENSION`, `EMBEDDING_TIMEOUT_MS`, `EMBEDDING_BATCH_SIZE`: Semantic retrieval/pgvector hazırlık ayarları. Resumable runner plan ve disposable mock-write modunda doğrulanmıştır; gerçek provider backfill veya production activation yapılmamıştır.
- `MAIL_PROVIDER`: Varsayılan `MOCK`. SMTP bilgileri eksikse gerçek e-posta gönderimi yapılmaz.
- `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASSWORD`: SMTP provider için server-side bağlantı alanları.
- `MAIL_FROM_NAME`, `MAIL_FROM_ADDRESS`, `MAIL_REPLY_TO`: E-posta gönderici ve yanıt adresleri. SMTP şifresi client tarafına çıkarılmaz.
- `STORAGE_PROVIDER`, `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_BUCKET_PUBLIC`, `S3_SIGNED_URL_TTL_SECONDS`, `S3_KEY_PREFIX`: Production belge yükleme için private S3/R2/MinIO sözleşmesi. `S3_BUCKET_PUBLIC=true` production readiness tarafından reddedilir.
- `S3_REQUEST_TIMEOUT_MS`, `STORAGE_DISPOSABLE_ACCEPTANCE_PASSED`, `STAGING_STORAGE_ACCEPTANCE_PASSED`: Provider timeout, disposable MinIO ve gerçek staging storage kabul sinyalleri. Staging kabulü production bucket onayı anlamına gelmez.
- `SEED_PROFILE`: Varsayılan `local`. Staging PostgreSQL kabulünde `staging` profili demo/presentation kayıtlarını üretmeden reserved `.test` kullanıcıları ve sistem verilerini kurar.
- `STAGING_POSTGRES_ACCEPTANCE_PASSED`, `STAGING_POSTGRES_BACKUP_RESTORE_PASSED`: Gerçek staging migration ve dump/restore kabul kanıtını release gate'e taşır. Production database veya production PITR onayı anlamına gelmez.

Production/staging hazırlık belgeleri için [docs/29-staging-production-readiness.md](./docs/29-staging-production-readiness.md), [docs/30-environment-ve-secret-sozlesmesi.md](./docs/30-environment-ve-secret-sozlesmesi.md) ve [docs/31-staging-kabul-matrisi.md](./docs/31-staging-kabul-matrisi.md) dosyalarına bakın.

## Database

Prisma modelleri `prisma/schema.prisma` içindedir. Başlıca modeller: `User`, `LawyerProfile`, `ServiceArea`, `Article`, `FAQ`, `GlossaryTerm`, `Lead`, `Appointment`, `ClientCase`, `Document`, `AIConversation`, `AIMessage`, `ContentDraft`, `SiteSetting`, `SeoMeta`, `ConsentLog`, `AuditLog`, `Notification`, `ContactMessage`.

```bash
npm run db:migrate
npm run db:seed
```

Seed script başlangıç hizmet alanlarını, örnek makaleleri, SSS kayıtlarını, sözlük terimlerini, site ayarlarını ve admin kullanıcısını oluşturur.

## Admin Kullanıcısı

Seed sonrası giriş:

- E-posta: `admin@example.com`
- Şifre: `ChangeMe!2026`

Production öncesinde bu kullanıcı ve şifre değiştirilmelidir.

## Proje Mimarisi

- `app/(public)`: Public web sitesi, SEO sayfaları, formlar ve AI asistan.
- `app/admin`: RBAC korumalı admin panel.
- `app/(client)/panel`: Müvekkil paneli başlangıç iskeleti.
- `components`: Public, admin, form, SEO ve UI bileşenleri.
- `lib/auth`: JWT cookie session, RBAC ve giriş aksiyonları.
- `lib/ai`: Mock/OpenAI provider hazırlığı, guardrails, grounded RAG, lexical retrieval, hybrid ranking foundation, semantic shadow orchestration, pgvector semantic store sozlesmesi, embedding provider sözleşmesi ve disclaimer middleware.
- `lib/storage`: Local storage provider ve S3/R2/MinIO için adapter arayüzü.
- `lib/validations`: Zod form doğrulamaları.
- `lib/security`: Rate limit, audit log, consent log ve sanitization yardımcıları.
- `lib/rate-limit`: Provider-neutral rate-limit provider, güvenli HMAC key, client IP ve policy katalog katmanı.
- `config`: Site, i18n, navigation, hizmet alanları ve seed içerikleri.

## Hukuki ve Etik Notlar

Platform bilgilendirme amaçlıdır. Metinlerde sonuç garantisi, üstünlük iddiası veya agresif pazarlama dili kullanılmamalıdır. Gerçek yayın öncesinde KVKK, çerez, kullanım şartları ve tüm hizmet metinleri hukukçu tarafından onaylanmalıdır.

## AI Asistan Güvenlik Notları

AI asistan hukuki tavsiye vermez; sadece ön bilgilendirme, dosya özeti ve randevu hazırlığı yapar. Mock cevaplar dahil her yanıtta şu uyarı bulunur:

> Bu içerik hukuki tavsiye değildir, avukat incelemesi gerekir.

Production ortamında gerçek provider bağlanmadan önce prompt injection, veri minimizasyonu, log saklama, rate limit ve açık rıza akışları ayrıca test edilmelidir.

## Vercel Staging Deploy

Local geliştirme SQLite ile devam eder. Vercel staging/production ortamında PostgreSQL için ayrı Prisma schema ve ayrı migration dizini kullanılır:

- Local schema: `prisma/schema.prisma`
- PostgreSQL schema: `prisma/postgresql/schema.prisma`
- PostgreSQL migrations: `prisma/postgresql/migrations`

SQLite migration geçmişi production veritabanına uygulanmaz. PostgreSQL için temiz başlangıç migration dosyası `prisma/postgresql/migrations/20260621100000_init/migration.sql` altındadır.

Semantic retrieval icin PostgreSQL tarafinda `prisma/postgresql/migrations/20260714010000_pgvector_semantic_shadow_storage/migration.sql` dosyasi hazirlandi. Dort migration onayli Supabase staging PostgreSQL 17 ortaminda uygulanmis, ikinci deploy no-op ve drift sifir olarak dogrulanmistir; production veritabanina uygulanmamistir.

Editorial persistence ve PostgreSQL-only hardening migration gercek staging'de applied durumdadir. Editoryal tablolar bos kaldi; `PUBLIC`, `anon` ve `authenticated` table/sequence privilege toplam `0`, RLS `5/5`, ikinci deploy no-op ve drift zero olarak dogrulandi. Backfill, legacy reapproval ve production editorial migration ayri onay bekler. Detay: [docs/61-gercek-staging-editorial-security-hardening-rollout.md](./docs/61-gercek-staging-editorial-security-hardening-rollout.md).

Deterministik legacy backfill executor yalniz offline/disposable PostgreSQL 17 kopyasinda kabul edildi. `68` item, `68` revision, `68` target link ve `68` guvenli audit event olustu; approval/publication `0` kaldi ve legacy public serving degismedi. Gercek staging backfill write halen ayri acik onay ve taze rollback dump gerektirir. Detay: [docs/63-editorial-legacy-backfill-executor.md](./docs/63-editorial-legacy-backfill-executor.md).

Gercek staging legacy editorial backfill rollout tamamlandi. `68` legacy public kayit `IN_REVIEW` durumunda revision `1` / `IMPORT` olarak canonical item-revision-target queue'ya tasindi; approval/publication `0`, legacy content/score/sitemap/public serving degismezligi ve post-backfill dump/restore `pass` olarak dogrulandi. Detay: [docs/64-gercek-staging-editorial-legacy-backfill-rollout.md](./docs/64-gercek-staging-editorial-legacy-backfill-rollout.md).

Avukat Icerik Onay Merkezi read-only temeli eklendi. `/admin/icerik-onay-merkezi` queue liste/detay, kalite/source/publication gate ve legacy serving durumunu canonical editorial kayitlardan okur; staging kabulunde `68` item salt okunur goruldu, approval/publication `0`, publication-ready `0` ve yazma `0` olarak dogrulandi. Detay: [docs/65-avukat-icerik-onay-merkezi-read-only.md](./docs/65-avukat-icerik-onay-merkezi-read-only.md).

Insan revision duzenleme ve duzeltme talebi foundation'i local/disposable PostgreSQL 17 uzerinde kabul edildi. Feature gate `EDITORIAL_REVISION_MUTATIONS_ENABLED` varsayilan kapali, gercek staging/production fail-closed, approval/publication `0` ve legacy public serving degismez kalir. Detay: [docs/66-editorial-revision-ve-duzeltme-talebi-foundation.md](./docs/66-editorial-revision-ve-duzeltme-talebi-foundation.md).

Gercek staging salt-okunur pilot revision analizi tamamlandi. `68` IN_REVIEW item icinden `5` family'yi temsil eden `5` aday deterministik secildi; primary icin source-sufficient, medium-risk, exact offline Revision 2 / HUMAN / IN_REVIEW payload hazirlandi. Provisional kalite `93`, uniqueness risk `LOW`, real staging write `0`; manifest Git-ignore kapsamindadir. Detay: [docs/67-gercek-staging-pilot-revision-analizi.md](./docs/67-gercek-staging-pilot-revision-analizi.md).

Exact primary pilot icin gercek staging atomic HUMAN Revision 2 rollout'u tamamlandi. Taze rollback dump ve disposable PostgreSQL 17 failure/concurrency/replay kabulunden sonra tek Serializable transaction ile final `68/69/68/0/0`, `68 IN_REVIEW`, AuditLog `75`, score `null/null` ve `PENDING_REMEASUREMENT` sonucu alindi. Approval/publication `0`, legacy/public serving degismez ve replay no-op kaldı. Detay: [docs/68-gercek-staging-pilot-human-revision-rollout.md](./docs/68-gercek-staging-pilot-human-revision-rollout.md).

Local disposable smoke testi icin `docker-compose.pgvector-test.yml` ve `npm run test:pgvector` kullanilir. Bu test yalniz `127.0.0.1` uzerindeki project-scoped Docker container'a baglanir, production credential kullanmaz ve test sonunda container/network/volume temizler.

### Supabase PostgreSQL

1. Supabase üzerinde yeni bir proje oluşturun.
2. Connection string değerlerini alın:
   - pooled/app URL: `DATABASE_URL`
   - direct/session URL: `DIRECT_URL`
3. URL sonuna gerekiyorsa `?schema=public` ekleyin.
4. İlk staging migration için yerelden ya da CI job üzerinden çalıştırın:

```bash
npm run db:generate:postgres
npm run db:migrate:postgres
npm run db:seed:postgres
```

### Vercel Environment Variables

Staging için önerilen minimum env listesi:

```bash
DATABASE_URL="postgresql://..."
DIRECT_URL="postgresql://..."
AUTH_SECRET="long-random-secret"
NEXT_PUBLIC_SITE_URL="https://rasitsengun.av.tr"
AI_PROVIDER="mock"
MAX_UPLOAD_SIZE_MB="10"
ADMIN_EMAIL="staging-admin@example.com"
ADMIN_PASSWORD="replace-with-long-staging-password"
SEED_DEMO_DATA="true"
ALLOW_LOCAL_UPLOADS_IN_PRODUCTION="false"
AI_CREDENTIALS_ENCRYPTION_KEY=""
MAIL_PROVIDER="MOCK"
SMTP_HOST=""
SMTP_PORT=""
SMTP_SECURE="false"
SMTP_USER=""
SMTP_PASSWORD=""
MAIL_FROM_NAME="Av. Raşit ŞENGÜN"
MAIL_FROM_ADDRESS=""
MAIL_REPLY_TO="info@rasitsengun.av.tr"
```

Opsiyonel storage env'leri:

```bash
STORAGE_PROVIDER="s3"
S3_ENDPOINT=""
S3_BUCKET=""
S3_ACCESS_KEY_ID=""
S3_SECRET_ACCESS_KEY=""
S3_PUBLIC_BASE_URL=""
```

`NEXT_PUBLIC_SITE_URL` production canonical domain için `https://rasitsengun.av.tr` olmalıdır. Preview deploylarda bu değişken verilmezse uygulama `VERCEL_URL` üzerinden preview URL ile çalışabilir.

### Vercel Build Command

Vercel build command:

```bash
npm run vercel-build
```

Bu komut PostgreSQL Prisma Client üretir ve `next build` çalıştırır. Migration ve seed build aşamasında otomatik çalıştırılmaz; staging DB için ayrı deploy job ya da manuel komut kullanılmalıdır.

### Seed Güvenliği

Staging seed, `ADMIN_EMAIL` ve `ADMIN_PASSWORD` ile admin oluşturur. Production ortamında bu env'ler yoksa veya `admin@example.com / ChangeMe!2026` defaultları bırakılırsa seed hata verir. Production'da demo CRM verileri varsayılan olarak basılmaz; gerekiyorsa bilinçli şekilde `SEED_DEMO_DATA=true` verilir.

### Upload Durumu

Vercel local filesystem kalıcı olmadığı için belge yükleme production modunda local storage ile kapalıdır. Cloudflare R2 EU staging private bucket kabulü tamamlanmıştır; production upload yalnız ayrı production bucket, credential, lifecycle/versioning ve backup/export kabulünden sonra açılmalıdır.

### Preview Test URL Listesi

Staging deploy sonrası şu URL'leri kontrol edin:

- `/`
- `/hizmet-alanlari`
- `/makaleler`
- `/sss`
- `/hukuk-sozlugu`
- `/hesaplama-araclari`
- `/hesaplama-araclari/kidem-tazminati-hesaplama`
- `/on-gorusme`
- `/randevu`
- `/admin`
- `/admin/hesaplama-araclari`
- `/admin/programatik-seo`
- `/sitemap.xml`
- `/robots.txt`

### Production Öncesi

- Production `AUTH_SECRET`, `ADMIN_EMAIL`, `ADMIN_PASSWORD` değerlerini staging'den farklı ve güçlü yapın.
- PostgreSQL migration deploy çıktısını saklayın.
- S3/R2/MinIO storage provider bağlanmadan belge upload özelliğini açmayın.
- OpenAI gerçek provider bağlanmadan `AI_PROVIDER=mock` durumunu kullanıcıya ve admin ekibine açık tutun.
- Sitemap/canonical çıktılarının `https://rasitsengun.av.tr` döndüğünü kontrol edin.

### OpenAI ve AI Credential Yönetimi

- OpenAI API anahtarı `.env` dosyasına yazılmaz; `Admin > AI Ayarları` ekranından girilir.
- API anahtarı panelden kaydedilmeden önce `AI_CREDENTIALS_ENCRYPTION_KEY` tanımlı olmalıdır.
- `AI_CREDENTIALS_ENCRYPTION_KEY` en az 32 byte uzunluğunda güçlü ve rastgele bir değer olmalıdır.
- Bu şifreleme anahtarı değişirse daha önce kaydedilen OpenAI credential kaydı çözülemez; anahtarı yeniden panelden girmek gerekir.
- Preview ve production ortamlarında aynı credential kaydı kullanılacaksa `AI_CREDENTIALS_ENCRYPTION_KEY` dikkatli ve tutarlı yönetilmelidir.
- OpenAI kullanımı açılmadan önce `Admin > AI Ayarları` ekranından bağlantı testi yapılmalıdır.
- Mock provider aktifken OpenAI isteği gönderilmez; içerik üretimi ve public AI asistan varsayılan olarak mock/beta modunda kalır.

### AI Asistan RAG ve Provider-backed Generation

- Public `/ai-asistan` formu Hukuk Bilgi Merkezi kaynaklarını kullanarak kaynaklı ön değerlendirme üretir.
- Retrieval yalnızca yayınlanmış, AI/asistan/RAG kullanımı açık, `INDEXED` durumundaki aktif `KnowledgeDocument` chunk'larını kullanır.
- Kaynak bulunursa ve `Admin > AI Ayarları` tarafında OpenAI provider, asistan ve RAG açık + credential kayıtlı ise cevap OpenAI provider üzerinden yalnızca getirilen kaynak bağlamına bağlı üretilir.
- Kaynak yoksa, provider hazır değilse, presentation mode aktifse veya provider cevabı güvenlik kontrolünden geçmezse genel model bilgisinden kesin hukuki cevap üretilmez; güvenli fallback ve anlamlı CTA gösterilir.
- RAG kaynak özeti, generation modu, model, provider/fallback nedeni, süre, risk ve insan incelemesi ihtiyacı mevcut `AIConversation.qualification` JSON alanında tutulur ve `Admin > AI Görüşmeleri` ekranında görünür.
- Lexical retrieval için deterministik kalite baseline'ı vardır: 34 sentetik soru ile Recall@1/3/5, MRR, NO_SOURCES doğruluğu, kaynak sızıntısı ve güvenlik kapıları ölçülür.
- Hybrid semantic retrieval foundation hazırdır: embedding provider sözleşmesi, vector guard yardımcıları, hybrid lexical-semantic ranker, diversity katmanı ve `npm run test:rag-hybrid` komutu eklenmiştir.
- PostgreSQL pgvector shadow storage migration dosyası ve `KnowledgeChunkEmbedding` schema temsili Supabase staging'de uygulanmış ve mock vector smoke ile doğrulanmıştır; production migration ve gerçek embedding backfill yapılmamıştır.
- Semantic store repository, exact cosine query, shadow orchestration, resumable backfill runner ve 34 soruluk shadow evaluation hazırdır. Production retrieval varsayılan olarak hâlâ lexical çalışır.
- `hybrid_shadow` kullanıcı sonucunu değiştirmeden güvenli metadata üretmek için tasarlanmıştır. `hybrid_active` sözleşmesi vardır ama bu fazda kapalıdır.
- Sentetik semantic test sinyali production embedding kalitesi kanıtı değildir; gerçek embedding backfill yapılmamıştır ve ANN/HNSW/IVFFLAT indeks kararı ertelenmiştir.
- Production provider doğrulaması, pgvector/embedding migration, OCR ve production RAG kalite doğrulaması ayrı fazlarda tamamlanmalıdır.

### E-posta Provider Altyapısı

- Mail entegrasyonu varsayılan olarak `MAIL_PROVIDER=MOCK` ile çalışır; bu modda gerçek e-posta gönderilmez.
- SMTP kullanılacaksa `MAIL_PROVIDER=SMTP` ve tüm `SMTP_*` alanları production ortamında server-side env olarak tanımlanmalıdır.
- SMTP şifresi loglanmaz, client HTML'e çıkmaz ve admin panelinde gösterilmez.
- `Admin > Sistem Sağlığı` ekranında yalnız SUPER_ADMIN e-posta bağlantı testini çalıştırabilir. SMTP bilgisi yoksa test güvenli şekilde mock mod mesajı verir.
- `IntegrationEvent` kuyruğundaki e-posta olayları için servis katmanı hazırdır; bu fazda background worker veya cron kurulmamıştır.

### Kritik İş Akışı Bütünlüğü

- Public lead ve randevu formlarında telefon/e-posta normalize edilir; kısa zaman penceresinde aynı içerik ve aynı zaman dilimiyle tekrarlanan gönderimler idempotent no-op olarak ele alınır.
- Lead -> müvekkil, lead -> randevu ve lead -> dosya dönüşümleri Prisma transaction içinde çalışır. Tekrar çağrıda mevcut hedef kayıt döner; yarım client/case/appointment kaydı bırakılmaz.
- Randevu, görev ve duruşma durum geçişleri server-side doğrulanır. Kapalı veya arşivli dosyaya yeni görev, duruşma ya da müvekkil belgesi eklenmez.
- Belge upload akışı storage yazımından sonra DB metadata/analiz/consent transaction'ı başarısız olursa provider `delete` işlemiyle dosyayı geri almaya çalışır. Cleanup başarısızlığı hassas içerik olmadan audit edilir.
- CLIENT bildirimleri yalnız güvenli `/panel` yollarına ve ilgili müvekkile ait case/document/appointment kayıtlarına bağlanabilir.
- Local doğrulama komutu: `npm run test:critical-workflows`. Test geçici SQLite kayıtlarını ve sahte storage provider'ını kullanır; production provider çağrısı yapmaz.

### Local Backup, Restore ve Operasyon Sağlığı

- `npm run ops:backup:plan`: aktif local SQLite ve `public/uploads` kapsamını yalnız raporlar; dosya yazmaz.
- `npm run ops:backup:create`: açık komutla `var/backups/<backup-id>` altında SQLite `VACUUM INTO` snapshot, storage kopyası ve SHA-256 manifest üretir.
- `npm run ops:restore:verify`: son tamamlanmış backup'ın manifest, checksum, path ve SQLite bütünlüğünü doğrular.
- `npm run ops:restore:rehearse`: backup'ı OS temp altında disposable hedefe açar, tabloları okur ve temp alanını temizler. Aktif DB/storage değiştirilmez.
- `npm run ops:storage:reconcile`: Document metadata ile local fiziksel dosyaları salt okunur karşılaştırır.
- `npm run ops:backup:retention:plan`: günlük/haftalık/aylık saklama adaylarını raporlar; silme yapmaz.
- Backup içine `.env*`, credential, `.next`, `node_modules`, log/cache, Git metadata veya generated Prisma client alınmaz. Gerçek restore apply bu fazda kapalıdır.
- Operasyon testleri: `test:ops-backup`, `test:ops-restore`, `test:storage:reconciliation`, `test:system-health`.
- Belge path analizi: `npm run ops:storage:path-repair:plan`. Bu komut metadata veya dosya değiştirmez; record ID'lerini hash'ler ve path'leri maskeler.
- Disposable path onarım provası: `npm run ops:storage:path-repair:rehearse`. Yalnız doğrulanmış backup kopyasında güvenli kayıtları prova eder; aktif apply kapalıdır.
- Faz 6B-4A kabulünde 9 metadata kaydının 3'ü fiziksel dosyayla sağlıklı, 6'sı fiziksel dosyası eksik/manual review olarak sınıflandırıldı. Aktif DB için uygulanabilir güncelleme sayısı `0` kaldı.
- Eksik local belge remediation analizi: `npm run ops:storage:missing-documents:plan`. Yalnız izinli local upload ve doğrulanmış backup storage köklerinde arama yapar; belge adı, absolute path veya müvekkil bilgisi yazmaz.
- Eksik local belge disposable provası: `npm run ops:storage:missing-documents:rehearse`. Faz 6B-4B kabulünde altı eksik kaydın tamamı açık presentation/demo metadata olarak sınıflandırıldı; disposable kopyada altı demo metadata kaldırılınca reconciliation `6 -> 0` oldu. Aktif DB/storage değişmedi ve aktif apply hâlâ yoktur.
- Onaylı local demo metadata temizliği: `npx tsx scripts/local-missing-documents-remediation.ts apply --backup=<backup-id> --apply --i-approve-demo-cleanup`. Faz 6B-4C'de kullanıcı onayıyla yalnız altı doğrulanmış demo metadata kaydı aktif local SQLite DB'den transaction içinde kaldırıldı; belge metadata sayısı `9 -> 3`, reconciliation `6 -> 0` oldu ve fiziksel storage checksum'ı değişmedi. Backup ve aktif DB dosyaları Git'e alınmaz.
- İlgili test: `npm run test:storage:missing-documents`.

## Sonraki Geliştirme Adımları

- Admin CRUD ekranlarını hizmet alanı, makale, SSS, sözlük ve SEO ayarları için tamamlamak.
- NextAuth/Auth.js veya kurumsal SSO gereksinimi varsa mevcut session katmanını genişletmek.
- Production private storage bucket, lifecycle/versioning ve backup/export kararlarını doğrulamak.
- Gerçek embedding backfill ve shadow rollout fazını ayrı onay, maliyet limiti ve rollback planıyla uygulamak.
- Randevu bildirimleri için e-posta/SMS entegrasyonu eklemek.
- Gerçek biyografi, baro sicil/TBB numarası, iletişim bilgileri ve ofis görsellerini doğrulamak.
# Internet Exposure Security Gate

Faz 6C-2D-1 ile merkezi HTTP guvenlik basliklari, CSP, request ID, preview/staging noindex izolasyonu, minimal health endpointleri ve private beta release gate hazirlandi.

- `npm run test:release-readiness`: Security header, CSP, robots/noindex, health, request ID, redaction ve private beta release gate kontrollerini remote baglanti yapmadan calistirir.
- Security headers ve cache/noindex siniflandirmasi `proxy.ts` uzerinden merkezilesir.
- CSP minimumlari: `default-src 'self'`, `object-src 'none'`, `base-uri 'self'`, `frame-ancestors 'none'`, `form-action 'self'`.
- HSTS yalniz production runtime'da ve konservatif `max-age=15552000` ile uygulanir.
- `/api/health/live` yalniz process canliligini, `/api/health/ready` ise secret icermeyen toplu durumu dondurur.
- Preview, staging, test ve local presentation ortamlari robots/metadata seviyesinde `noindex, nofollow, noarchive` davranir.
- Private beta release gate staging database/migration ve gerçek staging storage kabulünü `pass` olarak ayırır; production database/PITR, production storage, mail, monitoring, KVKK ve domain/DNS blokajları devam eder.

# Gercek Staging PostgreSQL Kabulu

Faz 6C-2A-2B'de redakte kimlik kilidi ile dogrulanan Supabase staging PostgreSQL 17 hedefinde 4 migration uygulandi. Ikinci deploy no-op, Prisma drift sifir, staging seed `52` hizmet alani ve `81` sehir ile idempotent, sentetik workflow/concurrency/pgvector smoke ve cleanup basarili oldu.

Migration oncesi ve sonrasi custom-format dump'lar Git-ignore edilen operasyon alaninda checksum ile korundu. Post-migration dump PG17 + pgvector disposable hedefe restore edildi ve Prisma read kabulunden gecti. Production DB, production PITR, Vercel veya deploy bu kabulun kapsami degildir. Detay: [docs/47-gercek-staging-postgresql-kabulu.md](./docs/47-gercek-staging-postgresql-kabulu.md).

Detay: [docs/34-internete-acilma-guvenlik-katmani.md](./docs/34-internete-acilma-guvenlik-katmani.md), [docs/35-private-beta-release-gate.md](./docs/35-private-beta-release-gate.md), [docs/36-browser-mobil-kabul-matrisi.md](./docs/36-browser-mobil-kabul-matrisi.md).

# Observability ve Incident Response

Faz 6C-2D-2 ile provider-neutral observability interface, event sozlesmesi, redaction pipeline, noop/console/memory adapterlari, dry-run alarm kurallari ve incident response dokumantasyonu eklendi. Gercek Sentry/Datadog/Grafana/Better Stack veya webhook entegrasyonu yoktur.

- `npm run test:observability`
- `npm run test:observability:alerts`
- `npm run ops:observability:check`

Detay: [docs/37-monitoring-ve-incident-response.md](./docs/37-monitoring-ve-incident-response.md), [docs/38-observability-event-sozlesmesi.md](./docs/38-observability-event-sozlesmesi.md), [docs/39-monitoring-provider-secim-matrisi.md](./docs/39-monitoring-provider-secim-matrisi.md).
# Internet Exposure Security Gate

Faz 6C-2D-1 ile merkezi HTTP guvenlik basliklari, CSP, request ID, preview/staging noindex izolasyonu, minimal health endpointleri ve private beta release gate hazirlandi.

- `npm run test:release-readiness`: Security header, CSP, robots/noindex, health, request ID, redaction ve private beta release gate kontrollerini remote baglanti yapmadan calistirir.
- Security headers ve cache/noindex siniflandirmasi `proxy.ts` uzerinden merkezilesir.
- CSP minimumlari: `default-src 'self'`, `object-src 'none'`, `base-uri 'self'`, `frame-ancestors 'none'`, `form-action 'self'`.
- HSTS yalniz production runtime'da ve konservatif `max-age=15552000` ile uygulanir.
- `/api/health/live` yalniz process canliligini, `/api/health/ready` ise secret icermeyen toplu durumu dondurur.
- Preview, staging, test ve local presentation ortamlari robots/metadata seviyesinde `noindex, nofollow, noarchive` davranir.
- Private beta release gate staging PostgreSQL ve staging storage kabulünü production database/PITR ve production storage kabulünden ayırır; mail, monitoring, KVKK ve domain/DNS blokajları devam eder.

Detay: [docs/34-internete-acilma-guvenlik-katmani.md](./docs/34-internete-acilma-guvenlik-katmani.md), [docs/35-private-beta-release-gate.md](./docs/35-private-beta-release-gate.md), [docs/36-browser-mobil-kabul-matrisi.md](./docs/36-browser-mobil-kabul-matrisi.md).
# SMTP Mailpit Acceptance

Faz 6C-2C-1 ile mail provider altyapisi gercek credential kullanmadan disposable Mailpit uzerinde dogrulanir.

- `npm run test:mail:acceptance`: localhost-bound gecici Mailpit ile SMTP send, allowlist, header injection, outage ve redakte observability kabulunu calistirir.
- `npm run ops:mail:check`: Mail env sozlesmesini remote SMTP baglantisi yapmadan ve host/recipient/secret yazdirmadan raporlar.

Bu kabul gercek staging SMTP, SPF/DKIM/DMARC veya bounce/delivery gorunurlugunun yerine gecmez.

# Editoryal Persistence Foundation

Faz 7A-1B-1 ile canonical editoryal yaşam döngüsü `EditorialItem`, append-only revision temeli, revision'a bağlı lawyer approval, publication history ve gerçek domain FK'leri kullanan typed target link modeliyle SQLite/PostgreSQL şemalarına additive olarak eklendi.

- `npm run test:editorial:schema-parity`
- `npm run test:editorial:migration:sqlite`
- `npm run test:editorial:migration:postgres`

Disposable kabulde her provider için 25 bütünlük/transaction kontrolü geçti; PostgreSQL ikinci deploy no-op, drift sıfır ve dump/restore doğrulandı. Mevcut içerik, public status/index/sitemap ve legacy kayıtlar değiştirilmedi. Gerçek staging migration, backfill ve persistence service hâlâ blokludur. Detay: [docs/55-editorial-persistence-ve-migration-temeli.md](./docs/55-editorial-persistence-ve-migration-temeli.md).

# Editorial Persistence Service

Faz 7A-1B-2 adds transaction-based editorial persistence services, append-only revisions, optimistic concurrency, approval/schedule/publish persistence, publication gate integration and a read-only dry-run backfill planner.

- `npm run test:editorial:persistence`
- `npm run test:editorial:persistence:sqlite`
- `npm run test:editorial:persistence:postgres`
- `npm run test:editorial:backfill-planner`
- `npm run ops:editorial:plan-backfill`

No schema or migration changed. No real staging database was contacted, no legacy backfill was performed and public serving behavior remains unchanged. See [docs/56-editorial-persistence-service-ve-backfill-planner.md](./docs/56-editorial-persistence-service-ve-backfill-planner.md).

# Real Staging Editorial Preflight

Faz 7A-1B-3A added two guarded acceptance runners:

- `npm run test:staging:editorial:preflight`
- `npm run test:staging:editorial:restore`

The preflight contacted only the approved `rasit-sengun-staging` Supabase PostgreSQL 17 target in read-only mode. Project fingerprint matched, applied migrations were `4`, the pending editorial migration was not applied, staging editorial table count was `0`, and pre/post metadata immutability passed.

The public-schema custom dump checksum was `248e361ad66ceb4c6937787b88bcaa9ecbeb696f75867d2a15ab8c0acfd3cd3f` with byte size `137362`. It was restored only into disposable PostgreSQL 17; the pending editorial migration was applied only there, second deploy was no-op, drift was zero, and the read-only planner classified `68` legacy public records as `LEGACY_PUBLIC_REAPPROVAL_REQUIRED`.

No real staging migration or backfill write was performed. Dump, temp state and disposable container cleanup completed. See [docs/57-gercek-staging-editorial-preflight-ve-restore.md](./docs/57-gercek-staging-editorial-preflight-ve-restore.md).

# Real Staging Editorial Privilege Analysis

Faz 7A-1B-3C-1 added a read-only staging privilege analyzer:

- `npm run test:editorial:privilege-analysis`
- `npm run test:staging:editorial:privileges`

The approved staging target is now at 5 applied migrations with 5 empty editorial tables. The blocked rollout was traced to `anon` and `authenticated` table privileges on all 5 editorial tables, not to effective `PUBLIC` pseudo-role table grants. RLS and policies are absent, sequence privileges are zero, schema CREATE is false, and default ACLs create future grant risk for `anon`/`authenticated`.

No REVOKE/GRANT/RLS/migration/backfill write was performed. Editorial security hardening remains blocked until a separate explicit staging security migration approval is given. See [docs/59-gercek-staging-editorial-privilege-analizi.md](./docs/59-gercek-staging-editorial-privilege-analizi.md).

# Real Staging Editorial Backfill Manifest

Faz 7A-1B-4A adds a deterministic, sanitized legacy editorial backfill manifest contract and a guarded real staging read-only analyzer.

- `npm run test:editorial:backfill-manifest`
- `npm run test:staging:editorial:backfill-manifest`

The staging analyzer requires `EDITORIAL_STAGING_BACKFILL_MANIFEST_APPROVED=true`, rejects all write approval flags, uses only read-only staging queries, and writes the ignored local manifest under `var/`.

Real staging result: PostgreSQL `17`, applied migrations `6`, editorial tables `5`, editorial rows `0`, public legacy candidates `68`, safe create candidates `68`, reapproval required `68`, batch count `7`, manifest checksum `15d4c8253dc148172b90af770c9eeb3d853ba665d83c9ea2d43d805490ed0120`, writes `0`. The manifest does not contain raw IDs, titles, slugs, URLs, body text, e-mail addresses or user IDs.

No backfill write, approval, publication, target link, migration, production action, deploy or push was performed. See [docs/62-gercek-staging-editorial-backfill-manifesti.md](./docs/62-gercek-staging-editorial-backfill-manifesti.md).
