# Private Beta Release Gate

Bu belge Faz 6C-2D-1 kapsaminda hazirlanan private beta release gate sozlesmesini tanimlar. Gate hem insan tarafindan okunabilir hem de `lib/config/release-gate.ts` uzerinden makine tarafindan uretilebilir.

## Faz 6C-2A-2B PostgreSQL Guncellemesi

`STAGING_POSTGRES_ACCEPTANCE_PASSED=true` ile Database ve Migrations, `STAGING_POSTGRES_BACKUP_RESTORE_PASSED=true` ile staging Backup/restore satiri `pass` olur. Production database ve production backup/PITR ayri blocked satirlar olarak korunur; staging kaniti production rollout yetkisi vermez.

## Durumlar

| Durum | Anlam |
| --- | --- |
| `pass` | Bu release kapsami icin yeterli |
| `warning` | Calisabilir fakat staging/operasyon dogrulamasi gerekir |
| `blocked` | Production veya private beta oncesi mutlaka cozulecek |
| `deferred` | Bu release kapsami disinda bilincli ertelendi |

## Mevcut Gate

| Alan | Durum | Not |
| --- | --- | --- |
| Database | pass | Supabase staging PostgreSQL 17 kabulu gecti; production DB ayridir |
| Migrations | pass | 4/4 migration, ikinci no-op ve sifir drift dogrulandi |
| Production database | blocked | Production project kimligi, migration onayi ve rollback plani yok |
| Storage | pass | Cloudflare R2 EU staging private bucket ve proxy download/compensation/reconciliation kabulü doğrulandı |
| Production storage | blocked | Production bucket, ayrı credential ve private-access kabulü bekliyor |
| Storage lifecycle/versioning | blocked | Production retention/versioning/lifecycle kararı bekliyor |
| Storage backup/export | blocked | Production object backup/export ve restore provası bekliyor |
| Mail | blocked | SMTP staging allowlist ve domain kayitlari yok |
| Auth | pass/warning | Temel RBAC/cookie mevcut; production secret ayrimi zorunlu |
| Security headers | pass | Merkezi header katmani hazir |
| CSP | warning | Style inline istisnasi teknik borc |
| Robots/indexing | pass | Preview/staging noindex, admin/panel/API noindex |
| Error handling | warning | Guvenli hata sayfalari var; observability bekliyor |
| Logging/redaction | pass | Merkezi redaction helper hazir |
| Health | pass | Liveness/readiness secret sizintisiz |
| Backup/restore | pass | Staging pre/post dump ve PG17 disposable restore gecti |
| Production backup/PITR | blocked | Production retention, encryption, PITR ve restore provasi bekliyor |
| Monitoring | blocked | Provider ve alarm kurulu degil |
| Rate limiting | pass | Gerçek Upstash staging bağlantı, atomicity, TTL, concurrency, auth ve cleanup kabulü geçti |
| Production rate limiting | blocked | Production credential, quota ve remote acceptance bekliyor |
| KVKK | blocked | Hukukcu onayi bekliyor |
| AI | warning | Production provider ve kalite kabul bekliyor |
| Mobile/browser acceptance | warning | Manuel staging matrisi uygulanmadi |
| Domain/DNS | blocked | DNS, www ve redirect karari yok |
| SaaS | deferred | Coklu ofis bu release kapsami disinda |

Local testlerin gecmesi blocked alanlari otomatik pass yapmaz.

## Faz 6C-2D-2 Guncellemesi

Monitoring satiri provider-neutral altyapi tamamlandigi icin `ready_with_configuration` olarak degerlendirilir. External provider ve alert delivery yoksa `pass` sayilmaz. Production database/PITR, storage, mail, KVKK, DNS ve browser/mobile kabul blokajlari devam eder.

## Faz 6C-2D-3 Guncellemesi

Rate limiting satırı gerçek staging kabulü ve `RATE_LIMIT_DISTRIBUTED_ACCEPTANCE_PASSED=true` sonrasında `pass` seviyesindedir. Bu pass yalnız configured distributed provider ve gerçek staging kanıtına bağlıdır; memory/noop/unconfigured veya stale acceptance flag geçmez. Production proxy sözleşmesi, ayrı production credential, quota ve remote acceptance nedeniyle production rate limiting `blocked` kalır.

## Faz 6C-2B-1 Storage Guncellemesi

## Faz 7A-1A Editoryal Gate Notu

Saf editorial publication gate hazırdır fakat mevcut Prisma modellerine migration ile bağlanmamıştır. Domain testlerinin geçmesi production içerik onay merkezini `pass` yapmaz. FK-safe revision/approval/publication migration'ı, legacy backfill, server action entegrasyonu ve avukat UI kabulü tamamlanana kadar birleşik editoryal rollout `ready_with_configuration` seviyesindedir.

