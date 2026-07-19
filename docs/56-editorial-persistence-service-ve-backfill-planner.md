# Editoryal Persistence Service ve Backfill Planner

## Kapsam

Faz 7A-1B-2, Faz 7A-1B-1'de eklenen `EditorialItem`, `EditorialRevision`, `EditorialApproval`, `EditorialPublication` ve `EditorialTargetLink` tablolarını transaction tabanlı servislerle kullanılabilir hale getirir. Bu faz schema veya migration değiştirmez, gerçek staging PostgreSQL'e bağlanmaz, gerçek içerik backfill etmez ve public route, sitemap ya da index davranışını değiştirmez.

## Servis Mimarisi

Yeni servisler `lib/editorial/persistence-service.ts` altında toplanır. Servis yüzeyi yalnız transaction içinde item oluşturma, revision append, review, değişiklik talebi, hukuki onay, reddetme, arşivleme, schedule, publish ve due schedule read query işlemlerini sunar. Revision için `updateRevision`, `deleteRevision` veya `replaceRevision` metodu yoktur.

Typed input/result sözleşmeleri `lib/editorial/persistence-types.ts`, typed hata sözleşmesi `lib/editorial/persistence-errors.ts` içindedir. Servisler Prisma client'ı dışarıdan alabilir; varsayılan kullanımda mevcut `db` client ile çalışır. SQLite runtime'da standart Prisma transaction, PostgreSQL runtime'da `Serializable` isolation kullanılır.

## Transaction ve Optimistic Concurrency

Her mutation actor doğrulama, target doğrulama, domain workflow geçişi, DB write ve audit kaydını tek transaction içinde yürütür. `EditorialItem.version` optimistic concurrency alanıdır. Servis item'ı okur, `expectedItemVersion` ile karşılaştırır ve update sırasında `WHERE id=? AND version=?` eşleşmesiyle version'ı artırır. Eşleşme yoksa `OPTIMISTIC_CONCURRENCY_CONFLICT` typed hatası döner.

Partial item/revision/target kalmaması için initial create akışında item, revision, target link ve audit aynı transaction içinde yazılır. Audit yazımı başarısız olursa mutation rollback olur; mevcut genel `writeAuditLog` helper'ının hata yutan davranışı bu servis içinde kullanılmaz.

## Append-only Revision

İçerik değişikliği mevcut revision'ı update etmez. `appendEditorialRevision` güncel revision numarasını kontrol eder, yeni revision'ı `current + 1` olarak ekler ve item'ın `currentRevisionNumber` alanını ilerletir. Unique `(editorialItemId, revisionNumber)` constraint'i son güvenlik ağıdır.

Yeni revision eski approval kayıtlarını silmez. Eski approval tarihsel kayıt olarak kalır; publication gate yalnız güncel revision için onay bulunduğunda geçer. Böylece yeni revision, eski approval'ı fiziksel olarak silmeden yayın açısından geçersiz bırakır.

## Approval Akışı

`submitEditorialItemForReview`, `IDEA | AI_DRAFT | CHANGES_REQUESTED` durumlarını `IN_REVIEW` durumuna taşır. `requestEditorialChanges` ve `rejectEditorialRevision`, current revision üzerinde append-only `EditorialApproval` olayı oluşturur. `approveEditorialRevision` yalnız current revision ve `IN_REVIEW` durumunda çalışır; `approve_legal_content` capability'si olmayan aktörleri reddeder.

Aynı actor + item + revision + `APPROVED` için browser retry geldiğinde servis mevcut approval sonucunu dönebilir ve yeni approval oluşturmaz. Schema'da approval idempotency unique constraint'i yoktur; yüksek eşzamanlı duplicate approval'ı mutlak DB seviyesinde engellemek için sonraki additive migration'da unique/idempotency anahtarı değerlendirilebilir.

## Publication Gate Entegrasyonu

