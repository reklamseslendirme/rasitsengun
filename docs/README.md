# LegalOS Master Blueprint v1.0

## 1. Amaç
Bu indeks, Av. Raşit ŞENGÜN Hukuk Platformu'nun uzun vadeli LegalOS mimarisine dönüşümü için hazırlanan tüm blueprint dokümanlarını tek yerden erişilebilir hale getirir.

## 2. Mevcut Durum
Mevcut proje; public site, admin panel, CRM, müvekkil paneli, SEO motoru, programmatic SEO, AI içerik akışı, provider-backed kaynaklı public AI asistan, RAG kalite baseline'ı, hybrid semantic retrieval foundation, Hukuk Bilgi Merkezi, hesaplama araçları, presentation mode ve production hazırlıkları içeren geniş bir MVP/Beta adayıdır. Storage provider altyapısı ve gerçek Cloudflare R2 staging kabulü tamamlanmıştır; production storage ve gerçek mail provider doğrulaması bekler.

## 3. Hedef Mimari
Hedef mimari; SEO, AI, CRM, knowledge graph, müvekkil paneli, içerik fabrikası, entegrasyonlar ve güvenlik katmanlarını tek LegalOS çekirdeğinde birleştiren modüler bir hukuk platformudur. Dokümanlar, tek avukat markasından başlayıp ileride çoklu ofis/SaaS potansiyeline uzanabilecek bir yol haritası sunar.

