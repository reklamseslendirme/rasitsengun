# Teknik Borç ve Riskler

## 1. Amaç
Mevcut platformun canlıya çıkış ve LegalOS ölçeklenmesi önündeki teknik borçları açıkça listelemek.

## 2. Mevcut Durum
Kod tabanı lint, typecheck ve build seviyesinde sağlıklı görünmektedir. Ancak birçok kritik provider mock, hazırlık veya doğrulanmamış entegrasyon seviyesindedir. İçerikler ve hukuki metinler canlıya hazır değildir.

AI/RAG tarafında lexical retrieval, provider-backed grounded generation, RAG kalite baseline'ı, hybrid semantic retrieval foundation ve staging pgvector migration hazırdır. Gerçek embedding backfill, production semantic retrieval ve OCR tamamlanmış değildir.

## 3. Hedef Mimari
Teknik borçlar fazlara bölünerek kapatılmalı; her risk için owner, öncelik, kabul kriteri ve test yöntemi belirlenmelidir. Production'a yalnızca doğrulanmış, izlenebilir ve geri alınabilir değişiklikler çıkmalıdır.

## 4. Ana Modüller
- OpenAI: credential/ayar altyapısı ve provider-backed grounded generation hazır; production provider doğrulaması eksik.
- Embedding/semantic retrieval: provider sözleşmesi, vector guard, hybrid ranker, diversity ve sentetik test adapter hazır; gerçek embedding, pgvector ve backfill eksik.
- RAG: Hukuk Bilgi Merkezi chunk'larıyla kaynaklı lexical retrieval, güvenli generation ve sentetik kalite baseline'ı var; production içerikle kalite doğrulaması eksik.
- Upload: local davranış korunur, S3/R2/MinIO provider altyapısı ve gerçek Cloudflare R2 staging private bucket kabulü hazır; production bucket doğrulaması eksik.
- PostgreSQL: canlı/staging test tamamlanmadı.
- KVKK metinleri: placeholder/onay bekleyen alanlar var.
- İçerikler: hizmet alanları ve profil için avukat onayı gerekir.
- RBAC: action-level denetim kritik kalmaya devam eder.
- Browser E2E: eksik.
- Monitoring: production gözlemleme yok.

## 5. Veri Akışı
Risklerin çoğu veri akışında ortaya çıkar: kullanıcı kişisel veri gönderir, belge yükler, AI ile konuşur, admin aksiyon alır, entegrasyon event üretir. Bu akışlarda provider, yetki, consent, audit ve storage kontrolleri eksikse production riski artar. Semantic retrieval devreye alınmadan önce embedding üretimi, saklama, model/dimension versioning, backfill idempotency ve rollback planı ayrıca doğrulanmalıdır.

## 6. Riskler
- Kişisel veri ve özel nitelikli belge sızıntısı.
- Yanlış AI cevabı, zayıf retrieval sıralaması veya hukuki tavsiye algısı.
- Sentetik semantic test sonucunun production semantic kalite kanıtı gibi yorumlanması.
- Eksik RBAC nedeniyle yetkisiz veri erişimi.
- Storage kaybı.
- SEO thin content ve reklam yasağı uyumsuzluğu.
- Bildirim entegrasyonu olmadığı için kaçan lead.
- pgvector migration/backfill sırasında maliyet, latency, model/dimension uyumsuzluğu veya rollback zorluğu.

## 7. Sonraki Adımlar
P0 riskler: KVKK, production secrets, production PostgreSQL/PITR, production storage bucket/lifecycle/backup doğrulaması, RBAC audit. P1 riskler: OpenAI production doğrulaması, production içerikle RAG kalite doğrulaması, embedding backfill, OCR, WhatsApp, mail worker/cron, E2E, monitoring. P2 riskler: SEO intelligence, advanced analytics, SaaS readiness.

