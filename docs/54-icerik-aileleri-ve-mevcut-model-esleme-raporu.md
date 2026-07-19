# İçerik Aileleri ve Mevcut Model Eşleme Raporu

## Denetim Özeti

SQLite ve PostgreSQL şemaları ilgili içerik modellerinde senkrondur. ContentDraft service, article, FAQ, glossary, calculator ve city-service landing hedeflerine aktarım yapar. KnowledgeDocument ayrı approval/revision temeline sahiptir. Diğer public modeller çoğunlukla `isPublished` boolean'ı ile çalışır ve ortak revision/onay zinciri taşımaz. Bu faz schema, migration, seed veya gerçek veri değiştirmedi.

## A. Programatik İçerik

| İçerik | Mevcut model | Status/yayın | Owner/onay/revision | Eksik ve katılım | Migration |
| --- | --- | --- | --- | --- | --- |
| Şehir + hizmet landing | `CityServiceLanding` + `SeoContentBlock` | `isActive`, `indexMode`, skorlar | Owner/onay/revision yok; City + ServiceArea FK var | Workflow, approved revision, schedule ve risk/source bağı | Gerekli |
| Şehir hub | `City` + bloklar | `isActive` | Owner/onay/revision yok | Ayrı public hub lifecycle yok | Public hub açılırsa gerekli |
| Hizmet hub | `ServiceArea` + `ServiceSeoProfile` | `isPublished`, index/canonical | Owner/onay/revision yok | Boolean yayın ortak gate yerine geçmiyor | Gerekli |

Programatik kalite mevcutta `contentScore < 40` thin/noindex, 70 altı veya uniqueness 60 altı sitemap dışı kuralını uygular.

## B. Editoryal İçerik

| İçerik | Mevcut model | Status/yayın | Owner/onay/revision | Eksik | Migration |
| --- | --- | --- | --- | --- | --- |
| Makale | `Article` | `isPublished`, `publishedAt` | `authorId`; approval/revision yok | Canonical workflow, approval revision, schedule | Gerekli |
| Hizmet alanı | `ServiceArea` | `isPublished` | Yok | Author, approval, revision, schedule | Gerekli |
| SSS | `FAQ` | `isPublished` | ServiceArea FK; owner/onay yok | Approval, revision, source provenance | Gerekli |
| Hukuk sözlüğü | `GlossaryTerm` | `isPublished` | Yok | Approval, revision, source ve author | Gerekli |
| Dilekçe | `KnowledgeDocument.sourceType=PETITION` | `isPublished` | created/approved + revision var | Public template metadata ve URL/SEO hedefi yok | FK-safe hedef gerekli |
| Şablon | `KnowledgeDocument.sourceType=TEMPLATE` | `isPublished` | created/approved + revision var | Şablon türü/sürümü ve public hedef ayrımı | FK-safe hedef gerekli |

## C. Yargı Kararı İçeriği

Yargıtay, Danıştay, AYM ve AİHM için ayrı public model yoktur. `KnowledgeDocument.sourceType` değerleri `SUPREME_COURT`, `COUNCIL_OF_STATE`, `CONSTITUTIONAL_COURT`, `ECHR` olarak mevcuttur. Source adı/URL/tarih/otorite, created/approved ilişkileri ve KnowledgeRevision vardır.

Eksikler: typed esas/karar metadata, resmî kaynak zorunluluğu, public schema/SEO hedefi, güncel revision'a bağlı onay ve court-specific gate. Kontrolsüz JSON yerine KnowledgeDocument FK'si olan typed court target önerilir.

## D. Bilgi Tabanı

| İçerik | Model | Güçlü taraf | Eksik |
| --- | --- | --- | --- |
| Kanun/yönetmelik/resmî kaynak | `KnowledgeDocument` | Category/tag/source, approval, revision, soft delete | Canonical status ve approved revision bağı |
| Hukuk bilgi belgesi | `KnowledgeDocument` | Revision/indexing alanları | Public/editorial yayın ile RAG publish ayrımı |
| İç not | `KnowledgeDocument NOTE` veya `KnowledgeSource` | Private/RAG temeli | Public default ve AI usage policy ayrımı |
| Legacy RAG kaynağı | `KnowledgeSource` + `KnowledgeChunk` | Chunk/source altyapısı | Typed workflow, approval ve revision zayıf |

