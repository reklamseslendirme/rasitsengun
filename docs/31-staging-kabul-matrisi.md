# Staging Kabul Matrisi

## Rate Limit Kabul Ekleri

- `npm run test:rate-limit`
- `npm run test:rate-limit:integration`
- `npm run test:rate-limit:upstash`
- `npm run test:staging:rate-limit:preflight`
- `npm run test:staging:rate-limit:acceptance`
- `npm run ops:rate-limit:check`

Upstash adapter'ı hem 53 kontrollü offline testle hem de onaylı gerçek staging kaynağında doğrulandı. REST/TLS PING, writable token, atomik counter/TTL, limit denial, 15 kontrollü paralel istek, subject/policy/run izolasyonu, HMAC privacy, auth failure, kontrollü timeout ve exact cleanup geçti. Remote quota tüketilmedi; quota/malformed response ayrımı offline testte kaldı. Cleanup kalan key sayısı 0'dır.

## Private Storage Kabul Ekleri

## Editoryal Workflow Kabul Ekleri

- `npm run test:editorial-workflow`

Test canonical transition matrisi, AI publish yasağı, mevcut rol yetenekleri, güncel revision onayı, 70/60 eşikleri, kaynak/risk/SEO blokajları, noindex/sitemap ve lawyer view redaction sözleşmelerini DB/network olmadan doğrular. Faz 7A-1A staging DB yazımı veya migration içermez.

- `npm run test:storage:acceptance`
- `npm run test:staging:storage:preflight`
- `npm run test:staging:storage:acceptance`
- `npm run ops:storage:check`

Cloudflare R2 EU staging bucket üzerinde private access, runtime least-privilege, DELETE, app proxy download, compensation, reconciliation, outage ve no-public-URL davranışı doğrulandı. Anonymous `400 InvalidArgument`, non-2xx/no-data ve redirectsiz provider-specific deny olarak kabul edilir.

Bu matris staging ortami hazir oldugunda calistirilacak kabul testlerini tanimlar. Faz 6C-1 kapsaminda bu testler remote ortama baglanmadan sadece planlandi.

## Database

| Kontrol | Beklenen |
| --- | --- |
| Disposable kabul | Faz 6C-2A-1A'da local Docker PostgreSQL + pgvector kabul komutu tamamen gecmis olmalidir. |
| Migration deploy | 4 PostgreSQL migration temiz staging DB'ye uygulanir. |
| Ikinci deploy no-op | Ayni migration komutu ikinci kez degisiklik yapmadan biter. |
| Seed | Demo veri olmadan yalniz guvenli admin/site ayarlari kurulur. |
| Connection pooling | Runtime pooled `DATABASE_URL`, migration direct `DIRECT_URL` kullanir. |
| Transaction | Lead, appointment, case, task ve upload compensation akislari atomik kalir. |
| Backup | Migration oncesi backup/PITR noktasi alinabilir. |
| Restore rehearsal | Disposable/staging hedefte restore provalanir. |

## Storage

| Kontrol | Beklenen |
| --- | --- |
| Upload | MIME/signature ve boyut limitleriyle kabul edilen dosya yuklenir. |
| Download | Yetkili kullanici download route/proxy veya signed URL ile erisir. |
| Yetkisiz erisim | Baska client veya anonim erisim reddedilir. |
| Delete compensation | DB metadata hatasinda object cleanup denenir ve auditlenir. |
| Private bucket | Public object URL dogrudan belge acmaz. |
| Orphan reconciliation | Metadata/object farklari raporlanir; otomatik silme yoktur. |

## Mail

| Kontrol | Beklenen |
| --- | --- |
| Allowlisted gonderim | Sadece test allowlist adreslerine mail gider. |
| SPF/DKIM/DMARC | From domain kayitlari dogrulanir. |
| Timeout/retry | Provider timeout'u failed/retry metadata'sina duser. |
| Duplicate protection | `sent` event tekrar calisinca ikinci mail gitmez. |
| Delivery visibility | Message ID ve provider sonucu hassas icerik olmadan izlenir. |

## Auth