Storage satırı disposable MinIO kabulünden sonra `ready_with_configuration`, gerçek Cloudflare R2 EU staging kabulünden sonra `pass` olur. Bu durum production storage satırını açmaz; production bucket, lifecycle/versioning ve backup/export ayrı `blocked` kalır.
## Faz 6C-2C-1 Mail Guncellemesi

Mail satiri disposable Mailpit kabulu gecince `ready_with_configuration` olur. Gercek staging SMTP, allowlist, TLS, SPF/DKIM/DMARC ve delivery/bounce gorunurlugu tamamlanmadan `pass` sayilmaz.

## Faz 7A-1B-1 Editoryal Gate

Editoryal domain contract, Prisma foundation, disposable SQLite/PostgreSQL migration, schema parity, constraint ve dump/restore kabulü `pass` durumundadır. Gerçek staging editoryal migration, legacy backfill/reapproval, persistence service, avukat onay merkezi DB entegrasyonu ve production editoryal migration `blocked` kalır. Bu nedenle yeni editoryal omurga private beta public serving için henüz aktive edilmez; mevcut legacy serving davranışı korunur.

## Faz 7A-1B-2 Editoryal Service Gate

Transaction persistence service, append-only revision, optimistic concurrency, approval persistence, schedule/publish event'leri, publication gate entegrasyonu ve dry-run backfill planner `pass` durumundadir. Gercek staging editoryal migration, gercek staging dry-run backfill, legacy content reapproval, avukat onay merkezi DB entegrasyonu ve production editorial migration `blocked` kalir.

## Faz 7A-1B-3A Editoryal Preflight Gate

Real staging editorial read-only preflight, pre-migration public-schema dump, disposable PostgreSQL 17 restore, restored-copy pending migration compatibility, second deploy no-op, drift zero and read-only backfill planner `pass` durumundadir.

Gercek staging editorial migration, staging editorial tables, staging backfill write, legacy record linking, legacy public reapproval, avukat onay merkezi DB entegrasyonu ve production editorial migration `blocked` kalir. Bu gate migration izni degildir; sonraki faz icin acik migration/backfill onayi ve taze rollback dump gerekir.

## Faz 7A-1B-3C-1 Editoryal Privilege Gate

Real staging editorial privilege analysis `pass` durumundadir ve gercek staging write sayisi `0` olarak dogrulanmistir. Analiz, `PUBLIC` pseudo-role table privilege olmadigini; ancak `anon` ve `authenticated` rollerinin 5 editoryal tabloda read/write table privilege'lara sahip oldugunu, RLS/policy bulunmadigini ve default ACL future risk tasidigini belirledi.

Bu nedenle editorial security hardening, privilege remediation, rollout completion, second no-op acceptance, full regression acceptance, backfill, legacy reapproval ve production editorial migration `blocked` kalir. Hardening icin ayri acik staging security migration onayi gerekir.

## Faz 7A-1B-3C-2A Offline Editorial Hardening Gate

Editorial security hardening migration design and disposable PostgreSQL 17 acceptance `pass` durumundadir. Migration mevcut 5 editorial tablodan `PUBLIC`, `anon` ve `authenticated` privilege'larini kaldirir, RLS'i deny-by-default acik hale getirir ve future default ACL riskini kapatir. Runtime owner smoke, second deploy no-op, drift zero ve post-hardening dump/restore gecti.

Bu gate gercek staging remediation'i acmaz. Real staging hardening deploy, post-migration privilege analysis, full regression acceptance, backfill, legacy reapproval ve production editorial migration `blocked` kalir.

## Faz 7A-1B-3C-2B Real Staging Editorial Hardening Gate

Real staging editorial hardening deploy, post-migration privilege analysis, second deploy no-op, drift zero and full regression acceptance `pass` durumundadir. Editorial persistence tablolarinda public API rol privilege'lari sifirlandi ve RLS deny-by-default acildi.

Backfill, legacy reapproval, avukat onay merkezi DB entegrasyonu, production editorial migration ve daha genis server-only ACL standardizasyonu `blocked` kalir. Out-of-scope Supabase/platform default ACL grant'leri `warning` olarak izlenmelidir.

## Faz 7A-1B-4A Real Staging Backfill Manifest Gate

Real staging salt-okunur legacy backfill manifest analizi `pass` durumundadir. `68` public legacy aday deterministic ve sanitized manifest ile `IN_REVIEW` + `LEGACY_PUBLIC_REAPPROVAL_REQUIRED` olarak planlandi; safe create `68`, blocker `0`, batch count `7`, approval/publication proposal `0`.