## 8. Semantic Storage Risk Notu
pgvector migration dosyasi ve semantic store kodu hazirdir. Migration zinciri project-scoped disposable Docker PostgreSQL + pgvector ortaminda basariyla uygulanmistir; bu test production veya Supabase dogrulamasi degildir. Mevcut lexical production davranisi korunur ve semantic retrieval varsayilan olarak kapali kalir.

Acik riskler: pgvector extension yetkisi, model/dimension karari, ANN index stratejisi, backfill maliyet limiti, stale embedding temizlik politikasi, latency gozlemi ve rollback proseduru. Gercek embedding backfill yalnizca production disi smoke ve avukat/onayli operasyon plani sonrasinda calistirilmalidir.

## 9. Backfill Sonrası Açık Riskler

Resumable runner, mock-write persistence, retry/cursor ve rollback sözleşmesi local disposable ortamda doğrulanmıştır. Buna rağmen aşağıdaki riskler açık kalır:

- Mock embedding gerçek semantic kaliteyi veya OpenAI maliyet/latency davranışını göstermez.
- Staging pgvector extension yetkisi ve migration rehearsal yapılmadı.
- Gerçek provider/model/dimension kararı verilmedi.
- Maliyet limiti, batch çalışma penceresi ve operasyon owner'ı belirlenmedi.
- Production içerikle shadow corpus ve hukuki kalite incelemesi yapılmadı.
- Eski embedding sürümleri korunur; retention/cleanup politikası ayrıca onaylanmalıdır.
- HNSW/IVFFLAT kararı hâlâ ertelenmiştir.

En güvenli rollback retrieval modunu `lexical` yapmak ve embedding kayıtlarını yerinde bırakmaktır. `vector` extension başka tablolarca kullanılabileceğinden kör biçimde drop edilmemelidir.

## 10. Local Demo Kabulü Sonrası Açık Riskler

- Ana sayfa hero görselinin harici Unsplash bağımlılığı kaldırıldı; optimize edilmiş yerel WebP asset ile local ve presentation ortamları offline çalışır. Production görsel kalite incelemesi yine içerik kabulünün parçası olmalıdır.
- Route smoke HTTP, metadata, görünür teknik metinler, presentation erişimi, temel veri izolasyonu ve hesaplama modu sözleşmelerini kontrol eder; tam tarayıcı E2E, görsel regresyon ve tüm form varyasyonlarının yerini tutmaz.
- Presentation bypass yalnız local host ve yönetilmeyen runtime için sınırlandırılmıştır. `PRESENTATION_MODE` production secret/config setine taşınmamalı ve production auth kabul testi ayrıca yapılmalıdır.
- Demo seed gerçek verileri hedeflemeyen ortak işaretle temizlenir; yine de sunumdan önce yerel DB yedeği ve `demo:clear` davranışı operasyonel olarak bilinmelidir.
- Formülü doğrulanmamış hesaplama araçları bilgi amaçlıdır. Hukukçu/mevzuat onayı olmadan yeniden hesaplama sonucu üretir hale getirilmemelidir.
- Mobil taşma için temel iPhone viewport kontrolü yapılmıştır; Safari cihaz matrisi, ekran okuyucu ve fiziksel cihaz form doldurma provası manuel olarak tamamlanmalıdır.

## 11. Yetkilendirme Denetimi Sonrası Açık Riskler

- Local belge erişimi session + ownership kontrollü download route'a taşındı ve doğrudan `/uploads` erişimi kapatıldı. Production S3/R2 bucket private ACL, signed URL veya server-side imzalı GET ile ayrıca doğrulanmalıdır.
- MIME allowlist ve dosya imza kontrolü vardır; antivirüs/malware taraması, karantina ve içerik ayrıştırma güvenliği henüz yoktur.
- Local/test için memory limiter korunur; staging Upstash dağıtık provider kabulü tamamlandı. Production için ayrı Upstash kaynağı/credential, proxy trust, kota, external monitoring ve production acceptance hâlâ gereklidir.
- JWT session aktif kullanıcı ve güncel rol ile DB'den doğrulanır; merkezi token blacklist/session revocation ve MFA yoktur.
- AuditLog kritik create/update/archive, export ve download işlemlerini kapsar; audit yazımı best-effort çalışır ve merkezi alarm/immutability/retention politikası yoktur.
- Upload başarılı olup DB metadata kaydı başarısız olursa Local/S3 provider `delete` compensation çalışır; gerçek R2 staging bucket üzerindeki DELETE yetkisi ve cleanup alarmı doğrulandı. Production bucket için ayrı kabul gerekir.
- Deterministik testler server-side policy ve local DB izolasyonunu kapsar; production reverse proxy, gerçek S3 ACL ve tam browser E2E ayrıca test edilmelidir.

