# Roadmap

## 1. Amaç
LegalOS dönüşümünü kontrollü fazlara ayırmak ve tamamlanan teknik temeller ile sıradaki production risklerini net tutmak.

## 2. Mevcut Durum
Geniş MVP/Beta adayı bir platform vardır. Public site, admin paneli, CRM, müvekkil paneli, SEO, programmatic SEO, AI içerik akışı, hesaplama araçları, presentation mode, storage provider abstraction, mail provider abstraction, OpenAI ayar altyapısı, Hukuk Bilgi Merkezi, provider-backed kaynaklı AI asistan RAG akışı, lexical RAG kalite baseline'ı ve hybrid semantic retrieval foundation mevcuttur.

Hybrid foundation; embedding provider sözleşmesi, vector yardımcıları, hybrid lexical-semantic ranker, diversity katmanı, sentetik semantic test adaptörü ve pgvector tasarım belgesinden oluşur. Supabase staging pgvector migration tamamlanmıştır; production retrieval hâlâ lexical varsayılanla çalışır ve gerçek embedding backfill yapılmamıştır.

Canlıya çıkış için gerçek KVKK/metin onayları, production PostgreSQL doğrulaması, production storage bucket konfigürasyonu, SMTP/WhatsApp gibi provider bilgileri, OpenAI production provider doğrulaması, monitoring ve kapsamlı smoke/E2E kontrolleri gerekir. Cloudflare R2 EU staging private bucket kabulü tamamlanmıştır.

## 3. Hedef Mimari
Roadmap, önce güvenli ve doğrulanmış tek-avukat production çıkışını, sonra AI/RAG/SEO intelligence ve uzun vadede SaaS/çoklu ofis potansiyelini hedefler.

## 4. Ana Modüller
- FAZ 1: Blueprint ve dokümantasyon. Tamamlandı, belgeler güncellenerek sürdürülür.
- FAZ 2: İçerik ve avukat gerçek bilgileri. Temel bilgiler işlendi; hukukçu onaylı KVKK ve bazı public içerik kontrolleri gerekir.
- FAZ 3: Production staging. Supabase PostgreSQL migration/env kabulu tamamlandi; Vercel runtime, private provider ve browser kabulü gerekir.
- FAZ 4: Storage + Mail + WhatsApp. Storage provider altyapısı ve gerçek R2 staging kabulü hazır; production bucket, gerçek SMTP ve WhatsApp ayrı fazdır.
- FAZ 5: OpenAI + RAG + OCR. Staging pgvector migration dahil foundation hazır; gerçek embedding backfill, OCR ve production provider doğrulaması bekler.
- FAZ 6: SEO Intelligence + Knowledge Graph. Programmatic SEO ve bilgi merkezi temeli hazır; gerçek graph/semantic search aktivasyonu bekler.
- FAZ 7: Production launch. Production checklist, monitoring ve smoke doğrulaması gerekir.
- FAZ 8: SaaS/çoklu ofis potansiyeli. Ertelenmiş stratejik fazdır.

## 5. Veri Akışı
Fazlar ilerledikçe veri akışı public lead üretiminden CRM operasyonuna, oradan bilgi merkezi ve AI destekli ön değerlendirmeye genişler. Hukuk Bilgi Merkezi onaylı kaynaklar indekslenir; AI asistan yalnızca uygun aktif chunk'lardan kaynaklı provider cevabı üretir veya kaynak/provider güvenli değilse insan yönlendirmesi yapar.

RAG retrieval kalitesi sentetik fixture setiyle regression gate'e bağlanmıştır. Hybrid test komutu lexical ve sentetik semantic sonuçları yan yana raporlar; bu sonuç production embedding kalitesi garantisi değildir. Her faz, önce local/staging doğrulaması ve risk azaltımı ile tamamlanmalıdır.

