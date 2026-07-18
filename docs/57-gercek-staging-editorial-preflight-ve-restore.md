# Gercek Staging Editorial Preflight ve Restore

## Kapsam

Faz 7A-1B-3A yalniz `rasit-sengun-staging` Supabase PostgreSQL hedefinde salt-okunur editorial preflight, pre-migration dump ve disposable PostgreSQL 17 restore kabuludur.

Kullanici onayi yalniz su islemleri kapsadi:

- Gercek staging metadata, migration history, sayim ve fingerprint sorgulari.
- `pg_dump --format=custom --no-owner --no-acl` ile public uygulama semasi dump'i.
- Dump'in disposable PostgreSQL 17 ortaminda restore edilmesi.
- Pending editorial migration'in yalniz disposable restore kopyasina uygulanmasi.
- Restore kopyasinda salt-okunur backfill planner calistirilmasi.

Bu faz gercek staging migration, staging backfill write, production DB, Vercel deploy, push veya public icerik degisikligi yapmaz.

## Guvenlik Kapilari

- Branch: `staging`
- Baslangic HEAD: `ebe9d64`
- `.env.staging.local`: Git-ignore kapsaminda.
- Runtime approval: `EDITORIAL_STAGING_PREFLIGHT_APPROVED=true`
- Migration write approval: absent.
- Project fingerprint: `d895b635c25f`
- PostgreSQL major: `17`
- Production sinyali: yok.

Gercek staging runner fail-closed calisir. Migration write approval true ise baglanti kurmadan durur. Source veya dokumana database URL, host, kullanici, parola, tam project-ref, query parametreleri, email, icerik govdesi veya dump path yazilmaz.

## Gercek Staging Salt-Okunur Sonuc

| Kontrol | Sonuc |
| --- | --- |
| Applied migration count | `4` |
| Failed migration count | `0` |
| Pending editorial migration | `20260717010000_add_editorial_workflow_persistence_foundation` |
| Editorial tables on staging | `0` |
| Table count | `44` |
| Enum count | `14` |
| Foreign key count | `55` |
| Index count | `99` |
| User count | `3` |
| SUPER_ADMIN count | `3` |
| AuditLog count | `4` |
| Sitemap candidates | `64` |
| Pre/post metadata immutability | pass |

Legacy aggregate counts:

| Model | Total | Published-like | Duplicate candidates | Orphan candidates |
| --- | ---: | ---: | ---: | ---: |
| CityServiceLanding | 3 | 3 | 0 | 0 |
| ServiceArea | 52 | 52 | 0 | 0 |
| Article | 3 | 3 | 0 | 0 |
| FAQ | 4 | 4 | 0 | 0 |
| GlossaryTerm | 6 | 6 | 0 | 0 |
| KnowledgeDocument | 0 | 0 | 0 | 0 |
| ContentDraft | 0 | 0 | 0 | 0 |

## Dump

Pre-migration dump public uygulama semasiyla sinirlandirildi. Supabase managed sistem semalari ve `supabase_vault` extension restore kapsamina alinmadi.

- Format: custom
- Owner/ACL: excluded
- SHA-256: `248e361ad66ceb4c6937787b88bcaa9ecbeb696f75867d2a15ab8c0acfd3cd3f`
- Byte size: `137362`
- Dump content: loglanmadi.
- Dump/temp state: kabul sonunda silindi.

Bu dump bu fazin restore kanitidir. Gercek staging migration icin ileride ayrica migration'dan hemen once taze rollback dump'i alinmalidir; bu preflight dump'i tek basina guncel rollback noktasi sayilmaz.

## Disposable PostgreSQL 17 Restore

Dump yalniz benzersiz isimli disposable PostgreSQL 17 container'a restore edildi. Gercek staging URL'si migration komutlarina verilmedi.

Restore sonucu:

- Legacy counts/fingerprint: matched.
- SUPER_ADMIN count: `3`
- Editorial tables before migration: `0`
- Owner/ACL kaynakli restore blokaji yok.
- Prisma read: pass.

Restore oncesi disposable hedefte yalniz gerekli `vector` extension hazirlandi. Bu islem gercek staging'e dokunmaz.

## Pending Editorial Migration

Pending editorial migration yalniz disposable restore kopyasina uygulandi.