Bu gate backfill write izni vermez. EditorialItem, revision, target link, approval, publication ve legacy status/index degisikligi `blocked` kalir. Gelecek write fazi icin ayri acik onay, taze rollback dump ve avukat reapproval merkezi gerekir.

## Faz 7A-1B-4B-1 Disposable Backfill Executor Gate

Deterministic backfill executor offline/disposable PostgreSQL 17 ortaminda `pass` durumundadir. Kabul; source snapshot validation, 7 batch transaction, rollback, full replay no-op, partial resume, concurrency duplicate engeli ve post-backfill dump/restore sonucunu kapsar.

Bu gate yalniz executor kodunun hazir oldugunu gosterir. Gercek staging backfill write, real staging EditorialItem/revision/target/audit creation, legacy reapproval, approval/publication creation, dual-read bridge, public serving switch ve production editorial migration `blocked` kalir.

## Faz 7A-1B-4B-2 Real Staging Backfill Gate

Real staging legacy editorial backfill `pass` durumundadir. `68` legacy public kayit canonical editorial item/revision/target link yapisina `IN_REVIEW` + `IMPORT` olarak tasindi ve guvenli audit event'leri olustu.

Legacy content, score, sitemap/index ve public serving degismedi; security baseline korundu; full replay no-op ve post-backfill dump/restore gecti. Avukat review UI, approval creation, publication creation, AI revision generation, public serving switch ve production editorial rollout `blocked` kalir.

## Faz 7A-1C-1 Avukat Icerik Onay Merkezi Gate

Avukat Icerik Onay Merkezi read-only foundation `pass` durumundadir. Admin queue ve detay gorunumu canonical editorial item/revision/target kayitlarini okur; gercek staging kabulunde `68` item salt okunur goruldu, publication-ready `0`, legal reapproval required `68` ve writes `0` dogrulandi.

Approval creation, rejection/request changes, publication creation, canonical public serving switch, AI revision generation ve production editorial rollout `blocked` kalir.

## Faz 7A-1C-2A Revision Workflow Gate

Insan revision ve duzeltme talebi foundation'i disposable PostgreSQL 17 kabulunde `pass` durumundadir. Append-only HUMAN revision, `IN_REVIEW -> CHANGES_REQUESTED -> IN_REVIEW`, optimistic concurrency, idempotency, CSRF/origin, server-side authorization, score pending davranisi, concurrency ve dump/restore dogrulandi.

Gercek staging revision/changes-request mutation, lawyer approval, publication, AI revision generation, quality evaluator ve canonical public serving switch halen `blocked` kalir. Bu gate real staging write izni vermez.

## Faz 7A-1C-2B-1 Pilot Revision Analysis Gate

Gercek staging salt-okunur pilot revision analysis `pass` durumundadir. `68` IN_REVIEW item repeatable-read snapshot icinde analiz edildi; `5` family'den `5` aday, source-sufficient medium-risk primary ve exact offline Revision `2` / `HUMAN` / `IN_REVIEW` payload'i deterministik olarak hazirlandi. Primary provisional quality `93`, uniqueness risk `LOW`, manifest checksum `ee78931a2eede13b1d328c75494a278031a84de0334a44359c222ef135de37b3` ve real staging write `0` olarak dogrulandi.

Bu gate `CHANGES_REQUESTED`, HUMAN revision, AuditLog, approval veya publication write izni vermez. Primary pilot mutation icin ayrica acik kullanici onayi, exact checksum/current-state tripwire ve islemden hemen once taze rollback dump gerekir. AI generation, toplu revision, canonical public serving switch ve production rollout blocked kalir.

## Faz 7A-1C-2B-2 Pilot HUMAN Revision Rollout Gate

Exact primary pilot rollout `pass` durumundadir. Taze rollback dump, disposable PostgreSQL 17 atomicity/failure/concurrency/replay kabulunden sonra gercek staging'de tek HUMAN Revision 2 olusturuldu. Final `68/69/68/0/0`, IN_REVIEW `68`, CHANGES_REQUESTED `0`, AuditLog `75`, score `null/null` ve `PENDING_REMEASUREMENT` olarak dogrulandi.

Approval/publication `0`, revision 1 ve diger 67 item immutable, legacy/public serving ve security baseline degismezdir. Bu gate yeni revision, quality score write, approval, publication, AI generation veya production rollout izni vermez. Siradaki gate deterministic kalite/ozgunluk measurement foundation'idir.