## 6. Riskler
- Fazlar karışırsa mock/deterministik/sentetik özellikler production provider veya production semantic retrieval gibi algılanabilir.
- İçerik ve KVKK metinleri tamamlanmadan SEO ölçeklemek domain kalitesini zedeler.
- Gerçek OpenAI, embedding, OCR ve üçüncü taraf provider kullanımı KVKK, secret yönetimi, maliyet limiti ve loglama gerektirir.
- Production PostgreSQL migration ve storage bucket doğrulanmadan dosya/CRM operasyonu açılmamalıdır.
- Çoklu ofis/SaaS hedefi erken refactor baskısı yaratabilir.

## 7. Sonraki Adımlar
Sıradaki güvenli provider fazı gerçek staging SMTP kabulüdür. Production storage bucket/lifecycle/backup, gerçek embedding backfill, shadow gözlem planı, production içerik corpus'u, OpenAI provider doğrulaması ve KVKK onayı ayrı faz olarak kalır.

## 8. 2026-07-14 Durum Guncellemesi
pgvector semantic shadow storage fazinda PostgreSQL-only migration dosyasi, `KnowledgeChunkEmbedding` schema temsili, semantic store repository, shadow retrieval wrapper, deterministik content hash ve dry-run backfill planlayici hazirlandi. Local SQLite schema degismedi; production DB, Supabase, OpenAI embedding ve gercek backfill calistirilmadi.

Ardindan project-scoped disposable Docker PostgreSQL + pgvector ortaminda migration smoke testi tamamlandi. Bos veritabanina 4 PostgreSQL migration uygulandi, pgvector extension, `KnowledgeChunkEmbedding`, unique index, foreign key, exact cosine query, vector upsert ve ikinci migration deploy no-op davranisi dogrulandi. Test container ve volume temizlendi.

Siralama olarak bir sonraki guvenli faz, staging PostgreSQL uzerinde kontrollu pgvector migration rehearsal ve kucuk shadow evaluation planidir. Bu faz production disi/staging ortam gerektirir; production rollout, gercek embedding backfill ve hybrid active hala ayri onay ister.

## 9. Resumable Backfill Durum Güncellemesi

Local disposable pgvector üzerinde resumable mock-write backfill ve 34 soruluk shadow evaluation tamamlandı. Runner idempotency, stale versioning, retry, abort/resume, safe cursor ve rollback sözleşmelerine sahiptir. `provider_write` varsayılan kapalı, production retrieval `lexical` ve presentation mode semantic çağrısız kalır.

Sıradaki güvenli AI/RAG fazı staging readiness kararıdır: provider/model/dimension, maliyet limiti, staging PostgreSQL hedefi, production içerik corpus'u, shadow gözlem süresi ve rollback sorumlusu yazılı olarak onaylanmalıdır. Bu faz production migration veya gerçek provider çağrısı yapmadan planlama ve staging runbook hazırlığıyla başlayabilir.

## 10. Local Kabul ve Demo Kapanışı

FAZ 6A kapsamında public site, admin paneli ve müvekkil panelinin temel sunum rotaları local SQLite ve presentation mode ile deterministik smoke teste bağlandı. Mobil admin navigasyonu, admin ve müvekkil sunum rozetleri, tablo/yatay taşma davranışı, demo bildirim linkleri ve formülü doğrulanmamış hesaplama araçlarının yanıltıcı sonuç üretmesi küçük ve kapsamlı değişiklik olmadan düzeltildi.

Altı araç doğrulanmış uygulama formülüne sahiptir: kıdem tazminatı, ihbar tazminatı, miras payı, kira artışı, tebligat süre kontrolü ve icra itiraz süresi. Diğer araçlar hukuki/mevzuat formülü doğrulanana kadar bilgi ve yönlendirme aracı olarak kalır; sonuç kaydı üretmez.

Bu kapanış yalnız local demo kabulüdür. Sıradaki güvenli production fazı staging readiness ve provider doğrulamasıdır: PostgreSQL migration rehearsal, gerçek bucket/SMTP ayarları, KVKK ve içerik onayı, monitoring ve production smoke planı tamamlanmalıdır. Bu adım production DB'ye doğrudan geçiş veya semantic retrieval aktivasyonu anlamına gelmez.

## 11. Faz 6B-1 Yetkilendirme ve Veri İzolasyonu