| Kontrol | Beklenen |
| --- | --- |
| Admin/Lawyer/Client | Her rol kendi route ve veri kapsaminda kalir. |
| Logout | Cookie silinir ve korumali route giris ister. |
| Secure cookie | HTTPS altinda secure/httpOnly/sameSite calisir. |
| Role refresh | Rol degisimi sonraki request'te DB'den yansir. |
| Rate limiting | Login ve public form limitleri IP/user temelli isler. |

## Is Akislari

| Akis | Beklenen |
| --- | --- |
| Lead | Duplicate azaltma, audit ve mail event olusur. |
| Client | Client ownership ve panel izolasyonu korunur. |
| Case | Case number ve atama kontrolleri calisir. |
| Document | Upload, metadata, download ve compensation dogrulanir. |
| Appointment | Slot cakismasi ve status gecisleri korunur. |
| Task | Geciken/tamamlanan durumlari dashboard'u besler. |
| Hearing | Yaklasan durusmalar dogru siralanir. |
| Notification | Client yalniz kendi bildirimlerini gorur. |

## Public

| Kontrol | Beklenen |
| --- | --- |
| Forms | Iletisim, randevu ve on gorusme validation/success verir. |
| SEO | Title, description, canonical ve schema staging URL ile tutarlidir. |
| Sitemap/robots | Noindex sayfalar sitemap disinda kalir. |
| Mobile | Header, CTA bar, formlar ve hesaplama araclari iPhone'da tasmaz. |
| Placeholder | Public rotalarda mock/demo/placeholder gorunmez. |

## AI/RAG

| Kontrol | Beklenen |
| --- | --- |
| Provider kapali fallback | Kaynak/provider yoksa guvenli insan yonlendirmesi yapar. |
| Provider acik test | Yalniz staging key ve sinirli test promptlariyla calisir. |
| Kaynakli cevap | Cevap yalniz getirilen kaynak baglami ile uretilir. |
| Secret redaction | API key, vector, SQL veya raw provider request loglanmaz. |
| Lexical davranis | Embedding kapaliyken mevcut lexical baseline korunur. |
| Hybrid shadow | Opsiyonelse kullanici cevabini degistirmeden metadata uretir. |

## Kabul Kriteri

Staging kabul icin tum P0 kontroller gecmeli, P1 eksikler owner ve tarih ile kayit altina alinmalidir. KVKK/onay bekleyen maddeler tamamlanmadan production acilmaz.

Disposable kabul komutu:

```bash
npm run test:postgres:acceptance
```

Bu komut gercek staging yerine local disposable PostgreSQL kullanir ve staging remote migration onayinin yerine gecmez.

## Faz 6C-2A-2B Gercek Staging Sonucu

| Kontrol | Sonuc |
| --- | --- |
| Kimlik kilidi | Supabase staging project ref/database eslesti; production sinyali yok |
| Vector | `0.8.2`, `extensions` schema, unqualified type resolution gecti |
| Migration | `4/4`, failed `0` |
| Ikinci deploy | No-op |
| Drift | Yok |
| Seed | `52` hizmet alani, `81` sehir, reserved `.test`, demo/is verisi `0` |
| Workflow/concurrency | Transaction, duplicate, FK, unique, audit ve tek-client concurrency gecti |
| pgvector | Mock insert/read ve index kontrolu gecti; retrieval lexical |
| Backup/restore | Pre/post dump checksum + PG17 disposable restore + Prisma read gecti |
| Cleanup | Sentetik kayitlar ve mock embedding `0` |

Tekrar smoke komutu `npm run test:staging:postgres:acceptance` yalniz staging env onay kapilariyla calisir ve sentetik kayitlari `finally` cleanup ile siler.
# Faz 6C-2D-1 Ek Kabul Kontrolleri

Staging acildiginda mevcut matrisin yanina su kontroller eklenmelidir: security header varligi, CSP minimumlari, HSTS'in yalniz production'da uygulanmasi, staging robots `Disallow: /`, admin/panel/API noindex, private route `no-store`, health endpointlerinde secret sizintisi olmamasi, request ID format dogrulamasi, log redaksiyonu, production API hatasinin stack dondurmemesi ve private beta release gate blokajlarinin dogru raporlanmasi.