## 12. İş Akışı Bütünlüğü Sonrası Açık Riskler

- Public duplicate kontrolü kısa zaman penceresinde uygulama seviyesindedir. Çoklu instance yarışını tamamen kapatmak için kalıcı idempotency key veya uygun unique constraint gerekir.
- Case number duplicate kontrolü schema constraint değildir; eşzamanlı production yazımlarında yarış ihtimali kalır.
- Randevu modelinde bitiş zamanı/süre alanı yoktur. Çakışma kontrolü aynı gün ve aynı saat slotuyla sınırlıdır; kapsamlı takvim motoru değildir.
- Task ve Hearing status alanları string olarak kalır. Server action geçiş helper'ları koruma sağlar, ancak DB seviyesinde enum/check constraint yoktur.
- Audit best-effort çalışır. Merkezi immutable hedef, alarm, retention ve başarısız audit gözlemi Faz 6B-3/6C işidir.
- Storage compensation gerçek Cloudflare R2 staging bucket üzerinde DELETE, kontrollü delete failure, timeout ve cleanup senaryolarıyla doğrulandı. Production credential/bucket davranışı ayrıca doğrulanmalıdır.

## 13. Local Backup/Restore Sonrası Açık Riskler

- Local SQLite snapshot `VACUUM INTO` ile tutarlıdır; production PostgreSQL/Supabase backup stratejisi değildir.
- Restore rehearsal disposable hedefte doğrulanır. Aktif restore apply, otomatik pre-restore backup, atomik swap ve insan onayı sözleşmesi uygulanmamıştır.
- Retention yalnız plan üretir; otomatik silme, cron ve background worker yoktur.
- Reconciliation yalnız raporlar. Orphan silme, metadata düzeltme veya karantina uygulanmaz.
- Sağlık ekranı local process içi görünürlük sağlar; harici monitoring, alarm teslim garantisi ve immutable audit yoktur.
- Gerçek S3/R2 object versioning, lifecycle, cross-region backup ve restore testi Faz 6C işidir.
- Yerel backup klasörü aynı disk üzerindedir; disk arızasına karşı ikinci fiziksel konum/offline kopya operasyonel olarak ayrıca gerekir.

## 14. Belge Path Onarımı Sonrası Açık Riskler

- Altı metadata kaydının karşılık gelen local fiziksel dosyası bulunmamaktadır. Dosyanın kaynağı ve checksum'u doğrulanmadan otomatik path güncellemesi yapılmamalıdır.
- Eksik dosya kayıtları eski demo/import kaynağından gelmiş olabilir; müvekkil adı veya dosya adından tahmin yapılarak eşleştirme yasaktır.
- Production S3/R2 geçişinde önce normalize storage key envanteri çıkarılmalı, object existence ve checksum doğrulanmalı, yalnız kesin eşleşmeler transaction içinde güncellenmelidir.
- Aktif repair apply hâlen kapalıdır. İnsan onayı, doğrulanmış backup, başarılı rehearsal, plan ID, kayıt limiti ve rollback olmadan açılmamalıdır.

## 15. Eksik Local Demo Belgeler Sonrası Açık Riskler

