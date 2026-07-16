# Staging ve Production Readiness

## Kapsam

Bu belge Faz 6C-1 icin production veya staging sistemlerine baglanmadan hazirlanan envanter ve rollout planidir. Production DB, Supabase, S3/R2, SMTP, OpenAI, Vercel, DNS, deploy veya push islemi yapilmadi.

## Ortam Topolojisi

| Ortam | Database | Storage | Mail | AI | Amac |
| --- | --- | --- | --- | --- | --- |
| Local presentation | SQLite | Local | Mock/no-send | Mock/no-call | iPhone ve panel sunumu |
| Local development | SQLite | Local | Mock veya lokal test | Opsiyonel/mock | Gelistirme |
| Staging | PostgreSQL | Private test bucket | Test SMTP + allowlist | Kontrollu | Kabul testi |
| Production | PostgreSQL | Private production bucket | Production SMTP | Kontrollu | Canli kullanim |

Production ayarlari local presentation'a sizmamalidir. `PRESENTATION_MODE=true` yalniz local ve yonetilmeyen runtime icin gecerlidir.

## Readiness Siniflandirmasi

| Alan | Durum | Not |
| --- | --- | --- |
| PostgreSQL | pass_staging | Supabase staging PostgreSQL 17 migration, seed ve workflow kabulu gecti; production DB ayridir. |
| Migrations | pass_staging | 4 PostgreSQL migration uygulandi, ikinci deploy no-op ve drift sifir dogrulandi. |
| Storage | pass (staging) | Cloudflare R2 EU private staging bucket, proxy download, compensation, reconciliation ve least privilege doğrulandı; production storage ayrı blocked. |
| Mail | ready_with_configuration | MOCK ve SMTP provider katmani var; test SMTP allowlist ve domain kayitlari bekler. |
| Auth | ready_with_configuration | Cookie/JWT/RBAC mevcut; production secret, HTTPS cookie ve MFA/revocation kararlari bekler. |
| Rate limiting | pass_staging | Gerçek Upstash staging REST/TLS, atomik sayaç/TTL, concurrency, auth ve cleanup kabulü geçti; production ayrı kapıdır. |
| Monitoring | blocked | Harici alarm/uptime/error tracking provider karari ve kurulum yok. |
| Backup/restore | pass_staging | Pre/post staging dump, checksum ve PG17 disposable restore gecti; production PITR ayridir. |
| Domain/DNS | needs_staging_validation | Hedef domain `rasitsengun.av.tr`; DNS degisikligi bu fazda yapilmadi. |
| Vercel | needs_staging_validation | Build stratejisi var; staging env ayrimi ve function limitleri dogrulanmali. |
| KVKK | blocked | Aydinlatma, acik riza, saklama/imha ve alt isleyen onaylari hukukcu karari bekler. |
| AI | ready_with_configuration | Provider-backed grounded generation var; production provider dogrulamasi ve kalite kabul bekler. |
| OCR | deferred | Bu fazda yok. |
| SaaS | deferred | Coklu ofis/multi-tenant bu asamada ertelendi. |

Embedding ve `hybrid_active` rollout opsiyonel/deferred kabul edilir. Default production davranisi lexical retrieval olarak kalmalidir.

## PostgreSQL Readiness

- PostgreSQL migration zinciri: `20260621100000_init`, `20260713010000_legal_knowledge_center`, `20260713020000_knowledge_document_chunking`, `20260714010000_pgvector_semantic_shadow_storage`.
- Toplam migration sayisi: 4.
- Faz 6C-2A-1A disposable kabulunde 4 migration temiz PostgreSQL 16 + pgvector ortamina uygulandi, ikinci deploy no-op oldu ve drift sifirlandi.
- `DIRECT_URL` migration icin zorunludur; pooler URL ile migration yapilmamalidir.
- SQLite migration gecmisi production'a uygulanmaz.
- Demo veriler production'a tasinmaz.
- Seed yaklasimi: yalniz gercek admin/site ayarlari ve avukat onayli icerikler; demo/presentation seed kesinlikle haric.
- Rollback: deploy oncesi DB backup/PITR noktasi, migration logu, gerekirse uygulama rollback; vector extension kor kullanilarak drop edilmez.
- pgvector migration Supabase staging'de uygulanmistir; production migration ve gercek embedding backfill yapilmamistir.

