# Veritabanı Mimarisi

## 1. Amaç
Prisma veri modelinin LegalOS içindeki rolünü açıklamak ve mevcut SQLite geliştirme yapısından PostgreSQL production yapısına geçişte veri sahipliğini netleştirmek.

## 2. Mevcut Durum
Local geliştirme `prisma/schema.prisma` ile SQLite kullanır. Production hazırlığı için `prisma/postgresql/schema.prisma` ve ayrı migration klasörü vardır. Modeller CRM, SEO, AI, knowledge, hesaplama, audit, consent ve site ayarlarını kapsar.

## 3. Hedef Mimari
Hedef, PostgreSQL üzerinde normalize edilmiş operasyon verisi, JSON alanlarla esnek içerik/SEO metadata, ileride pgvector ile gerçek embedding ve RAG desteğidir. Kritik tablolarda audit, consent ve relation bütünlüğü korunmalıdır.

## 4. Ana Modüller
- `User`: admin, avukat, asistan, editor ve müvekkil kimliği.
- `LawyerProfile`: avukat biyografisi, baro, sicil, uzmanlık ve profil yayını.
- `Lead`: public formlardan, AI veya hesaplama araçlarından gelen talep.
- `Appointment`: randevu talebi, onay ve atama süreci.
- `ClientCase`: müvekkil dosyası, mahkeme, durum ve sorumlu avukat.
- `Document`: lead, müvekkil veya dosyaya bağlı belge metadata kaydı.
- `AIConversation`: public AI asistan konuşması, lead score ve risk bilgisi.
- `ContentDraft`: AI içerik üretim ve onay akışı.
- `City`, `ServiceArea`, `CityServiceLanding`: programmatic SEO çekirdeği.
- `CalculatorTool`, `CalculationResult`: hesaplama aracı ve sonuç kayıtları.
- `ConversionEvent`: dönüşüm hunisi olayları.
- `KnowledgeSource`, `KnowledgeChunk`: bilgi tabanı ve mock embedding alanı.
- `Task`, `InternalNote`, `Hearing`, `Notification`: operasyon yönetimi.
- `AuditLog`, `ConsentLog`: güvenlik, hesap verebilirlik ve KVKK izi.
- `SiteSetting`, `SeoMeta`: panelden yönetilen site ve SEO ayarları.

## 5. Veri Akışı
Visitor etkileşimi Lead, AIConversation veya CalculationResult üretir. Lead, Appointment ve ClientCase kayıtlarına dönüştürülebilir. Dosya operasyonlarında Document, Task, InternalNote, Hearing ve Notification ilişkileri oluşur. SEO tarafında ServiceArea ve CityServiceLanding verisi public rotalara, sitemap'e ve schema çıktısına dönüşür.

## 6. Riskler
- PostgreSQL migration production ortamında henüz canlı doğrulanmış değildir.
- JSON alanlar esnektir ancak veri sözleşmesi gevşerse bakım zorlaşır.
- KnowledgeChunk sadece `embeddingMock` taşır, gerçek vector index yoktur.
- Belge ve AI verileri özel nitelikli veri riski taşıyabilir.

## 7. Sonraki Adımlar
Production migration staging üzerinde test edilmeli, model bazlı veri sahipliği çıkarılmalı, pgvector stratejisi planlanmalı, silme/saklama politikaları KVKK metinleriyle uyumlu hale getirilmelidir.