- Faz 6B-4B analizinde altı missing-file kaydın tamamı `PRESENTATION_DEMO_2026` kaynaklı demo metadata olarak sınıflandırıldı; ancak aktif DB temizliği bilerek yapılmadı.
- Disposable rehearsal başarılıdır, fakat aktif demo metadata cleanup için hâlâ açık kullanıcı onayı, yeni backup, plan ID doğrulaması ve rollback prosedürü gerekir.
- Bu sonuç gerçek iş belgeleri için genel bir otomatik silme kuralı değildir. Demo kanıtı olmayan her metadata kaydı business/manual review kabul edilmelidir.
- Production storage geçişinde demo/local bulgular S3/R2 object existence doğrulamasının yerine geçmez.

## 16. Aktif Local Demo Cleanup Sonrası Açık Riskler

- Faz 6B-4C'de onaylı altı demo metadata kaydı aktif local SQLite DB'den kaldırıldı; kalan belge durumu 3 metadata / 3 fiziksel dosya / 0 reconciliation issue'dur.
- Fiziksel storage dosyaları değişmedi ve backup `20260714T213553342Z` rollback kaynağı olarak tutulur. Backup aynı diskte olduğu için disk arızasına karşı offline kopya hâlâ operasyonel ihtiyaçtır.
- Bu local cleanup production veri temizliği veya production storage migration kanıtı değildir. Production PostgreSQL/Supabase ve S3/R2 için ayrı backup, rehearsal, object existence ve checksum doğrulaması gerekir.
- Aktif restore apply hâlâ genel kullanım komutu değildir; rollback gerekirse mevcut runbook dışında doğaçlama DB dosyası değiştirilmemelidir.

## 17. Faz 6C-1 Production Readiness Sonrası Açık Riskler

- Staging/production env sözleşmesi ve statik readiness testi eklendi; ancak bu test gerçek PostgreSQL, Supabase, S3/R2, SMTP, Vercel veya DNS doğrulaması değildir.
- `test:production-readiness` production'da presentation mode, SQLite, local storage, mock mail, default auth secret, public bucket, HTTP canonical, public secret env ve readiness onaysız `hybrid_active` kullanımını reddeder.
- PostgreSQL migration zinciri halen staging ortamda uygulanmalı ve ikinci deploy no-op davranışı doğrulanmalıdır.
- Storage için private access, proxy download, delete compensation ve orphan reconciliation gerçek R2 staging provider ile test edildi. Production versioning, lifecycle ve backup/export kararı açık kalır.
- Mail için test SMTP allowlist, SPF/DKIM/DMARC, timeout/retry ve duplicate koruması staging'de doğrulanmalıdır.
- Monitoring, dağıtık rate limiting, KVKK/onay metinleri, production backup/PITR ve incident runbook hâlâ production blocker olarak kalır.

## 18. Disposable PostgreSQL Kabul Sonrası Açık Riskler

- Disposable PostgreSQL kabulü gerçek staging/Supabase kabulü değildir; yalnız local Docker `127.0.0.1` üzerinde doğrulama sağlar.
- `KnowledgeChunkEmbedding.updatedAt` drift'i Prisma PostgreSQL schema temsili hizalanarak kapatıldı; migration SQL dosyaları değiştirilmedi.
- Bu staging riski Faz 6C-2A-2B ile kapandi; production migration icin ayri `DIRECT_URL`, backup/PITR, restore yetkisi ve acik kullanici onayi gerekir.
- Workflow smoke PostgreSQL davranışını kapsar; tam browser E2E, gerçek Vercel runtime ve provider failure senaryoları ayrı kalır.
- pg_dump/restore disposable DB'de geçti; production backup stratejisi, retention, encryption ve erişim yetkileri ayrıca tasarlanmalıdır.
# Faz 6C-2D-1 Guncel Risk Notu

Internet exposure için security headers, CSP, request ID, redaction, health ve release gate hazırlandı. Staging PostgreSQL ve Cloudflare R2 EU staging private storage kabulleri tamamlandı. Kalan P0/P1 blokajlar: production DB/PITR, production storage bucket/lifecycle/backup, SMTP allowlist/domain kayıtları, monitoring provider eksikliği, dağıtık rate limiting, KVKK hukukçu onayı, DNS/HTTPS redirect kararı ve manuel browser/mobile kabul testleri.

