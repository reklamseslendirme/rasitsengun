# Birleşik İçerik Yaşam Döngüsü

## Amaç ve Sınır

Faz 7A-1A bütün içerik aileleri için saf TypeScript domain sözleşmesi tanımlar. Prisma schema, migration, seed, gerçek içerik, staging verisi veya harici AI provider değiştirilmedi. Mevcut tablo status alanları korunur; canonical durumlar sonraki migration için ortak dildir.

## Canonical Durumlar

| Durum | Anlam | Public yayın |
| --- | --- | --- |
| `IDEA` | Henüz taslak yok | Yasak |
| `AI_DRAFT` | AI/otomasyon taslağı, insan incelemesi yok | Yasak |
| `IN_REVIEW` | Editör veya avukat incelemesi | Yasak |
| `CHANGES_REQUESTED` | Avukat düzeltme istedi | Yasak |
| `APPROVED` | Hukuki onay var, teknik kapılar bekleniyor | Gate olmadan yasak |
| `SCHEDULED` | Onaylı ve teknik olarak hazır, yayın tarihi var | Tarih gelmeden yasak |
| `PUBLISHED` | Kamuya açık aktif sürüm | Publication gate zorunlu |
| `ARCHIVED` | Kamuya kapalı veya tarihsel kayıt | Yasak |

## Geçiş Matrisi

- `IDEA -> AI_DRAFT | IN_REVIEW`
- `AI_DRAFT -> IN_REVIEW | ARCHIVED`
- `IN_REVIEW -> CHANGES_REQUESTED | APPROVED | ARCHIVED`
- `CHANGES_REQUESTED -> AI_DRAFT | IN_REVIEW | ARCHIVED`
- `APPROVED -> SCHEDULED | PUBLISHED | IN_REVIEW | ARCHIVED`
- `SCHEDULED -> PUBLISHED | IN_REVIEW | ARCHIVED`
- `PUBLISHED -> IN_REVIEW | ARCHIVED`
- `ARCHIVED -> IN_REVIEW`

`PUBLISHED` hedefi yalnız merkezi publication gate üzerinden kullanılabilir. `IDEA`, `AI_DRAFT`, `IN_REVIEW`, `CHANGES_REQUESTED` ve `ARCHIVED` doğrudan yayımlanamaz.

## Roller ve Yetenekler

Mevcut roller değiştirilmez. `SUPER_ADMIN` bütün domain işlemlerini yönetebilir; hukuki onay yine ayrı revision/user/time kanıtı ister. `ADMIN` mevcut akışla uyumlu teknik yönetim ve onay yapabilir. `LAWYER` düzenler, düzeltme ister, hukuki onay verir ve planlar; doğrudan publish yapmaz. `EDITOR` taslak, review, teknik SEO ve kaynak işlemlerini yapar; approve/publish yapmaz. `ASSISTANT` taslak ve review hazırlığı yapar. `CLIENT` editoryal yetki taşımaz. AI yalnız taslak oluşturabilir.

Yetenekler: `create_draft`, `request_review`, `edit_content`, `request_changes`, `approve_legal_content`, `schedule_publication`, `publish_content`, `unpublish_or_archive`, `view_technical_seo`, `edit_technical_seo`, `manage_sources`, `view_audit_history`.

## Revizyon ve Onay

Her revizyon `revisionId`, sıra numarası, oluşturan kullanıcı, zaman, `HUMAN | AI | IMPORT | SYSTEM` kaynak türü ve değişiklik özeti taşır. Onay kaydı `legalApprovalRevisionId`, `approvedBy`, `approvedAt`, ret/düzeltme nedeni ve `publicationRevisionId` alanlarını ayırır.

Onay yalnız aynı revision için geçerlidir. Revision 4 onaylandıktan sonra revision 5 oluşursa eski onay taşınmaz; içerik yeniden `IN_REVIEW` durumuna dönmelidir. `approvedBy` veya `approvedAt` eksik onay geçersizdir.

## Publication Gate

Merkezi gate canonical status, güncel revision onayı, onaylayan kullanıcı/tarih, içerik puanı, özgünlük, kaynak gereksinimi, hukuki risk, teknik SEO, canonical, schema, slug, iç link, public görünürlük, schedule ve noindex kararını birlikte değerlendirir.