Disposable kabul detayi: `docs/32-postgresql-migration-kabul-provasi.md`. Gercek staging sonucu: `docs/47-gercek-staging-postgresql-kabulu.md`.

## Faz 6C-2A-2B Staging Kabul Sonucu

Supabase staging project-ref fingerprint'i redakte edilerek kaydedildi. PostgreSQL 17, `vector 0.8.2`, `44` public tablo, `14` enum ve `55` foreign key dogrulandi. Seed `52/81`, workflow/concurrency/pgvector smoke ve sentetik cleanup gecti. Pre/post dump'lar Git disinda korundu; post dump PG17 disposable hedefe restore edilip Prisma read yapildi.

Release gate'te `Database`, `Migrations` ve staging `Backup/restore` kanita dayali `pass` olabilir. `Production database` ve `Production backup/PITR` satirlari blocked kalir.

## Storage Readiness

- Production bucket private olmali, public object URL ana download modeli olmamalidir.
- Tercih: uygulama proxy download veya kisitli sureli signed URL.
- Upload limitleri, MIME allowlist, file-signature kontrolu, UUID storage key ve path traversal guard korunur.
- Kararlar: R2/AWS/MinIO secimi, prefix, lifecycle, retention, encryption, versioning, delete policy, orphan cleanup ve backup/export.
- Staging testleri: upload, download, yetkisiz erisim, delete compensation, MIME/signature, orphan reconciliation, private ACL, signed/proxy download.

## Mail Readiness

- Staging'de gercek musteriye mail gitmemelidir.
- Test recipient allowlist zorunlu olmalidir.
- From domain icin SPF, DKIM, DMARC ve TLS dogrulanmalidir.
- Retry ve duplicate korumasi IntegrationEvent uzerinden izlenmelidir.
- Log ve audit kayitlari hassas mail icerigi saklamamalidir.

## Auth, Cookie ve Rate Limit

- Production `AUTH_SECRET` uzun, rastgele ve staging'den farkli olmalidir.
- Cookie `HttpOnly`, `SameSite=Lax`, HTTPS altinda `Secure` olmalidir.
- Trusted origin ve canonical URL HTTPS olmali, open redirect guard korunmalidir.
- Eksikler: merkezi session revocation, MFA, dagitik rate limiting, proxy IP guveni.
- Endpoint siniflari: login fail-closed ve daha siki; public formlar/IP+email; upload user+IP; AI user/IP; admin mutation user/role; mail test SUPER_ADMIN+rate limit.

## Faz 6C-2D-3 Rate Limit Readiness

Readiness özetinde provider, distributed, dry-run, timeout ve `rateLimitDistributedAcceptance` sinyalleri bulunur. Gerçek staging kabulü sonrası Git-ignore edilen env'de `RATE_LIMIT_DISTRIBUTED_ACCEPTANCE_PASSED=true` durumundadır ve staging rate-limit gate `pass` verir. `RATE_LIMIT_TRUST_PROXY=false` staging provider kabulünü bozmaz ancak production proxy sözleşmesi, production credential ve production remote acceptance ayrı `blocked` kalır.

## Faz 6C-2B-1 Storage Readiness

Readiness özetinde storage provider, private access beklentisi, delete capability, reconciliation capability, disposable acceptance ve gerçek staging acceptance alanları yer alır. `STAGING_STORAGE_ACCEPTANCE_PASSED=true` yalnız staging storage satırını `pass` yapar; production storage, lifecycle/versioning ve backup/export blokajlarını kaldırmaz.