## 4. Ana Modüller
- [00 - Vizyon](./00-vizyon.md): ürün vizyonu ve LegalOS hedefi.
- [01 - Sistem Mimarisi](./01-sistem-mimarisi.md): katmanlar ve modüller.
- [02 - Veritabanı Mimarisi](./02-veritabani-mimarisi.md): Prisma modelleri ve veri sahipliği.
- [03 - Admin Paneli](./03-admin-paneli.md): admin modülleri ve RBAC yaklaşımı.
- [04 - Müvekkil Paneli](./04-muvekkil-paneli.md): client panel hedefi.
- [05 - CRM Akışları](./05-crm-akislari.md): visitor-to-case pipeline.
- [06 - SEO Motoru](./06-seo-motoru.md): metadata, schema, sitemap ve noindex.
- [07 - Programmatic SEO](./07-programmatic-seo.md): şehir+hizmet landing sistemi.
- [08 - Knowledge Graph](./08-knowledge-graph.md): hedef bilgi grafı tasarımı.
- [09 - AI Motoru](./09-ai-motoru.md): public AI ve admin AI ayrımı.
- [10 - Content Factory](./10-content-factory.md): AI taslak ve onaylı yayın akışı.
- [11 - Hesaplama Araçları](./11-hesaplama-araclari.md): araçlar, SEO ve CRM bağlantısı.
- [12 - Entegrasyonlar](./12-entegrasyonlar.md): OpenAI, mail, WhatsApp, storage, analytics.
- [13 - Güvenlik ve KVKK](./13-guvenlik-kvkk.md): RBAC, audit, consent ve veri riski.
- [14 - Production Vercel PostgreSQL](./14-production-vercel-postgresql.md): staging/production stratejisi.
- [15 - Roadmap](./15-roadmap.md): fazlı ilerleme planı.
- [16 - Teknik Borç ve Riskler](./16-teknik-borc-ve-riskler.md): açık teknik borçlar ve öncelikler.
- [17 - RAG Kalite ve Değerlendirme](./17-rag-kalite-ve-degerlendirme.md): lexical retrieval baseline'ı, metrikler ve kalite kapıları.
- [18 - Semantic Retrieval ve pgvector Tasarımı](./18-semantic-retrieval-ve-pgvector-tasarimi.md): hybrid foundation, future pgvector migration ve backfill kararları.
- [19 - pgvector Shadow ve Backfill Operasyonu](./19-pgvector-shadow-ve-backfill-operasyonu.md): hazirlanan PostgreSQL shadow storage, semantic store, dry-run backfill ve rollout sinirlari.
- [20 - Local pgvector Smoke Testi](./20-local-pgvector-smoke-testi.md): disposable Docker PostgreSQL + pgvector migration ve semantic store smoke sonucu.
- [21 - Semantic Backfill ve Shadow Değerlendirme](./21-semantic-backfill-ve-shadow-degerlendirme.md): resumable runner, mock-write, retry/cursor, shadow kabul kapıları ve rollback prosedürü.
- [22 - Local Kabul ve Demo Kapanışı](./22-local-kabul-ve-demo-kapanisi.md): public, admin ve müvekkil paneli route smoke kapsamı, presentation mode sınırları, demo düzeltmeleri ve production'a bırakılan işler.
- [23 - Yetkilendirme ve Veri İzolasyonu](./23-yetkilendirme-ve-veri-izolasyonu.md): server-side RBAC, müvekkil ownership, güvenli belge indirme, presentation fail-closed ve saldırı senaryosu testleri.
- [24 - Kritik İş Akışları ve Veri Bütünlüğü](./24-kritik-is-akislari-ve-veri-butunlugu.md): transaction, idempotency, status geçişleri, storage compensation ve operasyon sınırları.
- [25 - Local Backup, Restore ve Operasyon Dayanıklılığı](./25-local-backup-restore-ve-operasyon-dayanikliligi.md): local snapshot, verify, restore rehearsal, reconciliation, retention ve sistem sağlığı.
- [26 - Local Belge Path Onarım Planı](./26-local-belge-path-onarim-plani.md): güvenli normalizasyon, missing-file sınıflandırması, gerçek backup kabulü ve disposable repair rehearsal.
- [27 - Eksik Local Belgeler Remediation Planı](./27-eksik-local-belgeler-remediation-plani.md): eksik demo belge metadata sınıflandırması, güvenli arama kökleri ve disposable cleanup provası.
- [28 - Tam Yerel Ürün Kapanışı](./28-tam-yerel-urun-kapanisi.md): onaylı aktif local demo metadata cleanup, backup/rollback bilgisi ve temiz local belge/storage kabul sonucu.
- [29 - Staging ve Production Readiness](./29-staging-production-readiness.md): ortam topolojisi, readiness sınıflandırması, PostgreSQL/storage/mail/auth/backup/domain rollout planı.
- [30 - Environment ve Secret Sözleşmesi](./30-environment-ve-secret-sozlesmesi.md): env kategorileri, fail-closed kontroller, secret redaction ve staging/production ayrımı.
- [31 - Staging Kabul Matrisi](./31-staging-kabul-matrisi.md): staging'e geçildiğinde çalıştırılacak DB, storage, mail, auth, workflow, public ve AI kabul testleri.
- [32 - PostgreSQL Migration Kabul Provası](./32-postgresql-migration-kabul-provasi.md): disposable PostgreSQL migration, drift, seed, workflow, pgvector ve backup/restore sonucu.
- [33 - Staging PostgreSQL Runbook](./33-staging-postgresql-runbook.md): gerçek staging credential sözleşmesi, migration sırası, durdurma ve rollback kriterleri.
- [47 - Gercek Staging PostgreSQL Kabulu](./47-gercek-staging-postgresql-kabulu.md): Supabase PostgreSQL 17 kimlik kilidi, 4/4 migration, seed, workflow/concurrency, dump ve disposable restore kaniti.

## 5. Veri Akışı
Okuma akışı önce vizyon ve sistem mimarisiyle başlar, ardından veritabanı, CRM, SEO, programmatic SEO, AI ve production belgeleriyle derinleşir. Roadmap ve teknik borç belgeleri, uygulama planı ve önceliklendirme için son referans katmanı olarak kullanılmalıdır.