Schedule ve publish işlemleri `evaluatePublicationGate` sonucunu zorunlu kullanır. Gate blocked dönerse publication write yapılmaz. Publish işlemi yalnız `APPROVED` veya zamanı gelmiş `SCHEDULED` item için çalışır; `publish_content` capability'si olmayan aktörleri reddeder. Gate sonucu publication metadata ve typed result içinde `effectiveIndexMode`, `sitemapEligible` ve `publicationMode` olarak korunur.

Bu faz gerçek public tablo update'i, cache invalidation, sitemap update'i veya route serving değişikliği yapmaz. Integration fazı bu typed publication result'ı kullanacaktır.

## Schedule ve Due Query

`scheduleEditorialPublication` future `scheduledAt` ister, `SCHEDULED` publication event'i oluşturur ve item status'ını `SCHEDULED` yapar. Cron veya worker yoktur. `findDueScheduledPublications(now, limit)` yalnız read-only ve bounded bir query'dir; body veya secret döndürmez.

## Target Family Validation

DB CHECK constraint'lerine ek olarak service input fail-closed doğrulanır:

| Family | Target |
| --- | --- |
| `PROGRAMMATIC_LANDING` | `CityServiceLanding` |
| `SERVICE_AREA` | `ServiceArea` |
| `ARTICLE` | `Article` |
| `FAQ` | `FAQ` |
| `GLOSSARY_TERM` | `GlossaryTerm` |
| `PETITION_TEMPLATE`, `DOCUMENT_TEMPLATE`, `COURT_DECISION`, `KNOWLEDGE_DOCUMENT`, `INTERNAL_NOTE` | `KnowledgeDocument` |

`KnowledgeDocument.sourceType` eşleşmesi uygulama katmanında kontrol edilir. `PETITION_TEMPLATE` yalnız `PETITION`, `DOCUMENT_TEMPLATE` yalnız `TEMPLATE`, court decision aileleri resmi karar source type'ları, `INTERNAL_NOTE` yalnız `NOTE` kabul eder. `INTERNAL_NOTE` public visibility ile oluşturulamaz.

## Typed Errors

Hatalar `EditorialPersistenceError` ile dönülür. Hata mesajları database URL, SQL, query payload, içerik gövdesi, token, parola, raw prompt veya raw metadata snapshot taşımaz. Retry edilebilir optimistic conflict hata tipinde `retryable=true` kullanılır.

## Backfill Planner

`lib/editorial/backfill-planner.ts` yalnız read adapter üzerinden çalışır. Planner write metodu görmez, SQL üretmez, migration ya da backfill uygulamaz. `scripts/plan-editorial-backfill.ts` varsayılan olarak yalnız local disposable SQLite/PostgreSQL URL kabul eder; `prisma/dev.db`, staging ve production hedefleri reddedilir.

Plan kararları:

- `CREATE_ITEM_AND_REVISION`
- `SKIP_ALREADY_LINKED`
- `BLOCK_DUPLICATE_TARGET`
- `BLOCK_ORPHAN`
- `BLOCK_FAMILY_MISMATCH`
- `BLOCK_MISSING_REQUIRED_SOURCE`
- `LEGACY_PUBLIC_REAPPROVAL_REQUIRED`
- `PRIVATE_INTERNAL_NOTE`
- `ARCHIVED_NO_PUBLICATION`
- `MANUAL_REVIEW_REQUIRED`

Legacy public kayıtlar otomatik approved sayılmaz. Planner bunları `LEGACY_PUBLIC_REAPPROVAL_REQUIRED` olarak işaretler. Avukat onayı, system user onayı veya noindex/unpublish önerisi üretmez.

## Test Sonuçları

Yeni komutlar:

- `npm run test:editorial:persistence`
- `npm run test:editorial:persistence:sqlite`
- `npm run test:editorial:persistence:postgres`
- `npm run test:editorial:backfill-planner`
- `npm run ops:editorial:plan-backfill`

SQLite kabulü geçici DB üzerinde 21 kontrol, PostgreSQL kabulü disposable Docker PostgreSQL üzerinde 11 kontrol, service contract 39 kontrol ve planner 8 kontrol doğrular. PostgreSQL test sonunda container/volume temizlenir ve Prisma client SQLite schema'ya geri üretilir.

