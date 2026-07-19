# Editorial Legacy Backfill Executor

Faz 7A-1B-4B-1 yalniz offline/disposable kabul fazidir. Gercek `rasit-sengun-staging` veritabanina baglanilmadi, `.env.staging.local` yuklenmedi, production, deploy veya push yapilmadi.

## Kapsam

Executor `var/editorial-backfill-manifest-v1.json` manifestini tuketir ve legacy kaynaklari disposable PostgreSQL 17 kopyasindan yeniden okur. Manifest raw ID, title, slug, URL, body, e-posta veya user ID tasimadigi icin eslesme yalniz `sourceIdentityFingerprint` ile yapilir. Her entry icin `sourceStateFingerprint` tekrar hesaplanir; kaynak degismisse fail-closed durur.

Bu faz yalniz su kayitlari olusturur:

- `EditorialItem`
- `EditorialRevision` revision `1`
- `EditorialTargetLink`
- `AuditLog`

`EditorialApproval` ve `EditorialPublication` kaydi olusturulmaz. Legacy public serving, index, sitemap, status ve published alanlari degismez.

## Guvenlik Kapilari

Executor sadece `EDITORIAL_DISPOSABLE_BACKFILL_EXECUTOR_APPROVED=true` ile calisir. Gercek staging veya production write flag'lerinden biri set edilirse durur. `DATABASE_URL` ve `DIRECT_URL` yalniz local `127.0.0.1` veya `localhost` PostgreSQL hedeflerini kabul eder; `3010` ve `3011` portlari reddedilir.

Her batch oncesinde:

- manifest checksum exact match,
- source snapshot fingerprint exact match,
- entry state fingerprint exact match,
- target family ve exactly-one target uygunlugu,
- target'in henuz linklenmemis olmasi,
- approval/publication yoklugu

dogrulanir.

## Batch Modeli

Manifest sonucu `68` public legacy aday, batch size `10`, batch count `7` olarak dogrulandi. Her batch `Serializable` transaction icinde item, revision, target link ve audit kaydini yazar. Audit yazimi veya batch icindeki ara hata tum batch'i rollback eder.

Beklenen disposable sonuc:

| Kayit | Sayi |
| --- | ---: |
| EditorialItem | `68` |
| EditorialRevision | `68` |
| EditorialTargetLink | `68` |
| EditorialApproval | `0` |
| EditorialPublication | `0` |
| Backfill AuditLog | `68` |

Status dagilimi `IN_REVIEW=68`, revision source dagilimi `IMPORT=68` olarak dogrulandi.

Family dagilimi:

| Family | Sayi |
| --- | ---: |
| PROGRAMMATIC_LANDING | `3` |
| SERVICE_AREA | `52` |
| ARTICLE | `3` |
| FAQ | `4` |
| GLOSSARY_TERM | `6` |

## Idempotency, Resume ve Concurrency

Tam replay yeni kayit olusturmaz ve `68` entry'yi already-applied olarak dogrular. Kismi resume senaryosunda ilk iki batch `20` kayit olarak kabul edildi, kalan `48` kayit deterministik devam etti. Audit failure ve batch icinde injected failure tum batch'i rollback etti.

Ayni manifest icin iki executor es zamanli baslatildiginda duplicate item olusmadi. Kabul sonucunda bir worker commit etti, digeri guvenli reject oldu; final dagilim yine `68/68/68/0/0` kaldi.

## Dump/Restore

Kaynak rollback dump checksum'i `9bdd63fa72e99c578d90cb8737bbdc257c639cac420b3b71237978df391ec554`, byte size `137362` olarak korundu. Backfill uygulanmis disposable DB'den custom-format dump alindi, ikinci PostgreSQL 17 kopyasina restore edildi ve executor replay'i no-op olarak gecti.

Manifest checksum `15d4c8253dc148172b90af770c9eeb3d853ba665d83c9ea2d43d805490ed0120`, manifest byte size `92406`, source snapshot fingerprint `d91131efd0141f44f60522c59eb9f661ee92fce7318d93333824ffd473285c5d` olarak dogrulandi.

## Komutlar

- `npm run test:editorial:backfill-executor:contract`
- `npm run test:editorial:backfill-executor:postgres`

PostgreSQL testi `pgvector/pgvector:pg17` disposable container kullanir, gercek staging credential yuklemez ve test sonunda container ile gecici dump kopyalarini temizler.

## Hala Blocked

Gercek staging backfill write, gercek staging EditorialItem/revision/target/audit olusturma, avukat reapproval merkezi DB entegrasyonu, approval/publication creation, legacy dual-read bridge ve production editorial migration ayrica acik onay ister.

Gercek rollout oncesinde taze rollback dump alinmali, checksum dogrulanmali ve kullanici tarafindan staging write icin ayrica acik onay verilmelidir.

## Faz 7A-1B-4B-2 Staging Rollout Sonucu

Ayrica acik kullanici onayiyla executor staging hedef modunda gercek `rasit-sengun-staging` veritabaninda calistirildi. Disposable-only davranis korunur; staging modu local DB URL'lerini reddeder ve yalniz `EDITORIAL_STAGING_BACKFILL_APPROVED=true` ile calisir.

Gercek staging sonucu `68` created, replay sonucu `68` already-applied oldu. Approval/publication `0`, legacy content/score/sitemap/public serving ve security baseline degismezligi `pass` durumundadir. Detayli rollout raporu `docs/64-gercek-staging-editorial-legacy-backfill-rollout.md` dosyasindadir.