## Faz 6C-2D-3 Rate Limit Teknik Borcu

Merkezi rate-limit sözleşmesi ve Upstash Redis adapter'ı hazırdır. Gerçek staging REST/TLS, writable token, atomik increment/TTL, limit denial, düşük hacimli concurrency, HMAC privacy, auth failure ve cleanup kabulü tamamlandı; staging gate `pass` durumundadır. Gerçek quota tüketimi yapılmadı; production kaynak/credential, proxy trust, gerçek latency/outage, monitoring ve KVKK alt işleyen değerlendirmesi açık kalır. Memory provider serverless/çoklu instance için yeterli değildir.

## Faz 6C-2B-1 Storage Teknik Borcu

Disposable MinIO kabulü Cloudflare R2 EU staging kabulüyle tamamlandı. Kalan riskler: production bucket ve credential ayrımı, versioning/lifecycle kararı, backup/export stratejisi, quota/incident operasyonu ve KVKK alt işleyen onayıdır. `GetBucketPolicy`/`PutBucketPolicy` R2 S3 API üzerinde `501 unsupported` olduğundan permission kanıtı sayılmaz; yönetim yetkisi CreateBucket/DeleteBucket ve account/cross-bucket `403` sonuçlarıyla değerlendirilir.

`style-src 'unsafe-inline'` Next/Tailwind uyumu icin gecici CSP istisnasidir; nonce/hash gecisi teknik borc olarak kalir. Local testlerin gecmesi storage/mail/monitoring/KVKK blokajlarini production-ready yapmaz.

# Faz 6C-2D-2 Guncel Risk Notu

Observability provider-neutral altyapi hazirdir fakat external alert delivery yoktur. Gercek provider secimi, DPA/KVKK alt isleyen degerlendirmesi, veri bolgesi, retention, sampling, sourcemap politikasi ve on-call/escalation sureci production oncesi tamamlanmalidir.
## Faz 6C-2C-1 Mail Teknik Borcu

Disposable Mailpit kabulu mail foundation'in SMTP protokol yolunu dogrular; ancak kalici distributed outbox, cron/worker, bounce webhook, gercek staging SMTP ve domain authentication henuz tamamlanmadi. Race-condition dayanikli idempotency icin ileride outbox/queue tasarimi gerekir.

## 19. Gercek Staging PostgreSQL Kabulunden Sonra Kalan Riskler

## Faz 7A-1A Editoryal Teknik Borç

Canonical workflow ve publication gate domain seviyesinde hazırdır; ancak Article, ServiceArea, FAQ, GlossaryTerm ve CityServiceLanding modelleri revision'a bağlı approval taşımaz. ContentDraft `targetId` FK'sız polymorphic risktir ve yeni ailelerle büyütülmemelidir. Faz 7A-1B domain-specific FK target linkleri, current/approved revision, approval time, schedule ve gate snapshot eklemelidir. Legacy `isPublished=true` kayıtlar yeniden onay stratejisi belirlenmeden topluca noindex/unpublish edilmemelidir.

- Supabase staging PostgreSQL 17 migration, seed, workflow, concurrency, pgvector ve dump/restore kabulu tamamlandi. Bu kanit production database rollout'u degildir.
- Production project kimligi, ayri pre-migration backup/PITR, retention, encryption, restore yetkisi ve rollback sorumlusu halen zorunludur.
- Staging dump'in `public` uygulama semasi PG17 + pgvector disposable hedefte restore edildi. Supabase yonetimli sistem semalari plain container restore kapsaminda degildir.
- Runtime pooled URL davranisi, Vercel network/pool limitleri ve gercek staging deploy/browser smoke ayri kabul gerektirir.
- Gercek embedding backfill yapilmadi; retrieval `lexical`, `hybrid_active` kapali kaldi.

## Faz 7A-1B-1 Editoryal Persistence Risk Güncellemesi