Server-side session yeniden doğrulaması, merkezi client guard, müvekkil nesne sahipliği, LAWYER atanmış kayıt kapsamı, kullanıcı rol yükseltme sınırı, güvenli internal redirect ve guarded belge indirme akışları tamamlandı. Presentation mode production'da fail-closed ve localde salt okunur çalışır.

Güvenlik regression seti local SQLite üzerinde 29 auth/ownership ve 13 storage senaryosunu kapsar. Bu faz schema veya migration değiştirmedi. Sıradaki güvenli güvenlik fazı 6C'dir: private production bucket/signed URL, dağıtık rate limiting, malware taraması, audit/alert monitoring, MFA değerlendirmesi ve browser E2E saldırı senaryoları.

## Faz 6C-2D-3 Güncellemesi

Dağıtık rate-limit için provider-neutral altyapıya Upstash Redis adapter'ı eklendi. Resmî REST istemcisi, atomik Lua `INCR + EXPIRE + TTL`, timeout, hata kategorileri, HMAC key privacy ve 53 kontrollü offline test hazırdır. Frankfurt/eu-central-1 staging kaynağı oluşturulmuş olsa da URL/token projeye eklenmedi ve gerçek staging acceptance yapılmadı. Sıradaki adım yalnız onaylı staging env ile remote acceptance'tır.

## Faz 6C-2B-1 Güncellemesi

Private S3-compatible storage foundation disposable MinIO ve Cloudflare R2 EU staging private bucket üzerinde doğrulandı. Sıradaki storage adımı production bucket kimliği, ayrı credential, lifecycle/versioning ve backup/export kabulüdür.

## 12. Faz 6B-2 Kritik İş Akışları ve Veri Bütünlüğü

Lead -> client/appointment/case dönüşümleri transaction ve idempotent tekrar davranışıyla sağlamlaştırıldı. Public form duplicate azaltma, iletişim normalizasyonu, case/client ilişki kontrolü, randevu slot çakışması, görev/duruşma terminal durumları, kapalı case yazma engeli, notification ownership ve upload storage compensation eklendi.

Local SQLite üzerinde 55 senaryolu `test:critical-workflows` regression seti vardır. Schema ve migration değiştirilmedi. Sıradaki Faz 6B-3; backup/restore provası, sistem sağlığı, audit/alert izleme ve operasyonel kurtarma runbook'udur. Production rollout yine staging PostgreSQL ve gerçek private storage doğrulamasına bağlıdır.

## 13. Faz 6B-3 Local Operasyon Dayanıklılığı

Local SQLite için `VACUUM INTO` tabanlı snapshot, storage kopyası, SHA-256 manifest, verify ve disposable restore rehearsal akışı hazırlandı. Storage reconciliation ve retention yalnız raporlama yapar; gerçek cleanup veya aktif restore apply içermez.

Admin sistem sağlığı ekranı backup, rehearsal, reconciliation, audit/compensation ve provider durumlarını secret göstermeden özetler. Bu faz schema/migration değiştirmez. Faz 6C'ye production PostgreSQL/Supabase backup, private S3/R2 versiyonlama, gerçek alarm/monitoring, immutable audit ve onaylı restore apply runbook'u bırakılmıştır.

## 14. Faz 6B-4A Local Belge Path Onarım Hazırlığı

Manifest identifier doğrulaması `_prisma_migrations` gibi geçerli SQLite/Prisma tablo adlarını güvenli ASCII sözleşmesiyle kabul edecek şekilde düzeltildi. İlk `20260714T195416456Z` backup denemesi fail-closed `incomplete` kaldı; `20260714T200327775Z` backup'ı verify ve disposable restore provasıyla başarıyla kabul edildi.

9 belge metadata kaydının 3'ü sağlıklı, 6'sı fiziksel dosyası eksik/manual review durumundadır. Disposable path-repair provasında 0 kayıt güncellendi; aktif DB apply çalıştırılmadı. Eksik fiziksel dosyalar doğrulanmadan metadata dönüşümü yapılmayacaktır.

## 15. Faz 6B-4B Eksik Local Belgeler Remediation