## E. AI Taslak ve Revizyon

`ContentDraft` target type/id, şehir/hizmet FK'leri, generated alanlar, risk notları, status, reviewer, approver ve publishedAt taşır.

| Mevcut status | Canonical öneri |
| --- | --- |
| `AI_DRAFT` | `AI_DRAFT` |
| `EDITOR_REVIEW` | `IN_REVIEW` |
| `LAWYER_REVIEW` | `IN_REVIEW` + review stage metadata |
| `APPROVED` | `APPROVED` |
| `PUBLISHED` | `PUBLISHED` |
| `REJECTED` | Düzeltme nedeni varsa `CHANGES_REQUESTED`, aksi hâlde manuel sınıflandırma |
| `ARCHIVED` | `ARCHIVED` |

Mevcut action server-side rol kontrolü ve approve-before-publish kapısı içerir. Eksikler: revision tablosu, approved revision ID, approvedAt ve schedule. `targetId` generic string FK sağlamaz; yeni ailelerle büyütülmemelidir.

## SEO, Sitemap, Audit ve URL

`ServiceSeoProfile`, `SeoContentBlock`, `SeoAuditIssue` ve `SeoMeta` teknik SEO alanlarını taşır. Sitemap yayımlanmış public içerik ve 70/60 eşiklerini geçen INDEX landing'leri alır; noindex path'leri çıkarır. `AuditLog` generic event kaydı sağlar ancak typed editorial event zinciri yoktur. Slug alanları model bazında unique'dir; merkezi URL registry yoktur. `publishedAt` alanları gerçek schedule state'i değildir.

`CalculatorTool` public açıklama/SEO/disclaimer içeriği taşır ve mevcut ContentDraft publish hedefidir; requested registry'nin ana listesinde ayrı family bulunmadığı için Faz 7A-1A'da yeni family eklenmedi. Faz 7A-1B öncesi calculator açıklamasının `SERVICE_AREA` benzeri public lifecycle mı yoksa ayrı `CALCULATOR_TOOL` family mi olacağı kararlaştırılmalıdır.

`AIConversation` ve `AIMessage` kullanıcı görüşme kayıtlarıdır; yayımlanabilir editoryal içerik değildir. `AISetting` provider/configuration kaydıdır. KnowledgeChunk/embedding kayıtları türetilmiş indeks verisidir. Bu modeller publication workflow'a target olarak alınmamalı; yalnız kaynak, audit veya RAG kullanım politikalarıyla ilişkilendirilmelidir.

## Polymorphic Risk

Tek `targetType + targetId` mega tablo DB foreign key, cascade ve orphan kontrolünü kaybettirir. Mevcut `ContentDraft.targetId` geçiş alanı olarak tutulabilir; yeni omurga bunun üzerine kontrolsüz genişletilmemelidir.

## Faz 7A-1B Migration Önerisi

1. `EditorialItem`: canonical status, family, current revision, creator ve lifecycle timestamps.
2. `EditorialRevision`: item FK, revision number, source type, snapshot/hash, change summary ve creator FK.
3. `EditorialApproval`: item + revision + approver FK, approval/rejection/change-request zaman ve nedeni.
4. `EditorialPublication`: item + revision FK, scheduled/published/archived zamanları, index mode ve gate snapshot.
5. Domain-specific target linkleri: `EditorialArticleTarget`, `EditorialServiceAreaTarget`, `EditorialFaqTarget`, `EditorialGlossaryTarget`, `EditorialLandingTarget`, `EditorialKnowledgeDocumentTarget`; item ve hedef tarafında unique gerçek FK.
6. Court decision/template public hedefleri için typed metadata ve KnowledgeDocument FK'si.

Bu yapı FK'sız polymorphic targetId yerine domain-specific ilişkileri tercih eder. Bir item'ın tek target linki transaction ve disposable acceptance testleriyle garanti edilmelidir.

## Backfill ve Rollback