## 6. Riskler
Belgeler hedef mimariyi tarif ederken mevcut eksikleri saklamaz. Supabase staging PostgreSQL migration/restore ve Cloudflare R2 EU staging private storage kabulleri tamamlanmıştır; production PostgreSQL/PITR ve production storage ayrıdır. OpenAI production doğrulaması, OCR, gerçek embedding backfill, mail worker/cron, WhatsApp, monitoring ve gerçek KVKK metinleri henüz tamamlanmış kabul edilmemelidir. RAG kalite baseline'ı ve hybrid test sentetik fixture ile çalışır; production içerik doğrulaması ayrıca yapılmalıdır.

## 7. Sonraki Adımlar
Blueprint dokümanları ekip ve avukat tarafından okunup onaylanmalıdır. Staging PostgreSQL ve staging private storage kabulleri tamamlandı; sırada gerçek staging SMTP, production storage, embedding backfill planı, production içerikle RAG kalite seti ve production blocker entegrasyonları vardır. Güncel referans belgeleri `29`, `30`, `31`, `33`, `47` ve `48` numaralı dokümanlardır.
# Faz 6C-2D-1 Ek Belgeler

- [34 - Internete Acilma Guvenlik Katmani](./34-internete-acilma-guvenlik-katmani.md): merkezi security headers, CSP, request ID, health/readiness, robots ve release preflight davranisi.
- [35 - Private Beta Release Gate](./35-private-beta-release-gate.md): pass/warning/blocked/deferred release gate alanlari ve mevcut blokajlar.
- [36 - Browser Mobil Kabul Matrisi](./36-browser-mobil-kabul-matrisi.md): staging kabulunde uygulanacak cihaz, tarayici ve kritik akis kontrol matrisi.

Internet exposure, staging PostgreSQL ve staging private storage kabulü hazırdır; ancak production DB/PITR, production private storage bucket, SMTP allowlist, monitoring provider, KVKK hukukçu onayı, DNS ve browser/mobile staging kabul testleri tamamlanmadan production-ready sayılmaz.

# Faz 6C-2D-2 Ek Belgeler

- [37 - Monitoring ve Incident Response](./37-monitoring-ve-incident-response.md): provider-neutral monitoring ve teknik incident response runbook.
- [38 - Observability Event Sozlesmesi](./38-observability-event-sozlesmesi.md): event alanlari, kategoriler, redaction ve provider sozlesmesi.
- [39 - Monitoring Provider Secim Matrisi](./39-monitoring-provider-secim-matrisi.md): gelecek monitoring saglayicisi icin degerlendirme kriterleri.

# Faz 6C-2D-3 Ek Belgeler

- [40 - Distributed Rate Limit Provider Secim Matrisi](./40-distributed-rate-limit-provider-secim-matrisi.md): gercek dagitik rate-limit provider secimi icin kriterler.
- [41 - Rate Limit ve Abuse Response](./41-rate-limit-ve-abuse-response.md): brute-force, form spam, AI maliyet, upload, export ve provider outage runbook'u.
- [42 - Rate Limit Policy Sozlesmesi](./42-rate-limit-policy-sozlesmesi.md): merkezi policy katalogu, fail mode ve guvenli key sozlesmesi.
- [49 - Upstash Distributed Rate Limit Provider](./49-upstash-distributed-rate-limit-provider.md): REST/TLS adapter, atomik sayaç/TTL, offline testler, env ve staging kabul sınırları.
- [50 - Gerçek Upstash Staging Rate Limit Kabulü](./50-gercek-upstash-staging-rate-limit-kabulu.md): gerçek staging PING, atomicity, concurrency, auth, redaction, cleanup ve release gate kanıtı.
- [51 - Staging Ana Yönetici Provisioning](./51-staging-admin-provisioning.md): staging-only identity guard, runtime parola, idempotent SUPER_ADMIN upsert, audit ve production ayrımı.
- [52 - Birleşik İçerik Yaşam Döngüsü](./52-birlesik-icerik-yasam-dongusu.md): canonical status, transition, rol, revision, publication, source/risk ve index sözleşmesi.
- [53 - Avukat İçerik Onay Merkezi UX](./53-avukat-icerik-onay-merkezi-ux-sozlesmesi.md): avukat kuyruğu, detay, risk/source/revision görünümü ve teknik yönetici ayrımı.
- [54 - İçerik Aileleri ve Model Eşleme](./54-icerik-aileleri-ve-mevcut-model-esleme-raporu.md): mevcut model denetimi, FK riskleri ve Faz 7A-1B migration önerisi.
- [55 - Editoryal Persistence ve Migration Temeli](./55-editorial-persistence-ve-migration-temeli.md): additive editorial modelleri, typed target link ve disposable migration kabulü.
- [56 - Editoryal Persistence Service ve Backfill Planner](./56-editorial-persistence-service-ve-backfill-planner.md): transaction servisleri, approval/publish persistence ve dry-run planner.
- [57 - Gercek Staging Editorial Preflight ve Restore](./57-gercek-staging-editorial-preflight-ve-restore.md): read-only staging preflight, public-schema dump, disposable restore ve planner kabulü.
- [59 - Gercek Staging Editorial Privilege Analizi](./59-gercek-staging-editorial-privilege-analizi.md): real staging editoryal tablolar icin PUBLIC/anon/authenticated, schema, sequence, RLS, policy ve default ACL salt-okunur analizi.

