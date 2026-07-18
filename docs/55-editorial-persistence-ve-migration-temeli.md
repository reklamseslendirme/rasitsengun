# Editoryal Persistence ve Migration Temeli

## Kapsam

Faz 7A-1B-1, Faz 7A-1A'daki canonical editoryal yaşam döngüsünü iki Prisma provider'ında additive veri modeline dönüştürür. Bu faz gerçek staging veya production veritabanına migration uygulamaz, mevcut içerikleri backfill etmez ve public serving, index ya da sitemap davranışını değiştirmez.

## Veri Modeli

### EditorialItem

`EditorialItem`, içerik ailesi, canonical workflow status, nullable güncel revision numarası, optimistic `version`, public görünürlük izni ve creator/updater ilişkilerini taşır. `currentRevisionNumber` yalnız `NULL` veya pozitif, `version` en az `1` olabilir. Status/family ve queue sorguları için birleşik indeksler bulunur.

### EditorialRevision

`EditorialRevision`, başlık, özet, ana içerik, yapılandırılmış JSON metadata, hash, değişiklik özeti, kalite skorları ve `HUMAN | AI | IMPORT | SYSTEM` kaynağını immutable snapshot olarak temsil eder. `(editorialItemId, revisionNumber)` ve `(editorialItemId, id)` unique'dir. Skorlar `0-100` aralığındadır; `HUMAN` revision gerçek creator User FK'si olmadan yazılamaz.

Bu faz revision update servisi oluşturmaz. Sonraki persistence service yalnız append işlemi sunacak ve update/delete girişimlerini fail-closed reddedecektir. Veritabanı modeli bu sözleşme için tarihsel kayıt, hash ve unique revision temelini hazırlar.

### EditorialApproval

Her onay gerçek `reviewedByUserId` FK'sine ve belirli revision'a bağlıdır. Composite FK `(editorialItemId, editorialRevisionId) -> EditorialRevision(editorialItemId, id)` başka item'a ait revision'ın onaylanmasını DB seviyesinde engeller. `APPROVED`, `CHANGES_REQUESTED` ve `REJECTED` kararları ile invalidation zamanı korunur; eski onaylar fiziksel olarak silinmez.

### EditorialPublication

Yayın geçmişi `SCHEDULED`, `PUBLISHED`, `UNPUBLISHED`, `RETURNED_TO_REVIEW` ve `ARCHIVED` aksiyonlarını taşır. Publication revision aidiyeti approval ile aynı composite FK modeliyle korunur; actor zorunlu User FK'sidir. Aksiyon-zaman CHECK'i ve nullable unique `idempotencyKey`, service katmanındaki gate/idempotency uygulamasına temel sağlar.

## Target Link Mimarisi

Kontrolsüz `targetType + targetId` kullanılmadı. Tek `EditorialTargetLink` tablosunda her domain için ayrı nullable gerçek FK vardır:

| İçerik ailesi | Gerçek hedef FK |
| --- | --- |
| `PROGRAMMATIC_LANDING` | `CityServiceLanding` |
| `SERVICE_AREA` | `ServiceArea` |
| `ARTICLE` | `Article` |
| `FAQ` | `FAQ` |
| `GLOSSARY_TERM` | `GlossaryTerm` |
| `PETITION_TEMPLATE`, `DOCUMENT_TEMPLATE`, `COURT_DECISION`, `KNOWLEDGE_DOCUMENT`, `INTERNAL_NOTE` | `KnowledgeDocument` |

Exactly-one CHECK'i bir linkte yalnız tek hedef bulunmasını sağlar. Family-target CHECK'i doğru FK kolonunu zorunlu kılar. `(editorialItemId, contentFamily)` composite FK'si link family değerini item ile eşler. Item ve her hedef FK unique'dir. Hedef silme `RESTRICT` olduğu için public hedef silinerek editoryal tarihin sessizce kaybolması mümkün değildir.

KnowledgeDocument hedeflerinde family ile `sourceType` eşleşmesi Prisma tarafından composite FK olarak ifade edilemez. Sonraki persistence service bu eşleşmeyi registry üzerinden fail-closed doğrulayacaktır.

## SQLite ve PostgreSQL Parity

İki şemada beş model, beş enum, required/nullable alanlar, relation adları, unique kuralları ve indeksler aynıdır. PostgreSQL native enum ve JSONB kullanır. SQLite enumları TEXT olarak saklar; migration içindeki explicit CHECK constraint'leri yalnız sözleşmedeki değerleri kabul eder. Exactly-one, family-target, skor, HUMAN creator, publication timestamp ve composite FK kuralları iki provider migration'ında da uygulanır.

Prisma'nın datamodel içinde ifade edemediği CHECK constraint'leri migration SQL'inde açıkça tutulur. `test:editorial:schema-parity`, TypeScript domain değerleri, generated Prisma enumları ve iki schema model bloklarını birlikte doğrular.

## Migration Garantisi

