# Gercek Staging Editorial Privilege Analizi

## Kapsam

Faz 7A-1B-3C-1 yalniz `rasit-sengun-staging` Supabase PostgreSQL hedefinde editoryal tablolarin privilege, schema, sequence, RLS, policy ve default ACL metadata analizidir.

Kullanici onayi yalniz salt-okunur katalog sorgularini kapsadi. Bu fazda `REVOKE`, `GRANT`, RLS degisikligi, migration, backfill, legacy target linking, approval/publication kaydi, production islemi, Vercel deploy veya push yapilmadi.

## Hedef ve Baseline

| Kontrol | Sonuc |
| --- | --- |
| Branch | `staging` |
| Baslangic HEAD | `b58664f` |
| Project fingerprint | matched |
| PostgreSQL major | `17` |
| Applied migrations | `5` |
| Failed migrations | `0` |
| Pending migrations | `0` |
| Editoryal tablo sayisi | `5` |
| Editoryal toplam row | `0` |
| Migration checksum | `25f7a7e0ac32a0ea8f888baf56cacd790d7eb92866cf973eeb9321443ae3e799` |

Rollback dump korunur ve icerigi acilmadi:

| Kontrol | Sonuc |
| --- | --- |
| SHA-256 | `9bdd63fa72e99c578d90cb8737bbdc257c639cac420b3b71237978df391ec554` |
| Byte size | `137362` |
| Git ignore | pass |
| Staged | no |

## 30 PUBLIC Row Kok Neden Analizi

Yeni analiz `pg_class.relacl`, `aclexplode`, `has_table_privilege`, `information_schema.role_table_grants`, schema privilege, sequence privilege, RLS/policy ve default ACL kaynaklarini ayri degerlendirdi.

Sonuc: `PUBLIC` pseudo-role icin editoryal tablolarda effective table privilege yoktur.

| Rol | SELECT | INSERT | UPDATE | DELETE | TRUNCATE | REFERENCES | TRIGGER |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| PUBLIC | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| anon | 5 | 5 | 5 | 5 | 5 | 5 | 5 |
| authenticated | 5 | 5 | 5 | 5 | 5 | 5 | 5 |

Kok neden siniflandirmasi:

- `30 PUBLIC row` gercek `PUBLIC` pseudo-role table grant'i olarak dogrulanmadi.
- Asil risk `anon` ve `authenticated` rollerinde her editoryal tablo icin table DML/read privilege bulunmasidir.
- Migration SQL icinde `GRANT`, `REVOKE`, RLS veya policy komutu yoktur.
- Default ACL analizinde `anon` ve `authenticated` icin gelecekteki table, sequence ve function grant riski vardir.
- Legacy karsilastirma tablolarinda ayni genel pattern goruldu; bu, guvenli kabul edilmez, yalniz kok neden icin mevcut Supabase/default ACL convention sinyali sayilir.

## Tablo Matrisi

| Tablo | Owner class | RLS | Policy | PUBLIC | anon | authenticated | Risk | PostgREST |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| EditorialItem | PLATFORM_INTERNAL | off | 0 | none | all table privileges | all table privileges | CRITICAL_DIRECT_WRITE | POTENTIALLY_WRITABLE |
| EditorialRevision | PLATFORM_INTERNAL | off | 0 | none | all table privileges | all table privileges | CRITICAL_DIRECT_WRITE | POTENTIALLY_WRITABLE |
| EditorialApproval | PLATFORM_INTERNAL | off | 0 | none | all table privileges | all table privileges | CRITICAL_DIRECT_WRITE | POTENTIALLY_WRITABLE |
| EditorialPublication | PLATFORM_INTERNAL | off | 0 | none | all table privileges | all table privileges | CRITICAL_DIRECT_WRITE | POTENTIALLY_WRITABLE |
| EditorialTargetLink | PLATFORM_INTERNAL | off | 0 | none | all table privileges | all table privileges | CRITICAL_DIRECT_WRITE | POTENTIALLY_WRITABLE |

## Schema ve Sequence

| Rol | Schema USAGE | Schema CREATE |
| --- | --- | --- |
| PUBLIC | true | false |
| anon | true | false |
| authenticated | true | false |

Schema USAGE tek basina table read/write yetkisi degildir. Schema CREATE kapali oldugu icin public schema object creation riski bu analizde gorulmedi.

Editoryal tablolar text id kullandigi icin bagimli sequence/identity object bulunmadi.

| Rol | Sequence USAGE | Sequence SELECT | Sequence UPDATE |
| --- | ---: | ---: | ---: |
| PUBLIC | 0 | 0 | 0 |
| anon | 0 | 0 | 0 |
| authenticated | 0 | 0 | 0 |

## RLS ve Policy