Rate-limit altyapısı provider-neutral kalırken Upstash Redis adapter'ı, offline testleri ve onaylı gerçek staging kabulü tamamlandı. Staging rate-limit gate `pass`; local/test memory provider production için yeterli değildir ve production proxy/credential/quota/remote acceptance ayrı `blocked` kalır.

# Faz 6C-2B-1 Ek Belgeler

- [43 - S3-Compatible Private Storage Kabul Provasi](./43-s3-compatible-private-storage-kabul-provasi.md): disposable MinIO private bucket, provider smoke, compensation, reconciliation ve outage kabul sonucu.
- [44 - Staging Private Storage Runbook](./44-staging-private-storage-runbook.md): gercek staging private bucket icin gerekli alanlar, least-privilege ve durdurma kriterleri.
- [48 - Gerçek Cloudflare R2 Staging Kabulü](./48-gercek-cloudflare-r2-staging-kabulu.md): EU private bucket, provider-specific anonymous deny, object işlemleri, compensation, reconciliation, least privilege ve cleanup kanıtı.

Storage foundation disposable MinIO ve gerçek Cloudflare R2 EU staging bucket ile doğrulanmıştır. Staging storage release gate `pass`; production bucket, versioning/lifecycle ve backup/export ayrı blokajdır.
# Faz 6C-2D-1 Ek Belgeler

- [34 - Internete Acilma Guvenlik Katmani](./34-internete-acilma-guvenlik-katmani.md): merkezi security headers, CSP, request ID, health/readiness, robots ve release preflight davranisi.
- [35 - Private Beta Release Gate](./35-private-beta-release-gate.md): pass/warning/blocked/deferred release gate alanlari ve mevcut blokajlar.
- [36 - Browser Mobil Kabul Matrisi](./36-browser-mobil-kabul-matrisi.md): staging kabulunde uygulanacak cihaz, tarayici ve kritik akis kontrol matrisi.

Internet exposure, staging PostgreSQL ve staging private storage kabulü hazırdır; ancak production DB/PITR, production private storage bucket, SMTP allowlist, monitoring provider, KVKK hukukçu onayı, DNS ve browser/mobile staging kabul testleri tamamlanmadan production-ready sayılmaz.
# Faz 6C-2C-1 Ek Belgeler

- [45 - SMTP Mailpit Kabul Provasi](./45-smtp-mailpit-kabul-provasi.md): disposable Mailpit, allowlist, header injection, outage ve mail observability kabul sonucu.
- [46 - Staging SMTP ve Domain Runbook](./46-staging-smtp-ve-domain-runbook.md): gercek staging SMTP on kosullari, domain authentication ve durdurma kriterleri.