- Model/migration foundation disposable SQLite ve PostgreSQL'de `pass` durumundadır.
- Revision immutability henüz servis katmanında uygulanmadı; doğrudan raw DB update'i bu fazın kapsamı dışındadır.
- `KnowledgeDocument` hedef family ile `sourceType` eşleşmesi bir sonraki persistence service'te fail-closed doğrulanmalıdır.
- Legacy published içerikler için sahte hukuki onay üretilmedi. Backfill ve reapproval politikası gerçek veride hâlâ `blocked` durumundadır.
- Gerçek staging PostgreSQL 17 editoryal migration uygulanmadı. Disposable harness PostgreSQL 16 uyumlu container kullanır; exact staging rehearsal ayrı kapıdır.
- Public serving, index ve sitemap henüz canonical editoryal item'dan okunmaz. Dual-read/backfill tamamlanmadan legacy alanlar kaldırılmamalıdır.

## Faz 7A-1B-2 Editoryal Service Risk Guncellemesi

- Transaction persistence service ve dry-run planner disposable SQLite/PostgreSQL uzerinde dogrulandi.
- Gercek staging editoryal migration halen uygulanmadi; bu kanit real staging rollout izni vermez.
- Legacy public kayitlar avukat reapproval olmadan canonical approved kabul edilemez.
- Approval duplicate retry servis katmaninda deterministik ele alinir; mutlak eszamanli duplicate engeli icin ileride additive unique/idempotency migration degerlendirilebilir.
- Avukat onay merkezi UI/DB entegrasyonu ve legacy dual-read/backfill sonraki fazlardir.

## Faz 7A-1B-3A Editoryal Preflight Risk Guncellemesi

- Gercek staging salt-okunur preflight, public-schema dump ve disposable PostgreSQL 17 restore/migration/planner kabulu gecti.
- Bu kanit real staging editorial migration izni vermez; migration ve backfill write icin ayri acik onay, taze dump, bakim penceresi ve rollback sorumlusu gerekir.
- Staging snapshot'ta `68` legacy public kayit avukat reapproval gerektirir; sahte lawyer approval, system actor approval veya otomatik public approved uretilemez.
- Supabase managed sistem semalari disposable restore kapsamina alinmadi; restore kaniti public uygulama semasi ve migration uyumlulugu icindir.
- Production editorial migration, production backup/PITR ve avukat onay merkezi DB entegrasyonu halen blocked durumundadir.

## Faz 7A-1B-3C-1 Editoryal Privilege Risk Guncellemesi

- Gercek staging editoryal migration applied `5`, failed `0`, pending `0` durumundadir; 5 editoryal tablo bos kalmistir.
- Salt-okunur ACL analizi `PUBLIC` pseudo-role table privilege bulmadi, ancak `anon` ve `authenticated` rollerinde her editoryal tablo icin read/write DML privilege tespit etti.
- RLS ve policy yoktur; bu nedenle PostgREST maruziyeti `POTENTIALLY_WRITABLE` ve tablo riski `CRITICAL_DIRECT_WRITE` sinifindadir.
- Sequence privilege yoktur ve schema CREATE kapali kalmistir; schema USAGE tek basina table erisimi sayilmaz.
- Default ACL gelecekteki tablo/sequence/function grant'leri icin risk uretir. Sonraki fazda yalniz acik onayla idempotent security hardening migration gerekir; bu fazda REVOKE/GRANT/RLS uygulanmamistir.

## Faz 7A-1B-3C-2A Editoryal Hardening Risk Guncellemesi

- PostgreSQL-only security hardening migration disposable PostgreSQL 17 restore kopyasinda kabul edildi; gercek staging'e uygulanmadi.
- Migration yalniz 5 editorial tabloyu hedefler, legacy tablo ACL/RLS davranisini degistirmez ve SQLite/PostgreSQL Prisma schema dosyalarini degistirmez.
- Hardening sonrasi `anon`/`authenticated` table privilege, sequence privilege ve default ACL future risk `0`; RLS `5/5`, policy `0` deny-by-default davranisi verir.
- Gercek staging privilege remediation, ikinci deploy no-op, post-migration read-only analiz ve full regression acceptance ayri acik onay bekler.
- Daha genis legacy server-only tablo ACL pattern'i bu fazda bilerek degistirilmedi; sonraki ayrik hardening fazi olarak degerlendirilmelidir.

