# Gercek Staging Editorial Legacy Backfill Rollout

Faz 7A-1B-4B-2 kapsaminda kullanicinin acik onayi yalniz `rasit-sengun-staging` Supabase PostgreSQL 17 veritabaninda deterministic legacy editorial backfill icindi. Approval, publication, legacy icerik degisikligi, AI icerik uretimi, production, deploy ve push kapsam disi kaldi.

## Baslangic Kapilari

| Alan | Sonuc |
| --- | --- |
| Baslangic HEAD | `79aabd1` |
| Branch | `staging` |
| Project fingerprint | `d895b635c25f`, matched |
| PostgreSQL | `17` |
| Applied / failed / pending migration | `6 / 0 / 0` |
| Editorial tables | `5` |
| Editorial rows before rollout | `0` |
| RLS / policy | `5/5`, policy `0` |
| PUBLIC/anon/authenticated privileges | table `0`, sequence `0` |
| Out-of-scope default ACL warning | `96`, unchanged |

Manifest:

| Alan | Sonuc |
| --- | --- |
| Checksum | `15d4c8253dc148172b90af770c9eeb3d853ba665d83c9ea2d43d805490ed0120` |
| Byte size | `92406` |
| Source snapshot fingerprint | `d91131efd0141f44f60522c59eb9f661ee92fce7318d93333824ffd473285c5d` |
| Entries | `68` |
| Batch size / count | `10 / 7` |
| Safe create candidates | `68` |

## Fresh Dump ve Disposable Kabul

Backfill oncesi taze rollback dump alindi. Dump Git-ignore altinda tutulur; icerigi terminale yazdirilmadi.

| Dump | SHA-256 | Byte |
| --- | --- | ---: |
| Pre-backfill | `6f31a0eeae1c708f5fab84f27c688f54a1b353f6f13744827b07a97a28ce0133` | `376934` |
| Post-backfill | `da13c9419b181bc88c76e78996cf2c3369f019844917d2327e5b4a2ff196973f` | `396764` |

Pre-backfill dump disposable PostgreSQL 17 kopyasina public schema kapsaminda restore edildi. Supabase managed extension/schema objeleri uygulama semasi restore kanitinin disinda tutuldu; `extensions.vector` plain container tarafinda hazirlandi.

Disposable exact executor kabul sonucu `pass`: item/revision/target/audit `68`, approval/publication `0`, full replay no-op.

## Gercek Staging Batch Sonucu

| Batch | Entry | Created | Already applied | Blocked | Commit |
| ---: | ---: | ---: | ---: | ---: | --- |
| 1 | 10 | 10 | 0 | 0 | true |
| 2 | 10 | 10 | 0 | 0 | true |
| 3 | 10 | 10 | 0 | 0 | true |
| 4 | 10 | 10 | 0 | 0 | true |
| 5 | 10 | 10 | 0 | 0 | true |
| 6 | 10 | 10 | 0 | 0 | true |
| 7 | 8 | 8 | 0 | 0 | true |

Final counts:

| Kayit | Sayi |
| --- | ---: |
| EditorialItem | `68` |
| EditorialRevision | `68` |
| EditorialTargetLink | `68` |
| EditorialApproval | `0` |
| EditorialPublication | `0` |
| Backfill AuditLog | `68` |

Status dagilimi `IN_REVIEW=68`, revision source dagilimi `IMPORT=68` olarak dogrulandi.

Family dagilimi: `PROGRAMMATIC_LANDING=3`, `SERVICE_AREA=52`, `ARTICLE=3`, `FAQ=4`, `GLOSSARY_TERM=6`.

## Replay ve Degismezlik

Ayni manifestle full replay `created=0`, `alreadyApplied=68` sonucunu verdi. Yeni audit event olusmadi, yeni revision olusmadi.

Korunan alanlar:

- legacy row count ve aggregate fingerprint,
- legacy content/status/slug/publishedAt fingerprint,
- mevcut contentScore ve uniquenessScore fingerprint,
- sitemap/index baseline,
- public serving davranisi,
- user ve active SUPER_ADMIN sayilari,
- editorial ACL/RLS fingerprint,
- default ACL warning count `96`.

## Cleanup ve Sinirlar

Temporary PGPASSFILE, Docker container ve post-backfill test dump cleanup tamamlandi. Pre-backfill rollback dump `var/` altinda korunur. Manifest ve dump dosyalari Git-ignore kapsamindadir ve commit'e alinmaz.

Bu fazda gercek icerik uretilmedi, skorlar yapay bicimde degistirilmedi, OpenAI/R2/Upstash/SMTP/Vercel/DNS/production/SaaS kullanilmadi ve push/deploy yapilmadi.

## Sonraki Faz Durumu

Avukat Icerik Onay Merkezi read-only foundation sonraki fazda tamamlandi. Queue ve detay gorunumu staging uzerinde salt okunur kabulden gecti; approval creation, publication creation, legacy publication bridge removal, high-quality AI revision generation, ilk pilot sehir-hizmet icerikleri ve production editorial rollout halen ayrica acik onay gerektirir.