| Kontrol | Sonuc |
| --- | --- |
| RLS enabled tables | `0/5` |
| RLS forced tables | `0/5` |
| Policy-protected tables | `0/5` |
| Policy class | `NO_POLICY` |

RLS olmadigi ve `anon`/`authenticated` table privileges bulundugu icin editoryal tablolar icin hardening gereklidir. RLS yokken write grant kritik kabul edilir.

## Default ACL

Default ACL, yeni/future object'ler icin risk uretir:

- `anon`: table DELETE/INSERT/MAINTAIN/REFERENCES/SELECT/TRIGGER/TRUNCATE/UPDATE, sequence SELECT/UPDATE/USAGE, function EXECUTE
- `authenticated`: table DELETE/INSERT/MAINTAIN/REFERENCES/SELECT/TRIGGER/TRUNCATE/UPDATE, sequence SELECT/UPDATE/USAGE, function EXECUTE
- `PUBLIC`: default ACL grant bulunmadi

Sonraki hardening yalniz mevcut 5 tabloyu degil, default privileges davranisini da ayrica degerlendirmelidir.

## Legacy Karsilastirma

Temsili server-only tablolar:

| Tablo | PUBLIC grants | anon grants | authenticated grants | RLS | Policy |
| --- | ---: | ---: | ---: | --- | ---: |
| AuditLog | 0 | 8 | 8 | off | 0 |
| ContentDraft | 0 | 8 | 8 | off | 0 |
| KnowledgeDocument | 0 | 8 | 8 | off | 0 |
| User | 0 | 8 | 8 | off | 0 |

Bu pattern mevcut server-only tablo convention'i acisindan daha genis bir Supabase/default ACL teknik borcuna isaret eder. Ancak bu faz yalniz editoryal tablo hardening kararini hazirlar.

## Onerilen Security Migration Kapsami

Bu fazda migration dosyasi olusturulmadi. Sonraki faz ayri acik onayla idempotent ve additive bir security migration tasarlamalidir:

- 5 editoryal tabloda `anon` ve `authenticated` table read/write privileges kaldirilmali.
- PUBLIC table privilege zaten yok; yine de idempotent `REVOKE ... FROM PUBLIC` guard olarak degerlendirilebilir.
- Bagimli sequence yok; gelecekte sequence eklenirse sequence USAGE/SELECT/UPDATE revoke kapsanmalidir.
- Schema CREATE kapali kalmali; schema USAGE tek basina tablo erisimi sayilmamali.
- RLS enable/force ve deny-by-default policy yaklasimi degerlendirilmeli.
- Service role / migration owner / server-side direct DB erisimi korunmali.
- Default privileges icin ayri `ALTER DEFAULT PRIVILEGES` hardening gerekir.
- Uygulama oncesi taze rollback dump alinmali ve disposable PostgreSQL 17 kabul testi yapilmalidir.

## Degismezlik

Analiz oncesi ve sonrasi:

- Migration count degismedi.
- Failed/pending migration degismedi.
- Editoryal tablolar bos kaldi.
- AuditLog/User count degismedi.
- Legacy fingerprint degismedi.
- ACL/RLS/default ACL fingerprint degismedi.
- Gercek staging write sayisi `0`.

## Release Gate

PASS:

- Real staging editorial privilege read-only analysis
- PUBLIC privilege root-cause classification
- anon/authenticated privilege matrix
- Sequence/schema privilege analysis
- RLS/policy analysis
- Default ACL analysis
- PostgREST exposure classification
- Metadata immutability proof

BLOCKED:

- Real staging editorial security hardening
- Real staging privilege remediation
- Real staging rollout completion
- Second migration deploy no-op acceptance
- Full post-migration regression acceptance
- Real staging backfill
- Legacy target linking
- Legacy public reapproval
- Avukat onay merkezi DB entegrasyonu
- Production editorial migration

Sonraki security hardening migration icin ayrica acik kullanici onayi gerekir.

## Sonraki Faz Sonucu

Faz 7A-1B-3C-2A kapsaminda PostgreSQL-only security hardening migration tasarlandi ve preserved rollback dump kopyasi kullanilarak disposable PostgreSQL 17 ortaminda kabul edildi.

Kaniti: [60 - Editorial Security Hardening Migration](./60-editorial-security-hardening-migration.md).

Bu sonuc gercek staging'e migration uygulandigi anlamina gelmez. Gercek staging remediation, post-migration privilege analysis ve full regression acceptance icin ayri acik onay gerekir.

## Sonraki Faz Kapanisi

Faz 7A-1B-3C-2B kapsaminda exact hardening migration gercek staging'e uygulandi ve post-migration privilege kabulunden gecti.

Guncel kanit: [61 - Gercek Staging Editorial Security Hardening Rollout](./61-gercek-staging-editorial-security-hardening-rollout.md).

Bu kapanis backfill, legacy reapproval veya production editorial migration izni vermez.