Manuel cihaz matrisi icin `docs/36-browser-mobil-kabul-matrisi.md` uygulanmadan staging kabul tamamlanmis sayilmaz.

# Faz 6C-2D-2 Ek Kabul Kontrolleri

Staging kabulunde `ops:observability:check` dry-run sonucu, alert rule sayisi, readiness observability alanlari, admin sistem sagligi gozlemlenebilirlik blogu, security event redaction ve provider yokken release gate'in monitoring'i `pass` gostermedigi dogrulanmalidir.
# Faz 6C-2C-1 Mailpit Disposable Kabul

Staging SMTP oncesi `test:mail:acceptance` calistirilir. Kabul; localhost-bound Mailpit, allowlisted TO/CC/BCC, allowlist disi bloklama, header injection reddi, text/HTML icerik, outage ve redakte observability eventlerini dogrular.

## Faz 7A-1B-1 Editoryal Migration Kapısı

| Kontrol | Durum | Kanıt |
| --- | --- | --- |
| Editoryal Prisma model foundation | `pass` | SQLite/PostgreSQL schema parity |
| Disposable SQLite migration | `pass` | Legacy fingerprint değişmedi, 25 kontrol |
| Disposable PostgreSQL migration | `pass` | No-op, drift zero, 25 kontrol |
| PostgreSQL dump/restore | `pass` | Restore sonrası composite FK/CHECK ve Prisma query |
| Gerçek staging editoryal migration | `blocked` | Bu fazda remote write yasak |
| Gerçek staging backfill/reapproval | `blocked` | Planner ve açık onay henüz yok |
| Persistence service ve avukat onay merkezi DB entegrasyonu | `blocked` | Faz 7A-1B-2 |

Bu satırlar mevcut staging PostgreSQL genel kabulünü geri almaz; yalnız yeni editoryal migration'ın gerçek staging hedefinde henüz uygulanmadığını belirtir.

## Faz 7A-1B-2 Editoryal Service Kapisi

| Kontrol | Durum | Not |
| --- | --- | --- |
| Transaction persistence service | `pass` | SQLite/PostgreSQL disposable kabul gecti |
| Append-only revision ve optimistic concurrency | `pass` | Service ve provider kabul testlerinde dogrulandi |
| Approval/publish persistence gate entegrasyonu | `pass` | Publication gate blocked ise DB write yapilmaz |
| Dry-run backfill planner | `pass` | Write yuzeyi yok; gercek staging uzerinde calistirilmadi |
| Gercek staging editoryal migration | `blocked` | Ayri onay ve backup/restore kaniti gerekir |
| Gercek staging dry-run backfill | `blocked` | Faz 7A-1B-3 preflight konusu |

## Faz 7A-1B-3A Editoryal Preflight Kapisi

| Kontrol | Durum | Kanit |
| --- | --- | --- |
| Gercek staging read-only editorial preflight | `pass` | Fingerprint matched, PostgreSQL 17, metadata immutable |
| Pending editorial migration kontrolu | `pass` | Applied `4`, pending migration present, staging editorial tables `0` |
| Pre-migration public-schema dump | `pass` | SHA-256 `248e361ad66ceb4c6937787b88bcaa9ecbeb696f75867d2a15ab8c0acfd3cd3f`, bytes `137362` |
| Disposable PostgreSQL 17 restore | `pass` | Legacy counts/fingerprint matched |
| Pending migration on restored copy | `pass` | Migration rows `4 -> 5`, editorial tables `5`, second deploy no-op, drift zero |
| Read-only planner | `pass` | INSERT/UPDATE/DELETE/DDL denied; `68` reapproval-required rows |
| Gercek staging editorial migration | `blocked` | Bu fazda remote write yasak |
| Gercek staging backfill write | `blocked` | Ayri migration/backfill onayi ve taze dump gerekir |

## Faz 7A-1B-3C-1 Editoryal Privilege Kapisi