Migration adı `20260717010000_add_editorial_workflow_persistence_foundation`'dır. Yalnız yeni enum, tablo, indeks, FK ve CHECK constraint ekler. Mevcut tablo/kolon rename veya drop, enum value silme, legacy row update ve backfill içermez.

Disposable SQLite kabulünde mevcut migration zinciri ve staging profilli seed önce uygulanmış, legacy tablo sayıları, row count'lar, SUPER_ADMIN sayısı, sitemap aday sayısı ve kritik içerik fingerprint'i alınmıştır. Yeni migration sonrası snapshot değişmemiş, editoryal tablolar boş kalmış ve 25 constraint/transaction kontrolü geçmiştir. Aktif `prisma/dev.db` checksum'ı değişmemiştir.

Disposable PostgreSQL kabulünde eski migration zinciri uygulanmış, staging seed iki migration aşaması arasında çalıştırılmış ve pre-migration dump alınmıştır. Yeni migration sonrası ikinci deploy no-op, Prisma drift sıfır, legacy snapshot değişmemiş ve editoryal tablolar boş kalmıştır. 25 constraint/transaction kontrolü geçmiş; post-migration dump ayrı disposable veritabanına restore edilerek kritik FK/CHECK constraint'leri ve Prisma query doğrulanmıştır. Mevcut project harness ile uyumlu pgvector PostgreSQL 16 container kullanılmıştır; gerçek staging PostgreSQL 17'ye write yapılmamıştır.

## Legacy Published İçerik Politikası

Bu migration mevcut `isPublished`, `isActive`, `indexMode`, sitemap veya public route alanlarını değiştirmez. Sahte lawyer approval, SYSTEM avukat, geriye dönük `approvedBy` veya uydurma AuditLog üretmez.

Sonraki backfill için seçenekler:

1. Legacy public serving korunur, editoryal item `REAPPROVAL_REQUIRED` eşdeğeri bir uygulama işaretiyle kuyruğa alınır.
2. İçerik, açık backfill başlayana kadar yalnız legacy sistemde kalır.
3. Backfill sonrası `IN_REVIEW` olur; geçiş süresinde ayrı legacy-public flag serving'i korur.

Önerilen güvenli başlangıç ikinci seçenektir. Dry-run planner duplicate target, orphan, family/sourceType mismatch ve hukuki onay eksiklerini raporlamadan gerçek backfill yapılmamalıdır.

## Rollback ve Restore

Migration additive olduğu için uygulama kodu önceki commit'e döndürülebilir. Veritabanı rollback gerektiğinde migration öncesi doğrulanmış dump restore edilir. Gerçek staging/production üzerinde otomatik table drop veya DOWN migration çalıştırılmaz. Yeni tabloların kontrollü drop'u yalnız disposable test ortamında kabul edilebilir.

## Release Gate

PASS:

- Editoryal domain contract
- SQLite ve PostgreSQL Prisma model foundation
- Disposable SQLite/PostgreSQL migration
- Schema parity
- FK, composite FK, unique ve CHECK kabulü
- PostgreSQL no-op, drift ve dump/restore

BLOCKED:

- Gerçek staging editoryal migration
- Gerçek staging backfill
- Editoryal persistence service
- Avukat onay merkezi DB entegrasyonu
- Legacy içerik reapproval
- AI batch generation
- Production editoryal migration

## Sonraki Faz

Faz 7A-1B-2; append-only revision, approval, publication gate ve target-link işlemlerini transaction içinde yöneten persistence service'i kurmalıdır. Aynı fazda yalnız read-only bir backfill planner hazırlanmalı; gerçek staging migration veya backfill ayrıca açık kullanıcı onayı, PostgreSQL 17 backup/restore kanıtı ve exact project identity guard olmadan çalıştırılmamalıdır.

## Faz 7A-1B-2 Tamamlanma Notu

Transaction persistence service, append-only revision islemi, optimistic concurrency, approval persistence, schedule/publish event'leri, publication gate entegrasyonu ve salt-okunur backfill planner eklendi. Bu dosyadaki schema ve migration temeli degistirilmedi. Detayli servis sozlesmesi ve test sonuclari `docs/56-editorial-persistence-service-ve-backfill-planner.md` belgesindedir.

## Faz 7A-1B-3A Gercek Staging Preflight Notu

Bu migration gercek staging uzerinde halen uygulanmamistir. Faz 7A-1B-3A yalniz salt-okunur staging preflight ve disposable restore kabuludur: staging'de editorial tablo sayisi `0`, pending migration mevcut, pre/post metadata degismezligi `pass`.

Public-schema dump disposable PostgreSQL 17 kopyasina restore edildi ve migration yalniz bu kopyaya uygulandi. Migration rows `4 -> 5`, editorial table count `5`, ikinci deploy no-op ve drift zero olarak dogrulandi. Gercek staging migration veya backfill write icin ayri acik onay ve migration oncesi taze dump gerekir.
