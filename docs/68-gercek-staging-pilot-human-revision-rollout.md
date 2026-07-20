# Gercek Staging Pilot HUMAN Revision Rollout

Faz 7A-1C-2B-2 kapsaminda kullanicinin acik onayiyla yalniz `rasit-sengun-staging` Supabase PostgreSQL 17 hedefindeki exact primary pilot icin atomic `CHANGES_REQUESTED + HUMAN Revision 2 + IN_REVIEW` rollout'u tamamlandi.

Onay yalniz checksum'u `ee78931a2eede13b1d328c75494a278031a84de0334a44359c222ef135de37b3` olan ignored manifestteki primary item'i kapsadi. Approval, publication, legacy content update, toplu revision, AI provider, production, deploy ve push kapsam disinda kaldi.

## Baslangic Kapilari

- Branch: `staging`
- Baslangic HEAD: `34968ac`
- Project fingerprint: `d895b635c25f`
- PostgreSQL: `17`
- Migration baseline: applied `6`, failed `0`, pending `0`
- Editorial baseline: `68/68/68/0/0`
- Status baseline: `68 IN_REVIEW`, `0 CHANGES_REQUESTED`
- AuditLog baseline: `72`
- Manifest byte size: `32578`
- Manifest candidate/family: `5 / 5`
- Primary current state: exact match
- Primary source adequacy: `SUFFICIENT`
- Primary legal risk: `MEDIUM`

## Actor Cozumleme

Staging'de uc aktif `SUPER_ADMIN` bulundu. Keyfi rol sirasi kullanilmadi. Kurumsal hukuk ofisi hesabini temsil eden tek aktif ve yetkili HUMAN actor, raw e-posta veya user ID loglanmadan sabit identity fingerprint ile pinlendi:

- Actor identity fingerprint: `3dc1104408de6749`
- Actor role class: `SUPER_ADMIN`
- Yeni kullanici: olusturulmadi
- HUMAN revision actor olmasi: hukuki approval sayilmadi

## Pre-Write Rollback Dump

Gercek write'tan hemen once `pg_dump --format=custom --no-owner --no-acl` ile taze rollback dump alindi.

- SHA-256: `f28e96ad8935915bb1424a89a07fa7eb4ed929ca77e467890548f21823f24d64`
- Byte size: `396764`
- Konum: ignored `var/editorial-staging-pilot-revision-rollout/`
- Retention: korundu, otomatik silinmedi
- Temp PGPASSFILE/docker env: temizlendi

Onceki basarisiz kabul denemelerinde olusan ignored dump artifact'leri de kullanici talebine uygun olarak otomatik silinmedi.

## Disposable PostgreSQL 17 Kabulu

Taze dump benzersiz local PostgreSQL 17 container'ina restore edildi. `3010` ve `3011` portlari kullanilmadi. Remote Supabase URL'si disposable child process'e verilmedi.

- Restore baseline: `68/68/68/0/0`, AuditLog `72`
- Atomic combined transaction: `pass`
- Failure injection: `pass`
- Stale version/revision/hash: write `0`
- Wrong manifest checksum: write `0`
- Different payload/same idempotency scope: conflict
- Parallel rollout: tek Revision 2
- Replay: no-op
- Approval/publication: `0/0`
- Revision 1: immutable
- Other 67 item: immutable
- Legacy/public serving: immutable

Custom dump `--no-acl` kullandigi icin out-of-scope Supabase default ACL kayitlari disposable kopyaya tasinmaz ve disposable warning sayisi `0` olur. Gercek staging default ACL warning sayisi `96` olarak degismeden korunmustur. Editorial RLS/policy/table/sequence privilege baseline'i disposable ve staging kontrollerinde ayri ayri dogrulanmistir.

## Atomic Staging Transaction

Dedicated runner tek Serializable transaction icinde:

1. Exact item/version/revision/hash/target/state fingerprint dogruladi.
2. `IN_REVIEW -> CHANGES_REQUESTED` gecisini uyguladi.
3. `editorial.changes_requested` audit event'ini yazdi.
4. Append-only Revision `2`, source `HUMAN` kaydini olusturdu.
5. `contentScore=null`, `uniquenessScore=null` ve `PENDING_REMEASUREMENT` metadata'sini yazdi.
6. Current revision'i `2` yapti ve `CHANGES_REQUESTED -> IN_REVIEW` gecisini uyguladi.
7. `editorial.revision_created` ve `editorial.resubmitted_for_review` audit event'lerini yazdi.
8. Tum final invariant'lari transaction icinde dogruladi.

Canonical AuditLog delta `3` olarak disposable kabulden hesaplandi ve staging invariant'i yapildi.

## Final Staging Durumu

| Alan | Sonuc |
| --- | ---: |
| EditorialItem | 68 |
| EditorialRevision | 69 |
| EditorialTargetLink | 68 |
| EditorialApproval | 0 |
| EditorialPublication | 0 |
| IN_REVIEW | 68 |
| CHANGES_REQUESTED | 0 |
| AuditLog | 75 |
| IMPORT revision | 68 |
| HUMAN revision | 1 |
| Revision 2 | 1 |
| Revision 3 | 0 |

Primary final state:

- Current revision: `2`
- Revision source: `HUMAN`
- Content score: `null`
- Uniqueness score: `null`
- Quality evaluation: `PENDING_REMEASUREMENT`
- Legal reapproval required: `true`
- Publication ready: `false`

Provisional local kalite sonucu `93` DB score alanina yazilmadi. Bu deger hukuki approval veya publication gate karari degildir.

## Immutability ve Replay

- Revision 1 title/summary/content/metadata/score/source/created fields: degismedi
- Diger 67 item/revision aggregate fingerprint: degismedi
- TargetLink: degismedi
- Legacy content/status/slug/publishedAt/score: degismedi
- Sitemap/index/canonical/public serving: degismedi
- Real staging replay: `PASS_NO_OP`
- Replay revision creation: `0`
- Replay AuditLog delta: `0`
- Approval/publication: `0/0`

## Security

- RLS: `5/5`
- Policy: `0/5`
- PUBLIC/anon/authenticated editorial table privilege: `0`
- PUBLIC/anon/authenticated sequence privilege: `0`
- Default ACL warning: `96`, degismedi
- PostgreSQL structural drift: `0`

## Post-Write Dump ve Restore

- SHA-256: `a375dc689595116a190e80ecab13cdcb7e11b501e2fe7abda44f6d68ee32c4ab`
- Byte size: `399407`
- Retention: ignored `var/` altinda korundu
- Yeni disposable PostgreSQL 17 restore: `pass`
- Restored counts: `68/69/68/0/0`
- Restored primary: Revision `2/HUMAN`, score `null/null`, `PENDING_REMEASUREMENT`
- Restored replay: no-op

Container, volume baglantisi, temp PGPASSFILE ve temp docker env temizlendi. Pre-write dump silinmedi.

## Dis Sistemler

- OpenAI call: `0`
- External AI/provider call: `0`
- R2/Upstash/SMTP: kullanilmadi
- Production/Supabase panel/Vercel/DNS/SaaS: degistirilmedi
- Push/deploy: yapilmadi
- Port 3010: dokunulmadi

## Sonraki Faz

Siradaki guvenli faz deterministic content quality ve uniqueness measurement foundation'idir. Bu faz yeni staging revision, approval, publication veya production write icin izin vermez ve ayrica acik onay gerektirir.