## Monitoring ve Backup

- Izlenecekler: uptime, unhandled error, API error rate, login failure, storage/mail failure, backup failure, reconciliation issue, audit anomaly, DB health, slow request, quota, migration state, commit/version.
- Local backup sistemi production backup degildir.
- Production icin PostgreSQL otomatik backup, PITR, restore rehearsal, retention, storage versioning, encryption, yetkili erisim ve RPO/RTO hedefleri gerekir.

## Domain ve Vercel

- Preview: `https://rasitsengun.vercel.app/`.
- Production hedef: `https://rasitsengun.av.tr`.
- Kararlar: staging URL, `www` tercihi, redirect politikalari, preview secret siniri, branch/deploy politikasi, rollback deployment, Vercel function/upload/long-running task limitleri.

## Kullanici Kararlari

- Production PostgreSQL saglayicisi, ayrik project kimligi ve production `DIRECT_URL` karari.
- Storage saglayicisi ve private bucket politikasi.
- SMTP saglayicisi, allowlist ve From domain DNS kayitlari.
- Monitoring/alerting saglayicisi.
- KVKK, cookie, saklama/imha ve alt isleyen onaylari.
- Production icerik ve RAG kalite kabul sahibi.
- `hybrid_active` rollout ertelenecek mi, yoksa staging shadow sonrasi mi degerlendirilecek?

## Sonraki Alt Fazlar

| Faz | Amac | On kosul | Risk | Durdurma kosulu | Basari kriteri | Rollback |
| --- | --- | --- | --- | --- | --- | --- |
| 6C-2A | Staging PostgreSQL migration smoke | Tamamlandi | Production rollout ile karistirma | Kimlik/backup kaniti kaybolursa | 4/4 + no-op + drift sifir | Pre-migration staging dump |
| 6C-2B | Private storage dogrulama | Test bucket | ACL/signed URL hatasi | Public bucket zorunlulugu | Yetkili download, yetkisiz 403 | Provider env LOCAL'e doner |
| 6C-2C | SMTP/mail dogrulama | Test SMTP allowlist | Gercek kisiye mail | Allowlist yok | Test mail, retry, duplicate kontrol | MAIL_PROVIDER=MOCK |
| 6C-2D | Vercel staging kabul | Ayrik staging env | Secret/canonical karisikligi | Production secret kullanimi | Staging URL smoke | Onceki deploy rollback |
| 6C-3 | Private beta operasyon kabul | 6C-2 tamam | KVKK/monitoring eksigi | Hukukcu onayi yok | Sinirli kullanici kabul | Beta kapatma/env rollback |
# Faz 6C-2D-1 Internet Exposure Readiness

Remote credential olmadan tamamlanan yeni katman: merkezi security headers, CSP, preview/staging noindex, private route no-store, production-only HSTS, request ID, redaction helper, liveness/readiness endpointleri ve `npm run test:release-readiness` statik preflight.

Release gate mevcut durumda private beta için `blocked` kalır. Staging PostgreSQL ve staging storage satırları pass olsa da production database/PITR, production storage, SMTP staging allowlist, monitoring provider, KVKK hukukçu onayı ve DNS/domain kabulü blokajdır.

# Faz 6C-2D-2 Monitoring Readiness

Monitoring alani provider-neutral event/reporting/alert-rule temeli nedeniyle `ready_with_configuration` seviyesine tasindi. Bu `pass` degildir; production icin external provider, alert delivery, retention, KVKK alt isleyen ve incident escalation kararlari gerekir.
# Faz 6C-2C-1 Mail Readiness

Staging SMTP acilmadan once `MAIL_RECIPIENT_ALLOWLIST`, TLS/STARTTLS, verified From domain ve bounce/delivery gorunurlugu dogrulanmalidir. Disposable Mailpit kabulu production pass degildir; yalniz altyapinin gercek provider'a baglanmaya hazir oldugunu gosterir.