## Faz 7A-1B-3C-2B Editoryal Hardening Sonrasi Riskler

- Exact hardening migration gercek staging'de applied durumdadir; editoryal tablolar icin `PUBLIC`, `anon` ve `authenticated` table/sequence privilege toplami `0`, RLS `5/5`, policy `0` ve postgrest risk `NOT_EXPOSED_BY_PRIVILEGE` olarak dogrulandi.
- `96` adet out-of-scope default ACL grant'i tespit edildi. Bunlar current migration owner + public default privilege kapsami disinda, Supabase/platform owner veya farkli schema kaynakli metaveridir. Bu fazda manuel broad REVOKE/GRANT uygulanmadi.
- Legacy server-only tablolar icin daha genis ACL standardizasyonu hala teknik borctur; mevcut faz yalniz editoryal persistence tablolarini kapatir.
- Backfill, legacy reapproval, avukat onay merkezi DB entegrasyonu ve production editorial migration halen blocked kalir.

## Faz 7A-1B-4A Backfill Manifest Sonrasi Riskler

- Salt-okunur manifest `68` legacy public adayin tamamina `IN_REVIEW` ve `LEGACY_PUBLIC_REAPPROVAL_REQUIRED` stratejisi verir; bu canonical approval veya publication degildir.
- Manifest checksum ve source snapshot fingerprint gelecek write fazi icin kapidir, ancak kaynak kayit degisirse entry stale kabul edilmeli ve batch rollback edilmelidir.
- Backfill executor, approval/publication olusturma ve legacy dual-read bridge henuz yoktur.
- Avukat onay merkezi DB entegrasyonu tamamlanmadan legacy public kayitlar canonical `APPROVED` veya `PUBLISHED` sayilamaz.
- `96` out-of-scope default ACL warning bu fazda degistirilmedi; daha genis server-only ACL standardizasyonu ayri onayli faz olarak kalir.

## Faz 7A-1B-4B-1 Backfill Executor Sonrasi Riskler

- Executor offline/disposable PostgreSQL 17 uzerinde `68/68/68/0/0` sonucuyla kabul edildi; bu gercek staging backfill write izni degildir.
- Approval ve publication bilincli olarak olusturulmaz. Legacy public kayitlar avukat reapproval olmadan canonical approved/published sayilamaz.
- Gercek staging write icin taze rollback dump, source snapshot tekrar dogrulamasi, bakim penceresi, rollback owner ve ayrica acik kullanici onayi gerekir.
- Public serving hala legacy tablolardan gelir. Dual-read bridge, avukat onay merkezi DB entegrasyonu ve canonical publication entegrasyonu ayri faz olarak kalir.
- Concurrency testi duplicate item olusturmadigini kanitlar; yine de gercek staging rollout tek kontrollu operator ve kilitli operasyon penceresiyle yapilmalidir.

## Faz 7A-1B-4B-2 Backfill Rollout Sonrasi Riskler

- Gercek staging backfill tamamlandi; bu canonical approval veya publication anlamina gelmez. `68` item yalniz `IN_REVIEW` reapproval queue temelidir.
- Approval/publication `0` kaldi. Avukat onay merkezi UI/DB entegrasyonu olmadan canonical published serving'e gecilmemelidir.
- Legacy public serving korunur; dual-read bridge kaldirma ve public route'u canonical publication'a baglama ayri fazdir.
- Icerik kalite skorlari ve metinler degistirilmedi. Yuksek kalite AI revision taslaklari icin kaynakli pipeline, avukat incelemesi ve gercek kalite olcumu gerekir.
- Production editorial rollout icin ayrica production backup/PITR, migration/backfill onayi ve restore kaniti gerekir.

## Faz 7A-1C-1 Avukat Onay Merkezi Sonrasi Riskler

