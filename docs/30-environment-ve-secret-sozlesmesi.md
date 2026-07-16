# Environment ve Secret Sozlesmesi

Bu sozlesme `.env.example` ve `lib/config/production-readiness.ts` ile uyumlu staging/production env sinirlarini tanimlar. Gercek secret degeri bu belgede tutulmaz.

## Kategoriler

| Kategori | Degiskenler | Zorunluluk | Secret | Client'a cikar mi | Eksikse davranis | Restart |
| --- | --- | --- | --- | --- | --- | --- |
| Uygulama | `APP_ENV`, `NODE_ENV`, `NEXT_PUBLIC_SITE_URL`, `PRESENTATION_MODE`, `LOG_LEVEL` | Production/staging icin zorunlu | Hayir | Yalniz `NEXT_PUBLIC_SITE_URL` | Production'da fail-closed | Evet |
| Database | `DATABASE_URL`, `DIRECT_URL` | Production/staging PostgreSQL icin zorunlu | Evet | Hayir | Migration/runtime fail-closed | Evet |
| Staging DB kabul | `STAGING_EXPECTED_PROVIDER`, `STAGING_EXPECTED_HOST`, `STAGING_EXPECTED_DATABASE`, `STAGING_EXPECTED_PROJECT_REF`, `STAGING_DATABASE_DISPOSABLE_CONFIRMED`, `STAGING_BACKUP_OR_PITR_CONFIRMED`, `STAGING_REMOTE_MIGRATION_APPROVED`, `STAGING_POSTGRES_ACCEPTANCE_PASSED`, `STAGING_POSTGRES_BACKUP_RESTORE_PASSED` | Yalniz staging operasyonu icin | Project ref/host loglanmaz | Hayir | Kimlik veya onay eksikse fail-closed | Operasyon oncesi |
| Auth | `AUTH_SECRET` | Production/staging zorunlu | Evet | Hayir | Production'da fail-closed | Evet, session etkiler |
| Storage | `STORAGE_PROVIDER`, `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_BUCKET_PUBLIC`, `S3_SIGNED_URL_TTL_SECONDS`, `S3_KEY_PREFIX`, `STAGING_STORAGE_ACCEPTANCE_PASSED` | Production upload icin zorunlu | Access/secret evet | Hayir | Production LOCAL reddedilir | Evet |
| Mail | `MAIL_PROVIDER`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_REQUIRE_TLS`, `SMTP_TIMEOUT_MS`, `SMTP_USER`, `SMTP_PASSWORD`, `MAIL_FROM_NAME`, `MAIL_FROM_ADDRESS`, `MAIL_REPLY_TO`, `MAIL_RECIPIENT_ALLOWLIST`, `MAIL_DISPOSABLE_ACCEPTANCE_PASSED` | Production mail icin zorunlu | SMTP user/password evet | Hayir | SMTP eksikse mock'a duser; production readiness TLS/auth/from eksigini reddeder | Evet |
| OpenAI/RAG | `AI_PROVIDER`, `AI_CREDENTIALS_ENCRYPTION_KEY`, `SEMANTIC_RETRIEVAL_ENABLED`, `RETRIEVAL_MODE`, `HYBRID_ACTIVE_READINESS_CONFIRMED`, `EMBEDDING_PROVIDER`, `EMBEDDING_MODEL`, `EMBEDDING_DIMENSION`, `EMBEDDING_TIMEOUT_MS`, `EMBEDDING_BATCH_SIZE` | AI/semantic rollout icin kosullu | Key/encryption evet | Hayir | Default mock/lexical fail-safe | Evet |
| Seed | `SEED_PROFILE`, `SEED_DEMO_DATA`, `ADMIN_EMAIL`, `ADMIN_PASSWORD` | Staging seed icin kosullu | Password evet | Hayir | Staging profili demo verisini kapatir | Evet |
| Operasyon | backup root, monitoring provider envleri, rate limit provider envleri | Provider secimine bagli | Kosullu | Hayir | Provider yoksa local/manuel gorunurluk | Evet |

## Rate Limit Env Alanları

`RATE_LIMIT_PROVIDER`, `RATE_LIMIT_PREFIX`, `RATE_LIMIT_HASH_SECRET`, `RATE_LIMIT_TRUST_PROXY`, `RATE_LIMIT_DRY_RUN`, `RATE_LIMIT_PROVIDER_TIMEOUT_MS`, `RATE_LIMIT_DISTRIBUTED_ACCEPTANCE_PASSED`, `UPSTASH_REDIS_REST_URL` ve `UPSTASH_REDIS_REST_TOKEN` server-side alanlardır. `RATE_LIMIT_HASH_SECRET` ve Upstash token production'da boş bırakılamaz veya public env olarak tanımlanamaz. Upstash URL yalnız HTTPS ve `*.upstash.io` host sözleşmesini kabul eder; username/password/query credential reddedilir. `RATE_LIMIT_TRUST_PROXY` yalnız doğrulanmış reverse proxy/serverless sözleşmesiyle açılmalıdır.

Gerçek staging kabulü tamamlandıktan sonra yalnız Git-ignore edilen `.env.staging.local` içinde `RATE_LIMIT_DISTRIBUTED_ACCEPTANCE_PASSED=true` yapıldı. Upstash URL, token ve HMAC secret source, dokümantasyon, log veya Git diff içine alınmaz. Bu flag yalnız onaylı staging kaynağına aittir; production acceptance anlamına gelmez.

## Storage Env Alanları

`S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_REQUEST_TIMEOUT_MS`, `STORAGE_DISPOSABLE_ACCEPTANCE_PASSED` ve `STAGING_STORAGE_ACCEPTANCE_PASSED` server-side alanlardır. Endpoint, bucket ve credential admin UI, public HTML, readiness veya ops output içinde gösterilmez. `S3_BUCKET_PUBLIC=true` production'da blocked kabul edilir. Staging acceptance bayrağı production bucket onayı yerine geçmez.

Cloudflare R2 staging sözleşmesi `S3_REGION=auto`, EU jurisdiction endpoint, private bucket, boş `S3_PUBLIC_BASE_URL` ve `S3_KEY_PREFIX=rasit-sengun/staging` kullanır. Acceptance object'leri yalnız bu prefix altındaki run-scoped `acceptance/<run-id>/` alanında oluşturulur ve sonunda sıfırlanır.

## Fail-Closed Kurallari

`npm run test:production-readiness` asagidaki durumlari reddeder:

- Production'da `PRESENTATION_MODE=true`.
- Production'da SQLite `DATABASE_URL`.
- Production'da `STORAGE_PROVIDER=LOCAL`.
- Production'da default veya bos `AUTH_SECRET`.
- Production canonical URL'nin HTTPS olmamasi.
- `NEXT_PUBLIC_*` icinde secret/pasword/token/key benzeri alan.
- Production'da `MAIL_PROVIDER=MOCK`.
- Production bucket public olarak isaretlenmesi.
- Production'da `LOG_LEVEL=debug|trace`.
- `hybrid_active` icin yazili readiness onayi olmamasi.

## Ortam Ayrimi

| Ortam | `APP_ENV` | `NODE_ENV` | DB | Storage | Mail | Presentation |
| --- | --- | --- | --- | --- | --- | --- |
| Local presentation | `local` | `development` | SQLite | LOCAL | MOCK | Acik olabilir |
| Local development | `local` | `development` | SQLite | LOCAL | MOCK/SMTP test | Kapali |
| Staging | `staging` | `production` veya platform default | PostgreSQL | S3 private test | SMTP allowlist | Kapali |
| Production | `production` | `production` | PostgreSQL | S3 private production | SMTP production | Kapali |

Staging ve production secret setleri farkli olmalidir. Staging production bucket, SMTP mailbox veya production OpenAI credential kullanmamalidir.

## Public Env Yasagi

`NEXT_PUBLIC_` prefix'i client bundle'a cikar. Bu prefix altinda asla password, token, secret, private key, access key, API key, database URL veya SMTP bilgisi tutulmaz. Canonical URL gibi public bilgiler disinda yeni `NEXT_PUBLIC_*` degeri eklenirse code review'da ayrica onaylanir.

## PostgreSQL Migration Preflight

`inspectPostgresMigrationPreflight` yalniz URL semasini ve local migration zincirini inceler. Remote DB baglantisi kurmaz, migration uygulamaz, Supabase/Vercel credential istemez. Gercek migration deploy yalniz staging fazinda, backup ve rollback hazirken calistirilir.

`STAGING_POSTGRES_ACCEPTANCE_PASSED=true` yalniz redakte kimlik kilidi, 4/4 migration, ikinci no-op, sifir drift, staging seed ve sentetik cleanup gectikten sonra ayarlanir. `STAGING_POSTGRES_BACKUP_RESTORE_PASSED=true` ayrica pre/post dump checksum ve disposable restore + Prisma read kaniti ister. Bu iki alan production DB veya production PITR onayi degildir.

## Secret Rotasyonu

- `AUTH_SECRET` rotasyonu mevcut JWT session'lari etkiler; planli logout veya gecis penceresi gerekir.
- SMTP/S3/OpenAI secret rotasyonunda eski credential iptal edilmeden once staging smoke gecmelidir.
- `AI_CREDENTIALS_ENCRYPTION_KEY` degisimi panelde saklanan provider credential'larini etkileyebilir; migration/reencrypt runbook olmadan degistirilmemelidir.

## Raporlama

Environment raporlari secret degerlerini `[REDACTED]` olarak gosterir. Log, AuditLog, health check, test ciktilari veya dokumanlarda gercek credential bulunmamalidir.

## Staging Seed Profili

`SEED_PROFILE=staging` yalniz staging/disposable kabul icindir. Demo/presentation kayitlarini olusturmaz, reserved `.test` e-posta domaini kullanir ve admin sifresini terminale yazmaz. Production seed icin ayrica gercek guclu `ADMIN_EMAIL` ve `ADMIN_PASSWORD` gerekir.
# Faz 6C-2D-1 Ortam Siniflandirmasi

Ortam siniflari: `local_presentation`, `local_development`, `preview`, `staging`, `production`, `test`. Siniflandirma yalniz server-side `NODE_ENV`, `APP_ENV`, `VERCEL_ENV`, `PRESENTATION_MODE` ve managed runtime sinyallerinden uretilir; kullanici header, query veya cookie degeri ortam belirleyemez.

Preview/staging/test/local presentation noindex kabul edilir. Production HTTPS canonical ve presentation mode kapali olmalidir. Secret degerler health/readiness, release gate veya dokumanlara yazilmaz; `.env.staging.local` ve benzeri local secret dosyalari Git'e alinmaz.
# Faz 6C-2C-1 Mail Env Alanlari

`MAIL_RECIPIENT_ALLOWLIST` staging/test/local SMTP gonderiminde fail-closed recipient guard olarak kullanilir. Tam adres veya domain girdisi desteklenir; `*` staging/production icin kabul edilmez. `SMTP_REQUIRE_TLS=true` veya `SMTP_SECURE=true` production SMTP icin zorunludur. `MAIL_DISPOSABLE_ACCEPTANCE_PASSED` yalniz disposable Mailpit kabul sonucunu isaretler, gercek staging SMTP pass anlami tasimaz.