| Kontrol | Durum | Kanit |
| --- | --- | --- |
| Gercek staging privilege read-only analysis | `pass` | Fingerprint matched, PostgreSQL 17, writes `0` |
| PUBLIC pseudo-role table privilege | `pass` | Effective table grants `0` |
| anon/authenticated table privilege matrix | `blocked` | 5 tablo x 7 privilege each role |
| RLS/policy protection | `blocked` | RLS `0/5`, policy `0/5` |
| Sequence privilege | `pass` | Bagimli sequence yok, privilege `0` |
| Schema CREATE | `pass` | PUBLIC/anon/authenticated CREATE `false` |
| Default ACL future risk | `blocked` | anon/authenticated future table/sequence/function grants |
| Metadata immutability | `pass` | ACL/RLS/default ACL/legacy fingerprints stable |
| Security hardening migration | `blocked` | Ayri acik onay gerekir |

## Faz 7A-1B-3C-2A Offline Editoryal Hardening Kapisi

| Kontrol | Durum | Kanit |
| --- | --- | --- |
| Hardening migration contract | `pass` | Scope, no legacy tables, no Prisma schema change, default ACL checks |
| Preserved rollback dump | `pass` | Gitignored source dump checksum/size unchanged |
| Disposable PG17 risk reproduction | `pass` | Persistence-only state: `anon=35`, `authenticated=35`, RLS `0/5` |
| Disposable PG17 hardening | `pass` | Table/sequence privileges `0`, RLS `5/5`, policy `0` |
| Default ACL hardening | `pass` | Future table/sequence/function risk `0` |
| Runtime owner access | `pass` | Editorial persistence smoke and transaction rollback passed |
| Second deploy and drift | `pass` | No-op and drift zero |
| Post-hardening dump/restore | `pass` | Restored copy preserves hardening and runtime smoke |
| Real staging hardening deploy | `blocked` | This phase intentionally made `0` real staging connections |
| Real staging backfill/reapproval | `blocked` | Separate approval required |

## Faz 7A-1B-3C-2B Gercek Staging Editoryal Hardening Kapisi

| Kontrol | Durum | Kanit |
| --- | --- | --- |
| Gercek staging hardening deploy | `pass` | Exact migration `20260718010000_harden_editorial_privileges` applied |
| Migration state | `pass` | Applied `6`, failed `0`, pending `0` |
| Editoryal table privileges | `pass` | `PUBLIC=0`, `anon=0`, `authenticated=0` |
| Editoryal sequence privileges | `pass` | `PUBLIC=0`, `anon=0`, `authenticated=0` |
| RLS deny-by-default | `pass` | RLS `5/5`, forced `0`, policy `0` |
| Second deploy | `pass` | No-op |
| Drift | `pass` | Zero |
| Disposable replay | `pass` | Pre-hardening dump restore, risk reproduction, hardening replay and post-restore smoke |
| Current-user public default ACL | `pass` | Future table/sequence/function risk `0` |
| Out-of-scope default ACL | `warning` | `96` grants outside exact editorial migration scope |
| Real staging backfill/reapproval | `blocked` | Separate approval required |
| Production editorial migration | `blocked` | Separate production backup/PITR and rollout approval required |

## Faz 7A-1B-4A Gercek Staging Backfill Manifest Kapisi

| Kontrol | Durum | Kanit |
| --- | --- | --- |
| Read-only staging legacy inventory | `pass` | Fingerprint matched, PostgreSQL 17, writes `0` |
| Public candidate count | `pass` | Toplam `68` |
| Model public counts | `pass` | `3 / 52 / 3 / 4 / 6 / 0` |
| Editorial tables empty | `pass` | `5` tablo, row `0` |
| Deterministic manifest | `pass` | Same snapshot same checksum |
| Sanitized manifest | `pass` | Raw ID/title/slug/URL/body/email/user ID yok |
| Batch plan | `pass` | Batch size `10`, batch count `7` |
| Approval/publication proposal | `pass` | `0 / 0` |
| Pre/post metadata immutability | `pass` | Migration, legacy, audit, ACL/RLS/default ACL stable |
| Manifest file staging | `pass` | `var/` Git-ignore kapsaminda |
| Backfill write | `blocked` | Ayri acik write onayi ve taze dump gerekir |

## Faz 7A-1B-4B-1 Disposable Backfill Executor Kapisi