- Read-only onay merkezi queue gorunurlugu saglar; approval, rejection, revision request veya publication mutation'i henuz yoktur.
- Staging queue'da `68` item'in tamami legal reapproval bekler. Publication-ready `0` oldugu icin canonical publish akisi bilerek kapali kalir.
- Liste body content secmez; detay sayfasi admin-only plain text content gosterir. Browser E2E ve gercek avukat operasyon kabul testi ayrica gerekir.
- Public serving hala legacy tablolardan gelir; canonical editorial publication bridge, sitemap/index switch ve production rollout ayri fazdir.

## Faz 7A-1C-2A Revision Workflow Sonrasi Riskler

- Insan revision ve duzeltme talebi foundation'i disposable PostgreSQL 17 uzerinde dogrulandi; gercek staging mutation halen kapali ve ayrica onay gerektirir.
- Idempotency AuditLog metadata uzerinden hash/digest ile kuruldu. Schema degismeden guvenli kabul saglar; yuksek hacimli production concurrency icin ileride kalici idempotency constraint'i degerlendirilebilir.
- Yeni HUMAN revision skorlarini null/pending birakir. Quality evaluator ve gercek olcum pipeline'i kurulmadan publication-ready kabul edilemez.
- Approval, rejection, publication, canonical serving switch ve AI revision generation hala blocked kalir.
- UI foundation mobil-first ve plain-text guvenli render saglar; tam browser E2E ve avukat operasyon denemesi sonraki rollout oncesi gerekir.

## Faz 7A-1C-2B-1 Pilot Revision Analizi Sonrasi Riskler

- Deterministik salt-okunur analiz `5` family'den `5` aday ve bir exact offline Revision 2 payload'i uretti; bu sonuc gercek staging mutation izni degildir.
- Primary provisional quality `93` ve uniqueness risk `LOW` degerleri local kuralli analizdir. Gercek quality evaluator, lawyer review ve source verification olmadan DB skoru veya publication-ready karari sayilamaz.
- Primary mevcut score bandi `MEDIUM / MEDIUM` ve hukuki risk `MEDIUM` durumundadir. Kaynaga bagli tum hukuki iddialar rollout ve approval oncesinde avukat tarafindan yeniden dogrulanmalidir.
- Exact manifest real title/body icerdigi icin yalniz Git-ignore kapsamindaki `var/` altinda tutulur. Kayip veya checksum uyusmazliginda yeniden salt-okunur snapshot analizi gerekir.
- Sonraki gercek `CHANGES_REQUESTED + HUMAN Revision 2` write'i optimistic concurrency, exact current-state fingerprint, ayrica acik onay ve islemden hemen once taze rollback dump olmadan yapilmamalidir.
- Approval, publication, canonical public serving switch, toplu revision, OpenAI generation ve production rollout blocked kalir.

## Faz 7A-1C-2B-2 Pilot HUMAN Revision Sonrasi Riskler

- Primary Revision 2 gercek staging'de `HUMAN` ve `PENDING_REMEASUREMENT` olarak olusturuldu; content/uniqueness score alanlari bilincli olarak null kalir.
- Provisional local kalite `93` gercek evaluator sonucu degildir ve DB score alanina yazilmamistir. Deterministic measurement foundation tamamlanmadan quality gate gecmis sayilamaz.
- Actor mevcut aktif kurumsal SUPER_ADMIN hesabi fingerprint ile pinlenmistir. HUMAN actor hukuki approval anlamina gelmez; approval/publication `0` kalir.
- Pre/post dump artifact'leri ignored `var/` altinda korunur. Retention ve ilerideki guvenli silme karari ayri operasyon politikasidir.
- `pg_dump --no-acl` disposable restore'da Supabase default ACL warning'lerini tasimaz; real staging warning `96` ve editorial privilege baseline `0` olarak ayrica izlenmelidir.
- Yeni revision, toplu rewrite, approval, publication, public serving switch ve production rollout icin ayrica acik onay gerekir.
