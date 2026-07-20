# Gercek Staging Pilot Revision Analizi

Faz 7A-1C-2B-1 kapsaminda yalniz `rasit-sengun-staging` Supabase PostgreSQL 17 hedefinde salt okunur pilot revision analizi yapildi. Kullanici onayi envanter okuma, deterministik aday secimi ve offline manifest hazirlamayla sinirlidir. Gercek staging revision, status, AuditLog, approval, publication veya legacy content write yapilmadi.

## Guvenlik Kapisi

- Branch: `staging`
- Baslangic HEAD: `b3d413c`
- Project fingerprint: `d895b635c25f`
- Runtime onayi: `EDITORIAL_STAGING_PILOT_REVISION_ANALYSIS_APPROVED=true`
- Mutation onaylari: yok
- Transaction: repeatable-read ve read-only
- PostgreSQL major: `17`
- Applied / failed / pending migration: `6 / 0 / 0`
- Editorial baseline: `68 / 68 / 68 / 0 / 0`
- IN_REVIEW: `68`
- RLS / policy: `5 / 0`
- PUBLIC/anon/authenticated table ve sequence privilege: `0`
- Out-of-scope default ACL warning: `96`, degismedi

## Aday Secimi

Tum `68` item ayni tutarli snapshot icinde process memory'de analiz edildi. Siralama; quality gap, uniqueness gap, structure, source adequacy, legal risk manageability, SEO opportunity, representative value ve revision feasibility bilesenlerini kullanir. Tie-break toplam skor, sabit family sirasi ve source identity fingerprint ile deterministiktir.

Toplam `5` aday secildi ve `5` family temsil edildi:

| Family | Aday |
| --- | ---: |
| SERVICE_AREA | 1 |
| ARTICLE | 1 |
| PROGRAMMATIC_LANDING | 1 |
| FAQ | 1 |
| GLOSSARY_TERM | 1 |

Primary pilot, raw title/slug/ID aciklanmadan, exact current revision ve target butunlugu, legacy serving korunumu, source adequacy ve yonetilebilir hukuki risk kapilarina gore secildi. Primary source adequacy `SUFFICIENT`, hukuki risk `MEDIUM`, mevcut content/uniqueness score bandi `MEDIUM / MEDIUM` ve mevcut sayisal skorlar `84 / 82` olarak aggregate raporlandi.

## Offline Revision 2 Plani

Manifestteki primary payload gercek DB revision kaydi degildir. Sonraki acik onayli rollout icin exact ve checksum'lu taslaktir.

- Proposed action: `REQUEST_CHANGES_THEN_CREATE_REVISION`
- Proposed revision: `2`
- Proposed source: `HUMAN`
- Proposed final status: `IN_REVIEW`
- Content score: `null`
- Uniqueness score: `null`
- Quality evaluation: `PENDING_REMEASUREMENT`
- Quality target: `95-100`
- Uniqueness target: `90-100`
- Lawyer approval: zorunlu
- Approval/publication creation: yok
- Legacy serving, slug, sitemap ve public route: degismez

Taslak yalniz mevcut target snapshot'i, target icindeki structured process/document/FAQ/local evidence ve eslesen kullanilabilir knowledge reference fingerprintlerini kullanir. Yeni kanun maddesi, karar numarasi, kesin sure veya sonuc iddiasi uretilmez. Kritik kaynak yetersizliginde aday `SOURCE_AUGMENTATION_REQUIRED` veya `LAWYER_VERIFICATION_REQUIRED` ile bloke edilir.

## Diff ve Blueprint

Primary icin preserve/rewrite/add/remove section planlari, heading degisiklikleri, legal clarifications, source additions, SEO/internal link degisiklikleri, risk disclosure ve lawyer verification listesi hazirdir. Diger `4` aday icin secim nedeni, mevcut eksik, korunacak/yeniden yazilacak bolum, kaynak ihtiyaci, hukuki risk, heading yapisi, depth araligi ve hedef kalite/ozgunluk bandini iceren revision blueprint hazirdir.

## Provisional Kalite

Offline kuralli degerlendirme `PROVISIONAL_LOCAL_EVALUATION` olarak etiketlendi. Primary draft provisional content quality sonucu `93`, provisional uniqueness risk sonucu `LOW` oldu. Bu degerler gercek DB skoru, avukat onayi veya publication gate karari degildir. Skorlar `100` degerine zorlanmadi; source coverage ve lawyer verification gereksinimi sonuc uzerinde etkili kalir.

## Manifest

- Real manifest: `var/editorial-pilot-revision-manifest-v1.json`
- Checksum file: `var/editorial-pilot-revision-manifest-v1.sha256`
- SHA-256: `ee78931a2eede13b1d328c75494a278031a84de0334a44359c222ef135de37b3`
- Byte size: `32578`
- Git-ignore: `pass`
- Determinism: iki calistirmada ayni candidate order, primary, source snapshot ve canonical checksum
- Raw DB ID / user ID / e-posta / credential: yok
- External AI/provider call: `0`

Gercek title, slug, URL ve proposed body source control'e eklenmedi. Source-controlled tek manifest ornegi tamamen sentetiktir: `docs/examples/editorial-pilot-revision-manifest.example.json`.

## Pre/Post Degismezlik

Applied/failed/pending migration, editorial count, IN_REVIEW count, AuditLog count, legacy row/content fingerprint, sitemap/index fingerprint, RLS/policy fingerprint, privilege fingerprint ve default ACL warning sayisi analiz oncesi/sonrasi aynidir.

- Real staging write: `0`
- Revision count: `68`
- AuditLog: degismedi
- Approval: `0`
- Publication: `0`
- Status: `68 IN_REVIEW`, degismedi

## Sonraki Gate

Gercek staging uzerinde `CHANGES_REQUESTED + HUMAN Revision 2` rollout halen blocked durumdadir. Sonraki write fazi icin ayri acik kullanici onayi, exact manifest checksum dogrulamasi, optimistic concurrency tripwire ve islemden hemen once taze rollback dump gerekir. Approval, publication, AI generation ve production rollout bu onayin disindadir.

## Rollout Tamamlama Notu

Faz 7A-1C-2B-2 icin ayri acik onay verildi ve primary exact payload gercek staging'de basariyla uygulandi. Final Revision `2/HUMAN`, status `IN_REVIEW`, score `null/null`, quality `PENDING_REMEASUREMENT`; approval/publication `0/0` ve replay no-op olarak dogrulandi. Ayrintili kabul: `docs/68-gercek-staging-pilot-human-revision-rollout.md`.

## Komutlar

- `npm run test:editorial:pilot-revision-manifest`
- `EDITORIAL_STAGING_PILOT_REVISION_ANALYSIS_APPROVED=true npm run test:staging:editorial:pilot-revision-analysis`