| Kontrol | Durum | Kanit |
| --- | --- | --- |
| Executor contract | `pass` | Manifest checksum, source snapshot, no approval/publication, no raw data logging |
| Disposable PG17 restore baseline | `pass` | Source dump checksum/size korundu, applied migration `4`, public candidates `68` |
| Disposable migration apply | `pass` | Applied migration `6`, editorial tables `5`, rows `0` |
| Security baseline | `pass` | RLS `5/5`, policy `0`, PUBLIC/anon/authenticated privilege `0` |
| Full executor apply | `pass` | Item/revision/target/audit `68`, approval/publication `0` |
| Full replay | `pass` | New write `0`, already-applied `68` |
| Partial resume | `pass` | First `20`, resumed `48`, final counts exact |
| Rollback gates | `pass` | Audit failure and injected batch failure partial write birakmadi |
| Concurrency | `pass` | Duplicate item yok, final counts exact |
| Post-backfill dump/restore | `pass` | Restored copy replay no-op |
| Real staging backfill write | `blocked` | Ayrica acik write onayi ve taze rollback dump gerekir |

## Faz 7A-1B-4B-2 Gercek Staging Backfill Kapisi

| Kontrol | Durum | Kanit |
| --- | --- | --- |
| Target identity | `pass` | Staging fingerprint matched, PostgreSQL `17` |
| Fresh rollback dump | `pass` | SHA-256 `6f31a0eeae1c708f5fab84f27c688f54a1b353f6f13744827b07a97a28ce0133`, bytes `376934` |
| Disposable restore/executor | `pass` | Fresh dump restore, exact manifest apply and replay |
| Real staging batch rollout | `pass` | 7 batch, `68` created, `0` blocked |
| Final editorial counts | `pass` | Item/revision/target `68`, approval/publication `0` |
| Replay | `pass` | `created=0`, `alreadyApplied=68` |
| Legacy immutability | `pass` | Row/content/score/sitemap/public serving baseline stable |
| Security baseline | `pass` | RLS/privilege/default ACL warning stable |
| Post-backfill dump/restore | `pass` | SHA-256 `da13c9419b181bc88c76e78996cf2c3369f019844917d2327e5b4a2ff196973f`, bytes `396764` |
| Approval/publication | `blocked` | Ayri avukat onayi ve publication fazi gerekir |

## Faz 7A-1C-1 Avukat Icerik Onay Merkezi Read-Only Kapisi

| Kontrol | Durum | Kanit |
| --- | --- | --- |
| Admin route | `pass` | `/admin/icerik-onay-merkezi` ve detay route eklendi |
| RBAC | `pass` | `SUPER_ADMIN`, `ADMIN`, `LAWYER`, `EDITOR` read-only; `ASSISTANT` ve `CLIENT` reddedilir |
| No mutation surface | `pass` | Action/API POST/PATCH/DELETE veya approval/publication write yok |
| List query | `pass` | Body content secmez; filtre/siralama/sayfalama allowlist |
| Detail query | `pass` | Current revision ve history read-only; content plain text render |
| Real staging read | `pass` | `68` item, pagination duplicate `0`, family/status distribution matched |
| Publication readiness | `pass` | Approval/publication `0`; publication-ready `0` |
| Metadata immutability | `pass` | Pre/post snapshot unchanged, writes `0` |
| Approval/publication mutation | `blocked` | Ayri acik onay ve mutation fazi gerekir |

## Faz 7A-1C-2A Revision Workflow Foundation Kapisi

| Kontrol | Durum | Kanit |
| --- | --- | --- |
| Contract test | `pass` | Feature gate, RBAC, CSRF/origin, idempotency ve no approval/publication |
| Disposable PG17 baseline | `pass` | Backfill sonrasi `68/68/68/0/0` |
| Duzeltme talebi | `pass` | `IN_REVIEW -> CHANGES_REQUESTED`, revision sayisi degismedi |
| HUMAN revision | `pass` | Append-only revision `2`, skorlar pending/null |
| Mutation sonrasi counts | `pass` | `68/69/68/0/0`, approval/publication `0` |
| Concurrency | `pass` | Tek revision/tek transition, duplicate yok |
| Dump/restore | `pass` | Mutation sonrasi restore ve RLS/privilege kontrolu gecti |
| Real staging mutation | `blocked` | Feature gate production/staging/remote Supabase icin fail-closed |
| Approval/publication | `blocked` | Ayrica avukat onay ve yayin fazi gerekir |