Altı eksik fiziksel belge kaydı yalnız local upload ve doğrulanmış backup storage köklerinde arandı. Tamamı açık presentation/demo metadata olarak sınıflandırıldı; fiziksel dosya kurtarma adayı, business missing file veya unresolved kayıt bulunmadı.

Disposable restore kopyasında altı demo metadata kaldırma provası başarıyla tamamlandı ve reconciliation `6 -> 0` oldu. Aktif DB/storage değişmedi, aktif apply komutu yoktur. Sıradaki güvenli operasyon fazı, kullanıcı açık onayı olmadan gerçek veri temizliği değil; production staging/provider doğrulama ve Faz 6C güvenlik/monitoring hazırlığıdır.

## 16. Faz 6B-4C Aktif Local Demo Metadata Temizliği

Kullanıcının açık onayıyla, yalnız Faz 6B-4B'de doğrulanmış altı `PRESENTATION_DEMO_2026` demo metadata kaydı aktif local SQLite veritabanından transaction içinde kaldırıldı. Pre-apply backup `20260714T213553342Z` complete/verified durumdadır; restore rehearsal ve missing-document rehearsal başarılıdır.

Belge metadata sayısı `9 -> 3`, reconciliation `6 -> 0`, path problemi `6 -> 0` oldu. Fiziksel dosya silinmedi veya taşınmadı; storage checksum değişmedi. Bu kapanış local ürün temizliğidir, production DB/Supabase/S3/R2 geçişi değildir.

## 17. Faz 6C-1 Staging ve Production Readiness

Staging/production ortam topolojisi, env/secret sözleşmesi, fail-closed production readiness testi ve staging kabul matrisi hazırlandı. Bu faz production DB, Supabase, S3/R2, SMTP, OpenAI, Vercel, DNS, deploy veya push işlemi yapmaz; yalnız statik/config doğrulama ve dokümantasyon üretir.

Sıradaki güvenli faz 6C-2A'dır: staging PostgreSQL hazırlığı ve migration smoke. Bu faz staging credential, backup/PITR planı ve direct migration URL gerektirir; production rollout, gerçek storage/SMTP ve `hybrid_active` aktivasyonu ayrı onay bekler.

## 18. Faz 6C-2A-1A Disposable PostgreSQL Kabul Provası

Disposable `pgvector/pgvector:pg16` PostgreSQL üzerinde 4 migration sıfırdan uygulandı, ikinci deploy no-op doğrulandı, drift sıfırlandı, staging seed profili idempotent çalıştı, workflow smoke, pgvector insert/read, failure proof ve pg_dump/restore kabulü geçti.

İlk denemede `KnowledgeChunkEmbedding.updatedAt` DB default'u migration SQL'de olmasına rağmen PostgreSQL Prisma schema temsilinde yoktu. Yeni migration veya migration SQL değişikliği yapılmadan yalnız `prisma/postgresql/schema.prisma` hizalandı. Sıradaki güvenli adım 6C-2A-2 gerçek staging PostgreSQL smoke'tur; kullanıcıdan staging-only credential, backup/PITR durumu ve açık remote migration onayı gerekir.
# Faz 6C-2D-1 Internet Exposure ve Release Gate

Gercek staging PostgreSQL credential hazir olmadigi icin remote baglanti gerektirmeyen internet exposure guvenlik katmani tamamlandi. Merkezi security headers, CSP, preview/staging noindex, health/readiness endpointleri, request ID, log redaksiyon helper'i, guvenli hata sayfalari, release readiness testi ve private beta release gate eklendi.

Bu faz production DB, staging DB, Supabase, S3/R2, SMTP, OpenAI, Vercel, DNS, deploy, push veya 3010 portuna dokunmaz. Siradaki guvenli faz halen gercek staging PostgreSQL kabuludur; bunun icin staging-only `.env.staging.local`, backup/PITR onayi ve remote migration onayi gerekir.

# Faz 6C-2D-2 Observability ve Incident Response

