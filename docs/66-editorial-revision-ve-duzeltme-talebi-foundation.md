# Editorial Revision ve Duzeltme Talebi Foundation

Faz 7A-1C-2A kapsaminda Avukat Icerik Onay Merkezi icin insan revision duzenleme ve duzeltme talebi temeli hazirlandi. Bu faz yalniz local/disposable PostgreSQL mutation kabuludur; gercek staging uzerinde revision, status, approval, publication veya backfill write yapilmaz.

## Kapsam

- Edit route: `/admin/icerik-onay-merkezi/[itemId]/duzenle`
- Mutation convention: Next server action + server-only servis
- Feature gate: `EDITORIAL_REVISION_MUTATIONS_ENABLED`
- Default durum: kapali
- Production/staging/remote Supabase sinyali: fail-closed
- Approval ve publication: bu fazda yok
- AI revision generation: bu fazda yok
- Legacy public serving, sitemap ve index: degismez

## Workflow

Duzeltme talebi mevcut workflow contract uzerinden `IN_REVIEW -> CHANGES_REQUESTED` gecisi yapar. Yeni revision olusturmaz, mevcut revision'i degistirmez ve ayni transaction icinde guvenli AuditLog yazar.

Insan revision akisi mevcut revision'i update etmez; `currentRevisionNumber + 1` ile yeni `HUMAN` revision olusturur. Item `CHANGES_REQUESTED` durumundaysa contract'a uygun olarak tekrar `IN_REVIEW` olur. Item version optimistic concurrency ile artar.

## Guvenlik

- RBAC: `SUPER_ADMIN`, `ADMIN`, `LAWYER`, `EDITOR` kullanabilir; `ASSISTANT` ve `CLIENT` kullanamaz.
- Session ve aktif kullanici kontrolu server-side zorunludur.
- Origin ve CSRF fail-closed calisir.
- Her mutation bounded idempotency key ister.
- Ayni key ve ayni payload replay olur; ayni key ve farkli payload conflict uretir.
- `expectedItemVersion` ve `expectedCurrentRevisionNumber` stale ise conflict uretir.
- AuditLog ayni transaction icindedir; audit yazimi basarisizsa mutation rollback olur.
- Audit metadata raw content, raw reason, slug, e-posta, token veya raw idempotency key tasimaz.

## Skor Davranisi

Yeni insan revision icin `contentScore` ve `uniquenessScore` null kalir. `structuredMetadata` icinde `PENDING_REMEASUREMENT` ve onceki skorlarin gecersiz oldugu bilgisi tutulur. Skorlar 100'e zorlanmaz ve hukuki onayin yerine gecmez. Publication gate bu durumda fail-closed kalir.

## UI

Detay sayfasinda duzeltme talebi formu ve edit route linki gorunur. Feature gate kapaliyken mutation butonlari disable olur ve gercek staging icin etkin olmadigi aciklanir. Edit ekrani mobil-first tek kolon, 44 px aksiyon hedefleri, sticky alt aksiyon alani, error summary ve read-only skor bilgisiyle hazirlandi. Content plain text render edilir; raw HTML preview veya rich-text editor eklenmedi.

## Disposable PostgreSQL Kabulu

Korunan staging dump kopyasi PostgreSQL 17 disposable container'a restore edildi, mevcut migration zinciri uygulandi ve deterministic backfill executor ile baseline kuruldu.

| Kontrol | Sonuc |
| --- | --- |
| Baseline | `68/68/68/0/0` |
| Changes request | `IN_REVIEW -> CHANGES_REQUESTED`, revision sayisi degismedi |
| Human revision | Revision `2`, source `HUMAN`, status `IN_REVIEW` |
| Mutation sonrasi | `68/69/68/0/0` |
| Approval / Publication | `0 / 0` |
| Revision 1 | Immutable |
| Legacy public data | Degismedi |
| Idempotency | Replay/conflict dogrulandi |
| Concurrency | Tek revision/tek changes transition dogrulandi |
| Dump/restore | Mutation sonrasi restore `pass` |
| RLS/privilege | Korundu |
| Real staging write | `0` |

## Komutlar

- `npm run test:editorial:revision-workflow`
- `npm run test:editorial:revision-workflow:postgres`

Gercek staging read-only kabul `npm run test:staging:editorial:review-center` ile korunur. Bu komut yalniz acik read-only onay flag'i ile calisir ve mutation denemesi yapmaz.

## Kalan Blokajlar

- Gercek staging revision creation ve changes request rollout icin ayrica acik onay gerekir.
- Lawyer approval UI ve approval mutation bu fazda yoktur.
- Publication, schedule ve canonical public serving switch yoktur.
- AI high-quality revision generation ve kalite olcum pipeline'i ayrica tasarlanmalidir.
- Production editorial rollout icin production backup/PITR, migration/backfill onayi ve restore kaniti gerekir.

## Salt Okunur Pilot Manifest Devami

Faz 7A-1C-2B-1, bu mutation foundation'ini gercek staging'de etkinlestirmeden `68` IN_REVIEW item uzerinde read-only aday analizi yapti. Primary icin exact offline `REQUEST_CHANGES_THEN_CREATE_REVISION`, Revision `2`, `HUMAN`, final `IN_REVIEW`, score `null/null` ve `PENDING_REMEASUREMENT` payload'i hazirlandi. Bu payload DB'ye yazilmadi; feature gate kapali kaldi.

Manifest checksum ve current-state fingerprint, sonraki acik onayli rollout'ta idempotency/optimistic concurrency tripwire olarak kullanilmalidir. Rollout oncesinde taze rollback dump zorunludur. Approval ve publication bu planin parcasi degildir.

## Gercek Primary Rollout Sonucu

Faz 7A-1C-2B-2 ile exact primary payload dedicated ops runner uzerinden tek Serializable transaction'da uygulandi. Iki ayri form service transaction'i kullanilmadi; ara `CHANGES_REQUESTED` durumu kalici birakilmadi.

- Final revision: `2/HUMAN`
- Final status: `IN_REVIEW`
- Item version artisi: `+2`
- Audit delta: `3`
- Score state: `null/null`, `PENDING_REMEASUREMENT`
- Approval/publication: `0/0`
- Replay: no-op
- Revision 1: immutable

Feature gate yalniz process seviyesinde gecici acildi ve source/env/Vercel ayarina kalici yazilmadi.
