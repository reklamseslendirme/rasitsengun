# Gercek Staging Editorial Backfill Manifesti

Faz 7A-1B-4A kapsaminda yalniz `rasit-sengun-staging` Supabase PostgreSQL 17 hedefinde salt-okunur legacy editorial backfill analizi yapildi. Bu faz EditorialItem, EditorialRevision, EditorialTargetLink, approval, publication, AuditLog veya legacy kayit write islemi yapmaz.

## Onay ve Hedef

Kullanici onayi yalniz read-only legacy envanteri, 68 public aday dogrulamasi, sanitized manifest uretimi, checksum, batch plani, idempotency ve rollback dokumantasyonunu kapsar. Gercek staging backfill write, avukat onayi olusturma, publication olusturma, migration, production, deploy ve push kapsam disidir.

Guvenli hedef ozeti:

| Alan | Sonuc |
| --- | --- |
| Environment | staging |
| Project fingerprint | `d895b635c25f` |
| PostgreSQL | `17` |
| Applied migrations | `6` |
| Failed migrations | `0` |
| Pending migrations | `0` |
| Editorial tables | `5` |
| Editorial rows | `0` |
| RLS / policy | `5/5`, policy `0` |
| PUBLIC/anon/authenticated table privilege | `0` |
| PUBLIC/anon/authenticated sequence privilege | `0` |
| Out-of-scope default ACL warning | `96`, degistirilmedi |

## Legacy Public Adaylari

Model bazli public aday sayilari:

| Model | Public aday |
| --- | ---: |
| CityServiceLanding | `3` |
| ServiceArea | `52` |
| Article | `3` |
| FAQ | `4` |
| GlossaryTerm | `6` |
| KnowledgeDocument | `0` |

Toplam public legacy aday sayisi `68` olarak dogrulandi. ContentDraft canonical public target degildir; yalniz provenance/draft sinyali olarak degerlendirilir.

Public siniflandirma kurallari:

| Model | Public kriteri | Draft/private/archived yorumu | Public serving kaynagi |
| --- | --- | --- | --- |
| CityServiceLanding | `isActive=true` ve `indexMode=INDEX` | inactive veya noindex adaylar public kabul edilmez | mevcut programmatic landing route |
| ServiceArea | `isPublished=true` | false draft kabul edilir | mevcut hizmet alani route |
| Article | `isPublished=true` | false draft kabul edilir | mevcut makale route |
| FAQ | `isPublished=true` | false draft kabul edilir | mevcut SSS public bloklari |
| GlossaryTerm | `isPublished=true` | false draft kabul edilir | mevcut sozluk route |
| KnowledgeDocument | `isPublished=true` ve `deletedAt IS NULL` | `deletedAt` archived, NOTE private | knowledge/public kullanima alinmadan once family gate gerekir |

Sitemap davranisi legacy sistemde aynen korunur. CityServiceLanding icin sitemap daha siki 70/60 skor esigi kullanir; bu faz mevcut public serving veya index davranisini degistirmez.

## Family Mapping

| Legacy kaynak | Canonical family |
| --- | --- |
| CityServiceLanding | `PROGRAMMATIC_LANDING` |
| ServiceArea | `SERVICE_AREA` |
| Article | `ARTICLE` |
| FAQ | `FAQ` |
| GlossaryTerm | `GLOSSARY_TERM` |
| KnowledgeDocument PETITION | `PETITION_TEMPLATE` |
| KnowledgeDocument TEMPLATE | `DOCUMENT_TEMPLATE` |
| KnowledgeDocument court source types | `COURT_DECISION` |
| KnowledgeDocument NOTE | `INTERNAL_NOTE` |
| Other KnowledgeDocument | `KNOWLEDGE_DOCUMENT` |

Court decision aileleri icin authority, source name, source URL ve source date sinyali gerekir. Eksik kaynak otomatik tamamlanmaz; blocker veya manual review olarak kalir.

## Manifest

Uretilen local dosyalar Git-ignore altindadir:

- `var/editorial-backfill-manifest-v1.json`
- `var/editorial-backfill-manifest-v1.sha256`

Manifest sonucu:

| Alan | Sonuc |
| --- | --- |
| Manifest entries | `68` |
| Safe create candidates | `68` |
| Reapproval required | `68` |
| Manual review | `0` |
| Duplicate blocker | `0` |
| Orphan blocker | `0` |
| Family mismatch blocker | `0` |
| Missing source blocker | `0` |
| Private internal notes | `0` |
| Batch size | `10` |
| Batch count | `7` |
| Source snapshot fingerprint | `d91131efd0141f44f60522c59eb9f661ee92fce7318d93333824ffd473285c5d` |
| Manifest checksum | `15d4c8253dc148172b90af770c9eeb3d853ba665d83c9ea2d43d805490ed0120` |
| Manifest byte size | `92406` |