Mail foundation disposable Mailpit ile dogrulanmistir. Gercek staging SMTP, TLS, recipient allowlist, SPF/DKIM/DMARC ve delivery/bounce gorunurlugu tamamlanmadan mail release gate `pass` sayilmaz.

# Faz 7A-1B-1 Ek Belgesi

- [55 - Editoryal Persistence ve Migration Temeli](./55-editorial-persistence-ve-migration-temeli.md): additive workflow modelleri, typed target link, composite FK, SQLite/PostgreSQL disposable kabulü ve gerçek staging blokajları.

# Faz 7A-1B-2 Ek Belgesi

- [56 - Editoryal Persistence Service ve Backfill Planner](./56-editorial-persistence-service-ve-backfill-planner.md): transaction servisleri, append-only revision, optimistic concurrency, approval/publish persistence, publication gate entegrasyonu ve salt-okunur backfill planner.

# Faz 7A-1B-3A Ek Belgesi

- [57 - Gercek Staging Editorial Preflight ve Restore](./57-gercek-staging-editorial-preflight-ve-restore.md): read-only staging preflight, public-schema dump, disposable PostgreSQL 17 restore, pending migration compatibility, drift zero ve read-only planner kabul sonucu.
- [59 - Gercek Staging Editorial Privilege Analizi](./59-gercek-staging-editorial-privilege-analizi.md): PUBLIC kok neden ayrimi, anon/authenticated privilege riski, RLS/policy yoklugu, default ACL future risk ve hardening blokaji.
- [60 - Editorial Security Hardening Migration](./60-editorial-security-hardening-migration.md): PostgreSQL-only editorial privilege hardening migration tasarimi, disposable PostgreSQL 17 kabul sonucu ve real staging remediation blokaji.
- [61 - Gercek Staging Editorial Security Hardening Rollout](./61-gercek-staging-editorial-security-hardening-rollout.md): real staging exact hardening deploy, post-migration privilege kabul, second no-op, drift zero ve kalan out-of-scope default ACL notu.
- [62 - Gercek Staging Editorial Backfill Manifesti](./62-gercek-staging-editorial-backfill-manifesti.md): `68` public legacy aday icin read-only deterministic sanitized manifest, checksum, batch plani, idempotency ve rollback gate'i.
- [63 - Editorial Legacy Backfill Executor](./63-editorial-legacy-backfill-executor.md): sanitized manifesti tuketen offline/disposable executor, `68/68/68/0/0` kabul sonucu, replay/resume/rollback/concurrency ve real staging write blokajlari.
- [64 - Gercek Staging Editorial Legacy Backfill Rollout](./64-gercek-staging-editorial-legacy-backfill-rollout.md): taze dump, disposable restore, gercek staging 7 batch backfill, replay, legacy/security degismezligi ve sonraki avukat onay merkezi blokajlari.
- [65 - Avukat Icerik Onay Merkezi Read-Only Foundation](./65-avukat-icerik-onay-merkezi-read-only.md): read-only queue/detay route'u, RBAC, no-mutation sozlesmesi ve gercek staging read acceptance sonucu.
- [66 - Editorial Revision ve Duzeltme Talebi Foundation](./66-editorial-revision-ve-duzeltme-talebi-foundation.md): feature-gated HUMAN revision, changes-request, idempotency, concurrency ve disposable PostgreSQL kabul sonucu.
- [67 - Gercek Staging Pilot Revision Analizi](./67-gercek-staging-pilot-revision-analizi.md): 68 IN_REVIEW item icin read-only deterministik aday secimi, exact offline Revision 2 manifesti, checksum ve pre/post write 0 kabul sonucu.
- [68 - Gercek Staging Pilot HUMAN Revision Rollout](./68-gercek-staging-pilot-human-revision-rollout.md): exact primary icin taze dump, disposable atomic/failure/concurrency kabulü, real staging Revision 2/HUMAN rollout, replay ve post-write restore sonucu.
