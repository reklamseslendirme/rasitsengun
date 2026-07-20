# Avukat Icerik Onay Merkezi Read-Only Foundation

Faz 7A-1C-1 kapsaminda Avukat Icerik Onay Merkezi yalniz okuma temeli hazirlandi. Bu faz approval, publication, revision creation, AI content generation, legacy status/index degisikligi veya production rollout icermez.

## Kapsam

- Canonical route: `/admin/icerik-onay-merkezi`
- Detay route: `/admin/icerik-onay-merkezi/[itemId]`
- Liste, filtre, siralama, sayfalama, kalite bandi, kaynak durumu, legacy public serving durumu ve publication gate ozeti read-only gorunur.
- Detay sayfasi mevcut revision icerigini admin UI icinde plain text olarak gosterir; `dangerouslySetInnerHTML` kullanmaz.
- Liste sorgusu body content secmez; full content yalniz detay sorgusunda okunur.

## RBAC

| Rol | Davranis |
| --- | --- |
| `SUPER_ADMIN` | Read-only liste ve detay gorur |
| `ADMIN` | Read-only liste ve detay gorur |
| `LAWYER` | Read-only liste ve detay gorur |
| `EDITOR` | Read-only liste ve detay gorur |
| `ASSISTANT` | Erisim reddedilir |
| `CLIENT` | Erisim reddedilir |

Bu fazda yeni mutation action, API route, POST/PATCH/DELETE handler veya audit write eklenmedi.

## Staging Kabul Sonucu

Gercek `rasit-sengun-staging` Supabase PostgreSQL 17 uzerinde yalniz salt-okunur kabul calisti.

| Kontrol | Sonuc |
| --- | --- |
| Project fingerprint | matched |
| PostgreSQL major | `17` |
| EditorialItem / Revision / TargetLink | `68 / 68 / 68` |
| EditorialApproval / EditorialPublication | `0 / 0` |
| Workflow status | `IN_REVIEW=68` |
| Family distribution | `ARTICLE=3`, `FAQ=4`, `GLOSSARY_TERM=6`, `PROGRAMMATIC_LANDING=3`, `SERVICE_AREA=52` |
| Pagination | `4` page, `68` read item, duplicate `0` |
| Publication ready | `0` |
| Legal reapproval required | `68` |
| Source missing | `0` |
| Metadata immutability | pre/post unchanged |
| Staging writes | `0` |

Staging test output raw ID, title, slug, body, email, database URL, host veya project-ref'in tamamini yazdirmaz.

## Kalan Blokajlar

- Insan revision ve duzeltme talebi foundation'i sonraki Faz 7A-1C-2A ile yalniz disposable PostgreSQL uzerinde dogrulandi; gercek staging mutation halen ayrica acik onay ister.
- Avukat approval creation ayrica acik onay ve mutation fazi ister.
- Publication creation ve legacy public serving switch ayrica acik onay ister.
- AI revision generation ve kalite iyilestirme pipeline'i bu fazda yoktur.
- Production editorial rollout icin production backup/PITR, migration/backfill onayi ve restore kaniti gerekir.

## Komutlar

- `npm run test:editorial:review-center`
- `npm run test:staging:editorial:review-center`
- `npm run test:editorial:revision-workflow`
- `npm run test:editorial:revision-workflow:postgres`

Staging komutu yalniz `EDITORIAL_STAGING_REVIEW_CENTER_READ_APPROVED=true` ile calisir ve forbidden write approval flag'leri aciksa fail-closed davranir.

## Pilot Revision Analizi

Faz 7A-1C-2B-1 ile queue'daki `68` IN_REVIEW item, UI mutation'i acilmadan ve gercek staging write yapilmadan analiz edildi. `5` family'den `5` aday secildi; primary icin source-sufficient, medium-risk exact offline Revision 2 payload'i ve diger `4` aday icin blueprint hazirlandi. Manifest ignored `var/` altindadir; read-only merkezde revision/status/approval/publication degismedi.

Yeni komutlar:

- `npm run test:editorial:pilot-revision-manifest`
- `EDITORIAL_STAGING_PILOT_REVISION_ANALYSIS_APPROVED=true npm run test:staging:editorial:pilot-revision-analysis`

Bu kabul gercek staging changes-request veya HUMAN revision write izni degildir.

## Primary HUMAN Revision Sonrasi Read Kabul

Faz 7A-1C-2B-2 sonrasinda Review Center read-only kabul yeniden calistirildi:

- Item `68`, revision `69`, target `68`
- Revision distribution: `67 x revision 1`, `1 x revision 2`
- Primary source: `HUMAN`
- Primary quality/uniqueness: `Yeniden Ölçüm Gerekli`
- Approval/publication: `0/0`
- Publication-ready: `0`
- Legal reapproval required: `68`
- Read acceptance write: `0`

Source summary, manifestteki `sourceReferenceFingerprints` alanini guvenli kaynak kaniti olarak tanir. Raw body veya identifier liste sorgusuna eklenmez.