Manifest entry'leri raw database ID, title, slug, URL, body, summary, e-posta, user ID, user name veya raw metadata icermez. Identity ve state fingerprint degerleri SHA-256 ile uretilir; hash girdileri loglanmaz ve manifestte saklanmaz.

Checksum hesabi `generatedAt` ve `manifestChecksum` alanlarini canonical hesap disinda tutar. Ayni snapshot iki kez planlandiginda entry sirasi, batch atamasi, source snapshot fingerprint ve manifest checksum ayni kaldi.

## Gecis Politikasi

68 public legacy kayit icin guvenli politika:

- Canonical initial status: `IN_REVIEW`
- Revision source: `IMPORT`
- Review disposition: `LEGACY_PUBLIC_REAPPROVAL_REQUIRED`
- Legal reapproval required: `true`
- Legacy serving mode: `PRESERVE_LEGACY_PUBLIC_UNTIL_REAPPROVED`
- Approval record proposed: `0`
- Publication record proposed: `0`

Legacy public serving bridge publication gate'i bypass etmez. Yalniz mevcut public gorunurlugu avukat reapproval tamamlanana kadar kesmemek icin gecici uyumluluk stratejisidir.

## Batch ve Idempotency Plani

Gelecek write fazinda batch size `10` olmalidir. Her batch transaction siniri icinde item, initial revision ve typed target link birlikte yazilmali; approval ve publication olusturulmamalidir.

Write fazi icin zorunlu kapilar:

- Manifest checksum exact match
- Project fingerprint exact match
- Applied migration count exact match
- Source snapshot fingerprint exact match
- Entry bazinda source state fingerprint exact match
- Editorial tablolar beklenen durumda
- Target hala linklenmemis
- Initial revision number `1`
- Revision source `IMPORT`
- Approval/publication yasak
- Audit yalniz gercek write fazinda

Kaynak kayit manifestten sonra degisirse ilgili entry stale kabul edilir ve batch rollback edilmelidir. Varsayilan guvenli tercih transaction per batch ve stale/blocker durumunda batch rollback'tir.

## Rollback Plani

Bu fazda DB write yoktur. Gelecek write fazindan once taze staging dump alinmali, checksum dogrulanmali ve batch oncesi row-count/fingerprint tekrar okunmalidir. Backfill additive oldugu icin ilk rollback secenegi uygulama tarafinda dual-read/legacy serving'e donustur; destructive delete veya restore icin ayrica acik kullanici onayi gerekir.

## Testler

Eklenen komutlar:

- `npm run test:editorial:backfill-manifest`
- `npm run test:staging:editorial:backfill-manifest`

Staging komutu yalniz `EDITORIAL_STAGING_BACKFILL_MANIFEST_APPROVED=true` process env'iyle calisir. Write onay flag'lerinden biri true ise staging baglantisi kurulmadan fail-closed durur.

Pre/post snapshot degismezligi passed: migration state, editorial row count, legacy aggregate fingerprint, user count, super admin count, AuditLog count, sitemap baseline, ACL/RLS/default ACL fingerprint ayni kaldi. Real staging write sayisi `0`.

## Sonraki Onay

Gercek backfill write fazi hala blokludur. Bir sonraki write fazi icin ayrica acik kullanici onayi, backfill oncesi taze rollback dump ve checksum, batch transaction plani ve avukat reapproval merkezi hazirligi gerekir.

## Faz 7A-1B-4B-1 Disposable Executor Sonucu

Bu manifesti tuketen deterministic executor yalniz disposable PostgreSQL 17 restore kopyasinda kabul edildi. Source snapshot fingerprint exact match olmadan executor calismaz; entry state fingerprint stale ise fail-closed davranir.

Kabul sonucu:

| Alan | Sonuc |
| --- | --- |
| Batch size / count | `10 / 7` |
| Created item / revision / target link | `68 / 68 / 68` |
| Approval / publication | `0 / 0` |
| Audit event | `68` |
| Status | `IN_REVIEW=68` |
| Revision source | `IMPORT=68` |
| Full replay | `already-applied=68`, new write `0` |
| Partial resume | `20 + 48`, final exact |
| Concurrency | duplicate yok, final exact |
| Post-backfill dump/restore | `pass` |

Bu sonuc gercek staging write yapildigi anlamina gelmez. Real staging backfill icin taze rollback dump ve ayrica acik write onayi gerekir.

## Faz 7A-1B-4B-2 Manifest Kullanimi

Bu manifest gercek staging rollout'ta exact checksum ve source snapshot kapisi olarak kullanildi. Entry count `68`, batch count `7` ve all-entry state fingerprint dogrulamalari gecmeden staging write baslamadi.

Rollout sonucu manifest replay'i no-op verdi: `created=0`, `alreadyApplied=68`. Manifest hala raw ID, title, slug, URL, body, e-posta veya credential tasimaz.