ContentDraft statusları mapping ile taşınır. `approvedById` mevcutsa approval oluşturulur; `approvedAt` yoksa tarih uydurulmaz ve yeniden onay işareti kullanılır. Mevcut `isPublished=true` kayıtlar görünürlük kaybı olmadan “legacy published, next edit reapproval required” stratejisiyle alınır. KnowledgeRevision snapshotları, CityServiceLanding/blok ilişkileri ve slug unique kuralları korunur.

Migration önce disposable PostgreSQL 17 üzerinde uygulanmalı; ikinci deploy no-op, drift, FK, backfill sayıları, revision hashleri, orphan=0 ve dump/restore doğrulanmalıdır. İlk migration eski alanları silmemeli; dual-read bitmeden rollback yolu korunmalıdır.

Gerçek staging migration/backfill için ayrıca açık kullanıcı onayı, güncel backup/restore kanıtı, exact project-ref guard, bakım penceresi ve rollback komutu gerekir. En yüksek veri kaybı riskleri approval tarihinin olmaması, boolean publish'in onay sanılması, generic target orphanları, JSON snapshot farkları, slug collision ve legacy public içeriğin yanlışlıkla noindex/unpublish edilmesidir.

## Faz 7A-1B-1 Uygulama Sonucu

Önerilen omurga additive olarak uygulandı. Ayrı target tabloları yerine aynı güvenlik düzeyini sağlayan tek typed `EditorialTargetLink` seçildi: her domain için ayrı gerçek nullable FK, exactly-one CHECK, family-target CHECK, item-family composite FK ve her iki tarafta unique constraint vardır. Generic `targetType + targetId` kullanılmadı.

Legacy kayıtlar backfill edilmedi ve mevcut public davranış değişmedi. Disposable SQLite/PostgreSQL kabulü, schema parity, composite FK, orphan/duplicate/family mismatch, skor, actor, transaction, drift ve dump/restore testleri tamamlandı. Gerçek staging migration ve legacy reapproval hâlâ blokludur.

## Faz 7A-1B-2 Servis ve Planner Sonucu

Target family eslesmesi servis katmaninda da fail-closed dogrulanir. `KnowledgeDocument.sourceType` petition, template, court decision, knowledge document ve internal note aileleri icin family uyumuna baglandi; internal note public visibility ile olusturulamaz. Dry-run planner CityServiceLanding, ServiceArea, Article, FAQ, GlossaryTerm ve KnowledgeDocument kayitlarini salt-okunur analiz eder; legacy public kayitlari otomatik approved saymaz ve `LEGACY_PUBLIC_REAPPROVAL_REQUIRED` olarak isaretler.

## Faz 7A-1B-3A Gercek Staging Snapshot Sonucu

Gercek staging snapshot'inda editable/public legacy aileleri salt-okunur sayildi: CityServiceLanding `3`, ServiceArea `52`, Article `3`, FAQ `4`, GlossaryTerm `6`, KnowledgeDocument `0`, ContentDraft `0`. Duplicate slug adayi ve orphan adayi `0` bulundu.

Read-only planner yalniz disposable restore kopyasinda calisti ve toplam `68` legacy public kaydi `LEGACY_PUBLIC_REAPPROVAL_REQUIRED` saydi. Bu sonuc mevcut `isPublished`/`isActive` kayitlarin canonical approved kabul edilemeyecegini ve gercek backfill oncesi avukat reapproval politikasinin zorunlu oldugunu netlestirir.

## Faz 7A-1B-4A Manifest Mapping Sonucu

Gercek staging uzerinde salt-okunur manifest analizi family mapping'i ayni sozlesmeyle dogruladi. `68` public legacy aday icin canonical family dagilimi existing model dagilimiyla uyumludur: programmatic landing `3`, service area `52`, article `3`, FAQ `4`, glossary term `6`, knowledge document `0`.

Manifest generic `targetType + targetId` uretmez. Her entry typed target kind kullanir ve raw ID, title, slug, URL, body, e-posta veya user ID tasimaz. Public legacy kayitlar `IN_REVIEW` + `IMPORT` initial revision onerisi alir; approval/publication onerisi `0` kalir ve legacy public serving avukat reapproval tamamlanana kadar korunur.