| Kontrol | Sonuc |
| --- | --- |
| Migration rows before | `4` |
| Migration rows after | `5` |
| Editorial tables after migration | `5` |
| New editorial rows after migration | `0` |
| Second deploy | no-op |
| Prisma drift | zero |
| Legacy fingerprint | unchanged |
| Audit count | unchanged |
| Sitemap candidates | unchanged |
| Composite FK/CHECK constraints | pass |
| Persistence smoke | pass, synthetic rows cleaned |

Gercek staging uzerinde editorial migration uygulanmadi.

## Read-Only Backfill Planner

Planner yalniz migration uygulanmis disposable restore kopyasinda calistirildi. Disposable DB'de `editorial_planner_ro` salt-okunur rol olusturuldu; planner bu rolle calisti ve sonrasinda rol drop edildi.

Write-denial sonucu:

| Deneme | Sonuc |
| --- | --- |
| INSERT | denied |
| UPDATE | denied |
| DELETE | denied |
| DDL | denied |

Planner karar sayilari:

| Karar | Sayi |
| --- | ---: |
| CREATE_ITEM_AND_REVISION | 0 |
| SKIP_ALREADY_LINKED | 0 |
| BLOCK_DUPLICATE_TARGET | 0 |
| BLOCK_ORPHAN | 0 |
| BLOCK_FAMILY_MISMATCH | 0 |
| BLOCK_MISSING_REQUIRED_SOURCE | 0 |
| LEGACY_PUBLIC_REAPPROVAL_REQUIRED | 68 |
| PRIVATE_INTERNAL_NOTE | 0 |
| ARCHIVED_NO_PUBLICATION | 0 |
| MANUAL_REVIEW_REQUIRED | 0 |

Planner hicbir `EditorialItem`, revision, approval, publication veya legacy status/index/sitemap degisikligi yapmadi. Legacy public kayitlar otomatik approved sayilmadi; `68` kayit avukat reapproval gerektirir.

## Release Gate

PASS:

- Real staging editorial read-only preflight
- Staging identity guard
- Pre-migration dump creation
- Disposable PostgreSQL 17 restore
- Restored snapshot migration compatibility
- Restored snapshot drift zero
- Read-only backfill plan
- Legacy data immutability proof

BLOCKED:

- Real staging editorial migration
- Real staging editorial tables
- Real staging backfill write
- Legacy record linking
- Legacy public reapproval
- Avukat onay merkezi DB entegrasyonu
- AI batch generation
- Production editorial migration

## Test Sonuclari

Gecen komutlar:

- `npm run test:staging:editorial:preflight`
- `npm run test:staging:editorial:restore`
- `npm run test:editorial-workflow`
- `npm run test:editorial:schema-parity`
- `npm run test:editorial:migration:postgres`
- `npm run test:editorial:migration:sqlite`
- `npm run test:editorial:persistence`
- `npm run test:editorial:persistence:postgres`
- `npm run test:editorial:persistence:sqlite`
- `npm run test:editorial:backfill-planner`
- `npm run test:security-authorization`
- `npm run test:critical-workflows`
- `npm run test:release-readiness`
- `npm run test:production-readiness`
- `npm run test:postgres:acceptance`
- `npm run test:presentation-mode`
- `npm run test:routes:presentation`
- `npm run test:ai-rag`
- `npm run test:rag-quality`
- `npm run lint`
- `npm run typecheck`
- `npm run build`

`test:routes:presentation` kendi gecici `127.0.0.1:3011` sunucusunu kullandi ve kapatti. `3010` portuna dokunulmadi.

## Sonraki Acik Onay

Gercek staging editorial migration icin ayri ve acik onay gerekir. O onaydan hemen once taze dump alinmali, rollback sorumlusu ve bakim penceresi belirlenmeli, sonrasinda sadece onaylanan migration/backfill kapsami uygulanmalidir.

## Faz 7A-1B-3C-1 Notu

Sonraki gercek staging migration denemesinde additive editorial migration uygulandi ve staging applied migration sayisi `5` oldu. Post-migration privilege kapisi, editoryal tablolar icin public API rolleri uzerindeki table privilege'lar nedeniyle bloklandi. Ayrica salt-okunur analiz `PUBLIC` pseudo-role table privilege olmadigini, asil riskin `anon` ve `authenticated` rollerinde oldugunu dogruladi.

Bu belge Faz 7A-1B-3A'nin pre-migration kanitini korur. Guncel privilege analizi icin [docs/59-gercek-staging-editorial-privilege-analizi.md](./59-gercek-staging-editorial-privilege-analizi.md) kullanilmalidir.
