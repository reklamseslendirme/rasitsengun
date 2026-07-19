# Gercek Staging Editorial Security Hardening Rollout

## Kapsam

Faz 7A-1B-3C-2B yalniz `rasit-sengun-staging` Supabase PostgreSQL 17 hedefinde `20260718010000_harden_editorial_privileges` migration'inin kontrollu uygulanmasi ve post-migration guvenlik kabuludur.

Bu fazda backfill, legacy target linking, approval/publication kaydi, seed, production database, Vercel deploy, push, R2, Upstash, SMTP, OpenAI, DNS, SaaS veya `3010` port islemi yapilmadi.

## Kimlik ve Migration

| Kontrol | Sonuc |
| --- | --- |
| Branch | `staging` |
| Baslangic HEAD | `ad7f2a0` |
| Project fingerprint | `d895b635c25f` |
| PostgreSQL major | `17` |
| Persistence migration SHA-256 | `25f7a7e0ac32a0ea8f888baf56cacd790d7eb92866cf973eeb9321443ae3e799` |
| Hardening migration SHA-256 | `118c6c42aae3597ddeaed9b0dffb84c260fe34f5ee2696ad691b558faacfdb79` |
| Applied migrations | `6` |
| Failed migrations | `0` |
| Pending migrations | `0` |
| Second deploy | no-op |
| Drift | zero |

Runner ilk denemelerde staging'e yazmadan disposable/read-only kontrollerde durdu. Sonraki denemede exact hardening migration gercek staging'e uygulandi. Post-migration kabul runner'i `already_applied` modunda mevcut pre-hardening dump'i kullanarak disposable kabul ve gercek staging no-op/read-only kontrollerini tamamladi.

## Disposable Kabul

| Kontrol | Sonuc |
| --- | --- |
| Pre-hardening dump restore | pass |
| Riskli ara durum reproduksiyonu | `anon=35`, `authenticated=35` table privilege |
| Hardening migration | pass |
| Table privileges after hardening | `PUBLIC=0`, `anon=0`, `authenticated=0` |
| Sequence privileges after hardening | `PUBLIC=0`, `anon=0`, `authenticated=0` |
| RLS | enabled `5/5`, forced `0`, policy `0` |
| Denial checks | `anon=pass`, `authenticated=pass` |
| Future default ACL smoke | pass |
| Runtime owner smoke | pass |
| Second deploy | no-op |
| Drift | zero |
| Post-hardening restore | pass |

## Real Staging Sonucu

| Kontrol | Sonuc |
| --- | --- |
| Editoryal tablo sayisi | `5` |
| Editoryal toplam row | `0` |
| PUBLIC table privilege | `0` |
| anon table privilege | `0` |
| authenticated table privilege | `0` |
| PUBLIC sequence privilege | `0` |
| anon sequence privilege | `0` |
| authenticated sequence privilege | `0` |
| RLS | enabled `5/5`, forced `0`, policy `0` |
| Schema USAGE | `PUBLIC=true`, `anon=true`, `authenticated=true` |
| Schema CREATE | `PUBLIC=false`, `anon=false`, `authenticated=false` |
| Current-user public default ACL risk | `0` |
| PostgREST risk | `NOT_EXPOSED_BY_PRIVILEGE` |
| Table risk | `SAFE_NO_PUBLIC_ROLE_ACCESS` |
| Read-only runtime smoke | pass |

Legacy counts, legacy content fingerprint, legacy ACL/RLS fingerprints, user count, super admin count, audit count and sitemap candidate count stayed stable.

## Kapsam Disi Default ACL Notu

Real staging metaverisinde `96` adet out-of-scope default ACL grant'i goruldu. Bunlar exact editorial hardening migration'in yonettigi `CURRENT_USER + public` default privilege kapsamina dahil degildir ve Supabase/platform owner veya farkli schema kaynakli kayitlar olarak raporlandi.

Bu bulgu editoryal tablolarin post-hardening kabulunu bozmaz; ancak daha genis server-only tablo ACL standardizasyonu ve Supabase default privilege denetimi icin ayri, onayli bir hardening fazi gerektirir. Bu fazda manuel `REVOKE/GRANT`, RLS policy veya broad schema DDL uygulanmadi.

## Dogrulama Komutlari

- `npm run test:editorial:security-hardening:contract`
- `npm run test:editorial:security-hardening:postgres`
- `npm run test:editorial:privilege-analysis`
- `npm run test:staging:editorial:privileges`
- `npm run test:staging:editorial:preflight`
- `npm run test:staging:editorial:security-hardening`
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

Final lint, typecheck and build must remain green before commit.

## Release Gate

PASS:

- Real staging editorial hardening deploy
- Post-migration editorial privilege remediation
- RLS deny-by-default on five editorial tables
- Second deploy no-op
- Drift zero
- Disposable restore/replay acceptance
- Read-only post-migration privilege analysis

BLOCKED:

- Real staging backfill
- Legacy target linking
- Legacy public reapproval
- Avukat onay merkezi DB entegrasyonu
- Production editorial migration
- Broader server-only table ACL standardization
- Production database/PITR

## Sonraki Read-only Manifest Kaniti

Faz 7A-1B-4A, bu hardening baseline'i uzerinde yalniz salt-okunur backfill manifest analizi calistirdi. Applied migration `6`, editorial row `0`, table/sequence privilege `0`, RLS `5/5`, policy `0` ve `96` out-of-scope default ACL warning degismedi.

Backfill write, target link, approval, publication ve legacy status degisikligi yapilmadi. `68` public legacy aday icin deterministic manifest uretildi ve mevcut hardening kaniti pre/post metadata immutability ile korundu.