Provider-neutral observability, redaction, dry-run alarm rules, health/admin gorunurlugu ve incident response runbook hazirlandi. Monitoring release gate artik altyapi hazir oldugu icin `ready_with_configuration` seviyesindedir; external provider ve alert delivery production oncesi hala gereklidir.
# Faz 6C-2D-1 Internet Exposure ve Release Gate

Gercek staging PostgreSQL credential hazir olmadigi icin remote baglanti gerektirmeyen internet exposure guvenlik katmani tamamlandi. Merkezi security headers, CSP, preview/staging noindex, health/readiness endpointleri, request ID, log redaksiyon helper'i, guvenli hata sayfalari, release readiness testi ve private beta release gate eklendi.

Bu faz production DB, staging DB, Supabase, S3/R2, SMTP, OpenAI, Vercel, DNS, deploy, push veya 3010 portuna dokunmaz. Siradaki guvenli faz halen gercek staging PostgreSQL kabuludur; bunun icin staging-only `.env.staging.local`, backup/PITR onayi ve remote migration onayi gerekir.
### FAZ 6C-2C-1 - Disposable SMTP/Mailpit Kabulu

Gercek SMTP credential kullanilmadan Mailpit uzerinde SMTP provider, recipient allowlist, header injection, text/HTML template, outage ve redakte observability kabulu tamamlandi. Gercek staging SMTP, SPF/DKIM/DMARC, bounce visibility ve production mail provider dogrulamasi ayri faz olarak kalir.

## 19. Faz 6C-2A-2B Gercek Staging PostgreSQL Kabulu

Supabase staging PostgreSQL 17 kimligi project-ref ve database sozlesmesiyle kilitlendi. `vector 0.8.2` `extensions` schema'sinda cozuldu; 4 migration uygulandi, ikinci deploy no-op oldu ve Prisma drift sifir cikti.

`SEED_PROFILE=staging` idempotent calisti: `52` hizmet alani, `81` sehir, reserved `.test` admin ve sifir demo/gercek is verisi. Sentetik workflow, transaction rollback, duplicate conversion, concurrency, foreign key, unique, audit ve mock pgvector smoke cleanup ile gecti. Pre/post dump checksum'lari ve PG17 disposable restore + Prisma read kabul edildi.

Gerçek staging private storage ve Upstash distributed rate-limit kabulleri tamamlandı. Upstash kabulünde REST/TLS PING, atomik Lua EVAL, TTL, limit denial, 15 kontrollü paralel istek, HMAC privacy, auth sınıflandırması ve exact cleanup doğrulandı. Production database/PITR, production storage/rate-limit, Vercel deploy, DNS, KVKK ve external monitoring ayrı blokajdır.

## Faz 6C-3B Güncellemesi

`rasit-sengun-staging-rate-limit` Free plan Frankfurt / `eu-central-1` kaynağı yalnız Git-ignore edilen staging env ile kabul edildi. Ana testte 15 paralel isteğin 7'si allowed, 8'i denied oldu; counter 15, lost update 0 ve cleanup kalan key sayısı 0 olarak doğrulandı. Staging rate-limit gate `pass`, production rate-limit gate `blocked` kaldı.

# Faz 6C-2B-2B Gerçek Cloudflare R2 Staging Kabulü

## Faz 7A-1A Birleşik Editoryal Temel

Bütün public, programatik, editoryal ve knowledge içerik aileleri için saf TypeScript canonical lifecycle, rol yetenekleri, revision/onay bağı, kaynak/risk kapıları, 70/60 kalite eşiği ve merkezi publication gate tanımlandı. AI approve/publish yetkisine sahip değildir. Schema/migration veya gerçek veri değişmedi. Faz 7A-1B disposable PostgreSQL üzerinde FK-safe item/revision/approval/publication ve domain-specific target link migration tasarımını doğrulamalıdır.

Cloudflare R2 EU jurisdiction private staging bucket üzerinde 95 kontrollü kabul tamamlandı. Anonymous `400 InvalidArgument` yanıtı non-2xx/no-data provider-specific deny olarak kabul edildi; upload/read/head/list/delete, MIME/signature, checksum, proxy download sözleşmesi, compensation, reconciliation, timeout, invalid credential/signature, least privilege ve cleanup `0` doğrulandı. Storage release gate staging için `pass`; production storage ayrı `blocked` durumundadır.