## Faz 7A-1C-2B-1 Pilot Revision Manifest Kapisi

| Kontrol | Durum | Kanit |
| --- | --- | --- |
| Runtime read-only approval | `pass` | Yalniz `EDITORIAL_STAGING_PILOT_REVISION_ANALYSIS_APPROVED=true` |
| Mutation approval guard | `pass` | Revision/status/audit/approval/publication write flag'leri absent |
| Staging identity | `pass` | Fingerprint matched, PostgreSQL 17, migration `6/0/0` |
| Editorial baseline | `pass` | `68/68/68/0/0`, IN_REVIEW `68` |
| Snapshot | `pass` | Repeatable-read ve transaction read-only dogrulandi |
| Candidate selection | `pass` | `5` aday, `5` family, deterministik order |
| Primary source/risk | `pass` | Source `SUFFICIENT`, legal risk `MEDIUM` |
| Exact payload | `pass` | Revision `2`, source `HUMAN`, final `IN_REVIEW` |
| Score state | `pass` | `contentScore=null`, `uniquenessScore=null`, `PENDING_REMEASUREMENT` |
| Provisional evaluation | `pass` | Quality `93`, uniqueness risk `LOW`, lawyer review required |
| Diff/blueprint | `pass` | Primary exact diff ve diger `4` aday blueprint hazir |
| Manifest | `pass` | SHA-256 `ee78931a2eede13b1d328c75494a278031a84de0334a44359c222ef135de37b3`, bytes `32578`, ignored |
| Sanitization | `pass` | Raw ID, e-posta, credential ve unsafe markup yok |
| Pre/post immutability | `pass` | Migration/editorial/audit/legacy/sitemap/security fingerprint unchanged |
| Real staging writes | `0` | Revision/status/AuditLog/approval/publication degismedi |
| Pilot mutation | `blocked` | Ayri acik onay ve taze rollback dump gerekir |

## Faz 7A-1C-2B-2 Pilot HUMAN Revision Rollout Kapisi

| Kontrol | Durum | Kanit |
| --- | --- | --- |
| Exact approval/manifest | `pass` | SHA-256 `ee78931a2eede13b1d328c75494a278031a84de0334a44359c222ef135de37b3`, bytes `32578` |
| Actor resolution | `pass` | Tek active authorized corporate actor fingerprint `3dc1104408de6749` |
| Pre-write dump | `pass` | SHA-256 `f28e96ad8935915bb1424a89a07fa7eb4ed929ca77e467890548f21823f24d64`, bytes `396764`, retained |
| Disposable restore | `pass` | PostgreSQL 17, baseline `68/68/68/0/0` |
| Failure injection | `pass` | Transition/audit/revision/update/final invariant rollback |
| Concurrency/idempotency | `pass` | Tek Revision 2, different payload conflict, replay no-op |
| Staging transaction | `pass` | Serializable, atomic changes-request + HUMAN revision + resubmit |
| Final counts | `pass` | `68/69/68/0/0`, AuditLog `75` |
| Final status | `pass` | IN_REVIEW `68`, CHANGES_REQUESTED `0` |
| Revision state | `pass` | Revision `2/HUMAN`, score `null/null`, `PENDING_REMEASUREMENT` |
| Revision 1 / other 67 | `pass` | Aggregate fingerprints unchanged |
| Legacy/public serving | `pass` | Content/status/slug/publishedAt/score/sitemap unchanged |
| Approval/publication | `0/0` | No mutation path added |
| Security | `pass` | RLS `5/5`, policies `0`, public API privileges `0`, staging default ACL warnings `96` |
| Post-write dump/restore | `pass` | SHA-256 `a375dc689595116a190e80ecab13cdcb7e11b501e2fe7abda44f6d68ee32c4ab`, bytes `399407` |
| Next revision/approval/publication | `blocked` | Separate explicit approval required |