## Release Gate

PASS:

- Unified editorial contract
- Editorial persistence schema
- Disposable migrations
- Transaction persistence service
- Append-only revisions
- Optimistic concurrency
- Approval persistence
- Publication gate persistence integration
- Dry-run backfill planner
- PostgreSQL disposable service acceptance
- SQLite disposable service acceptance

BLOCKED:

- Real staging editorial migration
- Real staging editorial tables
- Real staging dry-run backfill
- Real staging backfill write
- Avukat onay merkezi DB entegrasyonu
- Legacy content reapproval
- AI batch generation
- Production editorial migration

## Sonraki Faz

Faz 7A-1B-3, gerçek staging migration ve salt-okunur backfill preflight planı olmalıdır. Bu fazdan önce PostgreSQL 17 staging kimliği, güncel backup/restore kanıtı, exact project guard, read-only planner çalışma izni ve açık kullanıcı onayı gerekir. Bu faz production, Supabase write, Vercel deploy veya legacy serving değişikliği yapmaz.

## Faz 7A-1B-3A Tamamlanma Notu

Gercek staging preflight yalniz read-only calisti; persistence service veya planner gercek staging'de write yuzeyiyle calistirilmadi. Dump disposable PostgreSQL 17 kopyasina restore edildi, pending migration yalniz bu kopyaya uygulandi ve planner `editorial_planner_ro` read-only rol ile calisti.

Planner write-denial kontrolleri INSERT, UPDATE, DELETE ve DDL icin `denied` oldu. Planner `68` kaydi `LEGACY_PUBLIC_REAPPROVAL_REQUIRED` saydi, editorial tablolar bos kaldi ve legacy fingerprint/audit/sitemap sayilari degismedi. Detayli kabul: `docs/57-gercek-staging-editorial-preflight-ve-restore.md`.

## Faz 7A-1B-4A Deterministic Manifest Notu

Yeni manifest sozlesmesi coarse dry-run planner sonucunu ayri typed alanlara ayirir: `planAction`, `reviewDisposition`, `legacyServingMode`, initial workflow status, revision source ve batch atamasi. `LEGACY_PUBLIC_REAPPROVAL_REQUIRED` artik plan action degil, review disposition olarak raporlanir.

Gercek staging read-only manifest runner `68` public legacy adayi deterministik sirayla `CREATE_ITEM_AND_REVISION` + `IN_REVIEW` + `IMPORT` olarak planladi. Approval ve publication kaydi onerilmedi. Manifest checksum `generatedAt` dislanarak hesaplanir ve `var/` altinda Git-ignore edilen dosya olarak tutulur.

## Faz 7A-1B-4B-1 Executor Notu

Backfill executor persistence service'in approval/publish yuzeyini kullanmaz. Bunun nedeni legacy public kayitlari hukuki olarak onaylanmis saymamak ve yalniz reapproval queue icin canonical item/revision/target/audit iskeletini olusturmaktir.

Executor manifestteki sanitized identity/state fingerprint alanlarini kullanir, legacy kaynaklari DB'den tekrar okuyarak stale-source kapisini uygular ve batch basina tek transaction yazar. Disposable PostgreSQL 17 kabulunde `68` create, tam replay'de `68` already-applied, partial resume'de `20 + 48`, audit rollback ve concurrency duplicate engeli dogrulandi. Gercek staging write hala ayrica onay bekler.

## Faz 7A-1B-4B-2 Rollout Notu

Gercek staging rollout ayni executor uzerinden hedef modu ve ayri staging onay kapisiyla calistirildi. Taze dump disposable PostgreSQL 17 kopyasinda exact kabulden gectikten sonra staging'de 7 batch uygulandi.

Persistence service approval/publish yuzeyi bu fazda yine kullanilmadi. Backfill yalniz reapproval queue icin `IN_REVIEW` item, revision `1` / `IMPORT`, typed target link ve audit olusturdu. Approval/publication ve legacy update sonraki ayrik fazlara birakildi.