## Faz 7A-1B-1 Editoryal Persistence Foundation

Canonical editoryal contract, iki Prisma provider'ında additive `EditorialItem`, `EditorialRevision`, `EditorialApproval`, `EditorialPublication` ve typed `EditorialTargetLink` modellerine dönüştürüldü. FK'sız polymorphic target kullanılmadı; approval/publication revision aidiyeti composite FK, target exactly-one/family eşleşmesi CHECK constraint ile korunur.

Disposable SQLite ve PostgreSQL migration kabulleri, 25'er constraint/transaction kontrolü, PostgreSQL no-op/drift ve dump/restore ile tamamlandı. Legacy veri, mevcut publish/index/sitemap ve gerçek staging PostgreSQL değiştirilmedi.

Sıradaki tek güvenli faz `7A-1B-2` persistence service ve read-only dry-run backfill planner'dır. Gerçek staging migration/backfill ayrı açık onay, PostgreSQL 17 backup/restore kanıtı ve project identity guard gerektirir.

## Faz 7A-1B-2 Editoryal Persistence Service

Transaction tabanli servisler, append-only revision olusturma, optimistic concurrency, hukuki approval persistence, schedule/publish event'leri ve publication gate entegrasyonu hazirlandi. `test:editorial:persistence`, SQLite/PostgreSQL disposable kabul ve backfill planner testleri eklendi.

Schema/migration degismedi, gercek staging DB'ye baglanilmadi ve legacy icerikler backfill edilmedi. Siradaki guvenli faz `7A-1B-3`: gercek staging editoryal migration ve salt-okunur backfill preflight plani; bu faz acik kullanici onayi, backup/restore kaniti ve staging project guard gerektirir.

## Faz 7A-1B-3A Gercek Staging Editorial Preflight

`rasit-sengun-staging` Supabase PostgreSQL 17 hedefinde yalniz salt-okunur editorial preflight tamamlandi. Project fingerprint `d895b635c25f` eslesti, mevcut applied migration sayisi `4`, pending editorial migration henuz uygulanmamis, gercek staging editorial tablo sayisi `0` ve metadata pre/post degismezligi `pass` oldu.

Public-schema custom dump checksum `248e361ad66ceb4c6937787b88bcaa9ecbeb696f75867d2a15ab8c0acfd3cd3f`, byte size `137362`. Dump yalniz disposable PostgreSQL 17 kopyasina restore edildi; pending editorial migration sadece bu kopyaya uygulandi, ikinci deploy no-op, drift zero ve read-only planner write-denial gecti. Planner `68` legacy public kaydi reapproval gerekli olarak saydi.

Gercek staging migration ve backfill write halen `blocked` durumundadir. Siradaki guvenli faz, kullanicidan ayrica acik migration onayi ve migration oncesi taze dump gerektiren `7A-1B-3B` real staging editorial migration kararidir.

## Faz 7A-1B-3C-1 Gercek Staging Editorial Privilege Analizi

Gercek staging editoryal migration uygulandiktan sonra release gate, privilege kontrolunde durdu. Salt-okunur analiz `PUBLIC` pseudo-role icin editoryal table privilege olmadigini; asil riskin `anon` ve `authenticated` rollerinin 5 editoryal tabloda SELECT/INSERT/UPDATE/DELETE/TRUNCATE/REFERENCES/TRIGGER yetkilerine sahip olmasi oldugunu belirledi.

Editoryal tablolar bos kaldi, applied migration `5`, failed/pending `0`, RLS/policy `0/5`, sequence privilege `0` ve schema CREATE `false`. Default ACL, gelecekteki tablo/sequence/function grant riski uretir. Sonraki guvenli faz ayri onayli, idempotent staging editorial security hardening migration'idir; backfill ve production halen blocked kalir.

## Faz 7A-1B-3C-2A Offline Editorial Security Hardening