Güvenli varsayılan içerik puanı en az 70, özgünlük en az 60'tır. Typed blokajlar arasında `STATUS_NOT_APPROVED`, `LEGAL_APPROVAL_MISSING`, `APPROVER_USER_MISSING`, `APPROVAL_DATE_MISSING`, `APPROVED_REVISION_OUTDATED`, `CONTENT_SCORE_TOO_LOW`, `UNIQUENESS_SCORE_TOO_LOW`, `SOURCE_REQUIREMENTS_NOT_MET`, `LEGAL_RISK_UNRESOLVED`, `TECHNICAL_SEO_FAILED`, `CANONICAL_INVALID`, `SCHEMA_INVALID`, `SLUG_INVALID`, `INTERNAL_LINKS_INVALID`, `PUBLIC_VISIBILITY_DENIED`, `SCHEDULING_NOT_SUPPORTED`, `SCHEDULE_DATE_INVALID` ve `SCHEDULE_NOT_DUE` bulunur.

## Kaynak ve Risk

Kaynak türleri: `LAW`, `REGULATION`, `OFFICIAL_GAZETTE`, `COURT_DECISION`, `CONSTITUTIONAL_COURT_DECISION`, `ECHR_DECISION`, `OFFICIAL_GUIDANCE`, `INTERNAL_KNOWLEDGE`, `EDITOR_NOTE`, `OTHER`.

Risk seviyeleri `INFO`, `LOW`, `MEDIUM`, `HIGH`, `CRITICAL`; risk türleri kaynaksız hukuki iddia, eski kaynak, geçersiz atıf, sonuç garantisi, yanıltıcı süre, yargı alanı uyumsuzluğu, doğrulanmamış şehir bağlamı, duplicate içerik, kişisel veri ve reklam yasağıdır. Çözümlenmemiş `HIGH/CRITICAL`, sonuç garantisi, kişisel veri veya kaynaksız hukuki iddia yayını engeller.

## Index ve Sitemap

`AI_DRAFT`, `IN_REVIEW`, `CHANGES_REQUESTED`, `APPROVED`, `SCHEDULED` ve `ARCHIVED` index/sitemap dışında kalır. Yalnız `PUBLISHED`, gate'i geçen, public registry kaydı olan ve noindex zorlaması bulunmayan içerik `INDEX` olabilir.

Mevcut programatik eşikler korunur: `contentScore < 40` thin/noindex; `contentScore < 70` veya `uniquenessScore < 60` sitemap dışında. Avukat slug, canonical, schema JSON veya sitemap ayarını elle yönetmek zorunda değildir.

## AI Yayın Yasağı

AI aktörü yalnız `create_draft` yeteneğine sahiptir. AI onay veremez, revision onayını taşıyamaz, schedule veya publish çalıştıramaz. Yüksek kalite puanı insan hukuki onayı ve teknik gate yerine geçmez.

## Sonraki Faz

Faz 7A-1B önce disposable PostgreSQL üzerinde FK güvenli workflow/revision/approval/publication modellerini, backfill ve rollback provasını hazırlamalıdır. Açık kullanıcı onayı olmadan staging migration veya backfill çalıştırılmamalıdır.

## Faz 7A-1B-1 Kalıcılık Güncellemesi

FK güvenli persistence foundation tamamlandı. Canonical status ve content family değerleri SQLite/PostgreSQL Prisma enumlarıyla birebir eşlendi. Approval ve publication belirli revision'ın aynı item'a ait olduğunu composite FK ile doğrular; target bağlantısı gerçek domain FK'leri, exactly-one CHECK'i ve family-target CHECK'i kullanır.

Bu güncelleme lifecycle'ı public serving'e bağlamaz. Gerçek staging migration/backfill, append-only persistence service ve avukat onay merkezi entegrasyonu sonraki ayrı kapılardır. Detay `docs/55-editorial-persistence-ve-migration-temeli.md` belgesindedir.

## Faz 7A-1B-2 Servis Guncellemesi

Lifecycle artik transaction servisleriyle kalici tablolara guvenli yazilabilir: initial item/revision/target, append-only revision, review, approval, schedule, publish ve archive islemleri tek transaction icinde audit ile yurutulur. Yeni revision eski approval'i silmez; publication gate yalniz current revision approval'ini kabul eder. Bu guncelleme public serving, sitemap veya legacy status alanlarini degistirmez.