PostgreSQL-only hardening migration tasarlandi ve preserved rollback dump kopyasi uzerinde disposable PostgreSQL 17 kabulunden gecti. Test once riskli ara durumu yeniden uretir: persistence migration sonrasi `anon=35`, `authenticated=35`, RLS `0/5`. Hardening sonrasi table/sequence privilege toplam `0`, RLS `5/5`, forced RLS `0`, policy `0`, default ACL future risk `0`, ikinci deploy no-op, drift zero ve post-hardening dump/restore `pass` durumundadir.

Bu faz gercek staging'e baglanmaz ve migration'i gercek staging'e uygulamaz. Siradaki guvenli faz, ayri acik onayla gercek staging editorial privilege remediation uygulamasi ve post-migration read-only privilege kabuludur. Backfill, legacy reapproval ve production editorial migration halen blocked kalir.

## Faz 7A-1B-3C-2B Gercek Staging Editorial Hardening

Exact hardening migration `rasit-sengun-staging` Supabase PostgreSQL 17 hedefinde uygulandi. Post-migration kabulde applied migration `6`, failed/pending `0`, editoryal row `0`, table/sequence privilege toplam `0`, RLS `5/5`, policy `0`, ikinci deploy no-op ve drift zero dogrulandi.

Pre-hardening dump yalniz disposable PostgreSQL 17 kopyasinda restore edildi; riskli ara durum yeniden uretildi ve hardening tekrar kabul edildi. Gercek staging uzerinde backfill, legacy target linking, approval/publication kaydi veya seed calistirilmadi. Kalan guvenli sonraki faz, real staging'de salt-okunur editorial backfill planner sonucu uzerinden legacy reapproval stratejisinin kararlastirilmasidir; production editorial migration halen ayri onay ve production backup/PITR ister.

## Faz 7A-1B-4A Gercek Staging Backfill Manifesti

Real staging uzerinde yalniz salt-okunur legacy inventory ve deterministic manifest analizi tamamlandi. Applied migration `6`, failed/pending `0`, editorial row `0`, RLS `5/5`, table/sequence privilege `0` baseline'i korunarak `68` public legacy aday dogrulandi.

Model dagilimi: CityServiceLanding `3`, ServiceArea `52`, Article `3`, FAQ `4`, GlossaryTerm `6`, KnowledgeDocument `0`. Manifest entries `68`, safe create `68`, reapproval required `68`, blocker `0`, batch size `10`, batch count `7`. Manifest `var/` altinda Git-ignore kapsaminda saklanir; source-controlled ornek yalniz sentetik veri icerir.

Siradaki guvenli faz gercek backfill write degildir; once ayri acik write onayi, taze rollback dump ve avukat reapproval merkezi hazirligi gerekir.

## Faz 7A-1B-4B-1 Disposable Backfill Executor

Deterministik legacy backfill executor offline/disposable PostgreSQL 17 kopyasinda kabul edildi. Executor sanitized manifesti tuketir, legacy kaynaklari yeniden okuyup source state fingerprint ile dogrular ve yalniz `EditorialItem`, `EditorialRevision`, `EditorialTargetLink` ve guvenli `AuditLog` olusturur.

Disposable sonuc `68` item, `68` revision, `68` target link, `68` audit event, `0` approval ve `0` publication olarak dogrulandi. Full replay no-op, partial resume, audit rollback, injected rollback, concurrency duplicate engeli ve post-backfill dump/restore gecti.

Bu faz gercek staging write yapmadi. Siradaki guvenli faz, gercek staging backfill degil; once avukat reapproval merkezi/operasyon karari, taze rollback dump ve kullanicidan ayrica acik staging write onayi gerektirir.

## Faz 7A-1B-4B-2 Gercek Staging Backfill Rollout

Kullanicinin acik onayiyla `rasit-sengun-staging` PostgreSQL 17 uzerinde taze rollback dump alindi, dump disposable PostgreSQL 17'de restore edilip exact executor tekrar kabulden gecirildi ve 7 batch backfill gercek staging'de tamamlandi.

Sonuc `68` EditorialItem, `68` EditorialRevision, `68` EditorialTargetLink ve `68` guvenli AuditLog event'tir. Tum item'lar `IN_REVIEW`, tum revision'lar `IMPORT` revision `1`; EditorialApproval ve EditorialPublication `0` kaldi. Legacy content, score, sitemap/index, public serving ve security baseline degismedi.

Siradaki guvenli faz Avukat Icerik Onay Merkezi staging entegrasyonudur. Approval, publication, AI revision generation, pilot icerik uretimi ve production rollout ayri onay ister.

## Faz 7A-1C-1 Avukat Icerik Onay Merkezi Read-Only Foundation

Read-only queue ve detay temeli uzerine Faz 7A-1C-2A ile insan revision duzenleme ve duzeltme talebi foundation'i eklendi. Mutation feature gate varsayilan kapali, production/staging fail-closed ve kabul yalniz disposable PostgreSQL 17 kopyasinda yapildi. Changes request `IN_REVIEW -> CHANGES_REQUESTED`, HUMAN revision ise append-only revision `2` ve tekrar `IN_REVIEW` akisini dogrular; approval/publication `0`, legacy public serving ve sitemap/index degismez kalir.

Siradaki guvenli faz gercek staging write degildir; once avukat operasyon kabulunden sonra ayrica acik onayla staging revision/changes-request rollout planidir. Approval UI, publication ve AI revision generation ayri faz olarak kalir.

`/admin/icerik-onay-merkezi` route'u read-only queue ve detay merkezi olarak eklendi. Liste filtre/siralama/sayfalama, kalite bandi, kaynak durumu, legacy serving ve publication gate durumunu canonical editorial kayitlardan okur; detay sayfasi full revision content'i guvenli plain text olarak gosterir.

Gercek staging kabulunde `68` item, `68` revision ve `68` target link salt okunur okundu; approval/publication `0`, publication-ready `0`, legal reapproval required `68`, pre/post metadata degismezligi ve write `0` dogrulandi. Approval creation, publication, AI revision generation ve production rollout ayri onay bekler.

## Faz 7A-1C-2B-1 Gercek Staging Pilot Revision Analizi

Gercek staging'deki `68` IN_REVIEW item repeatable-read ve read-only snapshot icinde deterministik olarak analiz edildi. `SERVICE_AREA`, `ARTICLE`, `PROGRAMMATIC_LANDING`, `FAQ` ve `GLOSSARY_TERM` ailelerinden birer aday secildi. Source-sufficient ve yonetilebilir riskli primary icin offline exact Revision `2`, source `HUMAN`, final status `IN_REVIEW`, score `null/null` ve `PENDING_REMEASUREMENT` payload'i hazirlandi.

Primary provisional quality `93`, uniqueness risk `LOW`; manifest checksum `ee78931a2eede13b1d328c75494a278031a84de0334a44359c222ef135de37b3` ve byte size `32578` olarak dogrulandi. Gercek staging write `0`, revision/status/AuditLog/approval/publication degisikligi `0` oldu. Siradaki faz otomatik write degildir; primary uzerinde `CHANGES_REQUESTED + HUMAN Revision 2` rollout icin ayrica acik onay ve write oncesi taze rollback dump gerekir.

## Faz 7A-1C-2B-2 Gercek Staging Pilot HUMAN Revision Rollout

Kullanicinin exact onayiyla primary pilot rollout'u tamamlandi. Pre-write dump `f28e96ad8935915bb1424a89a07fa7eb4ed929ca77e467890548f21823f24d64`, disposable atomic/failure/concurrency/replay kabul sonucu `pass` ve post-write dump/restore sonucu `pass` oldu.

Final staging `68` item, `69` revision, `68` target, `0` approval ve `0` publication'dir. Tum item'lar `IN_REVIEW`, primary current revision `2/HUMAN`, score `null/null`, quality `PENDING_REMEASUREMENT`; AuditLog `72 -> 75`. Revision 1, diger 67 item, legacy/public serving ve security baseline degismedi. Siradaki guvenli faz deterministic kalite/ozgunluk measurement foundation'idir; approval/publication ve yeni revision write ayri onay ister.
