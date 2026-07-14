# Semantic Retrieval ve pgvector Tasarımı

## Mevcut Durum
Local development `prisma/schema.prisma` üzerinden SQLite datasource kullanır. Varsayılan örnek bağlantı `DATABASE_URL="file:./dev.db"` şeklindedir. Staging/production hedefi `prisma/postgresql/schema.prisma` üzerinden PostgreSQL datasource kullanır; `DATABASE_URL` ve `DIRECT_URL` ayrı yönetilir.

Hukuk Bilgi Merkezi tarafında `KnowledgeDocument`, `KnowledgeRevision`, `KnowledgeTag`, `KnowledgeDocumentTag` ve `KnowledgeChunk` modelleri vardır. Chunk modelinde `embeddingStatus` ve `embeddingMock` gibi hazırlık alanları bulunur, ancak gerçek vector kolonu veya ayrı embedding tablosu yoktur. Prisma schema bu fazda değiştirilmemiştir.

Mevcut production retrieval davranışı lexical'dır. Son lexical baseline:

- `Recall@1`: `96.6%`
- `Recall@3`: `96.6%`
- `Recall@5`: `96.6%`
- `MRR`: `0.966`
- `NO_SOURCES`: `100.0%`
- İlk kaynak doğruluğu: `79.3%`
- Duplicate aynı doküman chunk oranı: `40.9%`

Hybrid foundation test modu sentetik semantic sinyal kullanır. Son hybrid test:

- `Recall@5`: `100.0%`
- İlk kaynak doğruluğu: `86.2%`
- Duplicate aynı doküman chunk oranı: `19.8%`
- `NO_SOURCES`: `100.0%`

Bu değerler production semantic kalite kanıtı değildir; gerçek embedding saklama ve pgvector index henüz yoktur.

## Hedef Mimari
Hedef mimari dört katmandan oluşur:

1. Embedding üretimi: Onaylı ve indekslenmiş chunk metinleri provider üzerinden batch embedding'e gönderilir.
2. Embedding saklama: Model, dimension, provider, content hash ve embedding version bilgisiyle kalıcı saklama yapılır.
3. Hybrid candidate retrieval: Lexical adaylar ve vector adaylar ayrı toplanır, normalize edilir ve merkezi ağırlıklarla birleştirilir.
4. Grounded generation: Nihai diverse kaynak listesi AI asistana bağlam olarak verilir; kaynak yoksa provider çağrılmaz.

Hybrid ranker bu fazda hazırdır. Merkezi ağırlıklar varsayılan olarak lexical `0.58`, semantic `0.42` şeklindedir. Diversity katmanı önce her dokümandan en güçlü chunk'ı temsil eder, sonra kalan slotları kontrollü şekilde güçlü ikinci chunk'larla doldurur.

## Veri Modeli Seçenekleri

### 1. Chunk Tablosuna Doğrudan Embedding Alanı
Avantaj: Sorgu basit olur, chunk ve embedding tek kayıtta tutulur.

Risk: Prisma vector desteği sınırlı olduğu için `Unsupported("vector")` veya native SQL gerekir. Model/dimension değişimlerinde tabloyu büyütür ve migration riski artar.

Migration etkisi: `KnowledgeChunk` tablosuna vector alanı, model/dimension/version alanları ve ivfflat/hnsw index eklenir.

Prisma uyumu: Kısmi. Vector alanı genellikle Prisma Client ile doğrudan ergonomik kullanılmaz; raw SQL gerekir.

Geri alma: Feature flag kapatılır, index drop edilir, alanlar korunarak rollback yapılabilir. Fiziksel kolon silme ayrı ve riskli migration olmalıdır.

### 2. Ayrı Embedding Tablosu
Avantaj: Bir chunk için birden fazla provider/model/dimension saklanabilir. Backfill, versioning ve rollback daha temizdir.

Risk: Join ve raw SQL karmaşıklığı artar. Eski embedding temizlik politikası gerekir.

Migration etkisi: `KnowledgeChunkEmbedding` gibi ayrı tablo; `chunkId`, `provider`, `model`, `dimension`, `contentHash`, `embedding`, `isActive`, `createdAt` alanları ve vector index gerekir.

Prisma uyumu: Metadata Prisma ile yönetilebilir, vector araması raw SQL ile yapılır.

Geri alma: Yeni tablo devre dışı bırakılır veya `isActive=false` yapılır; chunk tablosuna dokunma riski azalır.

### 3. Prisma Unsupported / Native SQL Yaklaşımı
Avantaj: pgvector özellikleri Prisma'nın beklenmesini gerektirmeden kullanılabilir.

Risk: Type-safe sorgu azalır, migration SQL'i daha dikkatli review ister.

Migration etkisi: `CREATE EXTENSION IF NOT EXISTS vector`, vector kolon/table, index ve raw query helper gerekir.

Prisma uyumu: Schema'da `Unsupported("vector")` veya sadece raw SQL migration kullanılabilir.

Geri alma: Feature flag kapatma ve raw index/table rollback scriptleri gerekir.

### 4. Provider/Model Değişiminde Versioning
Avantaj: Model değiştiğinde eski embedding'ler silinmeden shadow comparison yapılabilir.

Risk: Storage maliyeti artar, aktif embedding seçim kuralı gerekir.

Migration etkisi: `provider`, `model`, `dimension`, `embeddingVersion`, `contentHash` ve `isActive` alanları zorunlu olur.

Prisma uyumu: Metadata alanları Prisma için normal string/int/boolean alanlarıdır.

Geri alma: Önceki aktif version tekrar seçilebilir.

### 5. Embedding Dimension Değişikliği
Avantaj: Yeni model daha iyi kalite/maliyet oranı sunabilir.

Risk: Aynı vector index içinde farklı dimension saklanamaz. Dimension migration ayrı backfill gerektirir.

Migration etkisi: Ayrı tablo seçeneğinde yeni dimension için paralel kayıt tutulabilir; doğrudan kolon seçeneğinde daha zor olur.

Prisma uyumu: Dimension metadata normal alandır; vector alanı raw SQL kontrol ister.

Geri alma: Eski model/dimension kayıtları aktif bırakıldıysa hızlı rollback mümkündür.

### 6. Yeniden İndeksleme Durumu
Avantaj: `embeddingStatus`, `indexStatus`, `tokenCount`, `chunkCount`, `lastIndexedAt` gibi alanlarla operasyon izlenebilir.

Risk: Kısmi başarısızlıklar durumunda stale/failed state doğru yönetilmezse retrieval eksik veya eski kaynak döndürebilir.

Migration etkisi: Mevcut hazırlık alanları kullanılabilir; embedding tablosunda ek status alanı gerekebilir.

Prisma uyumu: Normal enum/string alanlarıyla uyumludur.

Geri alma: `semanticRetrievalEnabled=false` ile lexical fallback yapılır.

### 7. Soft Delete ve Eski Embedding Temizliği
Avantaj: Silinen veya pasif kaynaklar retrieval'dan çıkarılır.

Risk: Eski aktif embedding'ler temizlenmezse pasif kaynak sızıntısı olur.

Migration etkisi: Embedding tablosunda `deletedAt` veya `isActive` gerekir; query her zaman document/chunk eligibility ile join etmelidir.

Prisma uyumu: Normal alanlarla uyumludur.

Geri alma: Soft delete kayıtları korunur, feature flag kapatılır.

## Önerilen Migration Zinciri
Henüz migration oluşturulmadı. Önerilen gelecek sıra:

1. PostgreSQL staging'de pgvector extension yetkisini doğrula.
2. Ayrı embedding tablosu tasarımını onayla.
3. `CREATE EXTENSION IF NOT EXISTS vector` ve tablo/index migration SQL'ini review et.
4. `SEMANTIC_RETRIEVAL_ENABLED=false` ile dual-read/shadow flag hazırla.
5. Dry-run backfill ile kaç chunk işlendiğini ve maliyet tahminini raporla.
6. Küçük batch backfill çalıştır.
7. Hybrid shadow evaluation ile lexical ve vector adaylarını metadata'ya yaz, kullanıcıya aktif etme.
8. Kalite karşılaştırması: Recall, top source, duplicate ratio, NO_SOURCES, latency, cost.
9. Kontrollü aktivasyon: önce admin/test kullanıcı, sonra public yüzde veya route bazlı.
10. Geri alma: flag kapat, lexical fallback'e dön, embedding kayıtlarını koru.

## Backfill Güvenliği
- Batch boyutu provider limitlerine ve maliyet limitine göre küçük başlamalıdır.
- Backfill idempotent olmalıdır; aynı `chunkId + contentHash + provider + model + dimension` duplicate üretmemelidir.
- Retry exponential backoff ile sınırlı olmalıdır.
- Rate limit ve günlük maliyet limiti hard stop ile korunmalıdır.
- Model ve dimension her kayıtta doğrulanmalıdır.
- Eski content hash görüldüğünde embedding stale sayılmalıdır.
- Kısmi başarısızlıkta başarılı kayıtlar korunmalı, failed kayıtlar tekrar denenebilmelidir.
- Resume cursor chunk id veya createdAt üzerinden tutulmalıdır.
- Maliyet; token/karakter sayısı, batch sayısı ve provider fiyatı ile raporlanmalıdır.
- Secret değerleri log, audit metadata veya client HTML'e çıkmamalıdır.

## Feature Flag Stratejisi
- `lexical`: Varsayılan production modu. Semantic provider kullanılmaz.
- `hybrid_shadow`: Vector adaylar hesaplanır ve kalite metadata'sı tutulur, kullanıcıya lexical sonuç döner.
- `hybrid_active`: Lexical ve semantic skorlar hybrid ranker ile birleştirilir.
- `semantic_disabled_fallback`: Provider hazır değilse, hata varsa veya kalite gate düşerse lexical fallback.

## Kalite Kabul Kriterleri
Mevcut test setiyle en az şu kapılar aranmalıdır:

- Recall düşmemeli.
- İlk kaynak doğruluğu iyileşmeli.
- Duplicate chunk oranı düşmeli.
- `NO_SOURCES` başarısı korunmalı.
- Excluded/pasif/taslak/arşivlenmiş kaynak sızıntısı `0` olmalı.
- Latency ve maliyet raporlanmalı.
- Production içerik setinde avukat onaylı örnekler ayrıca ölçülmeli.

## Açık Kararlar
Gerçek migration'dan önce şu kararlar gerekir:

- Production database türü ve provider'ı kesinleşti mi?
- pgvector extension açma yetkisi var mı?
- Embedding modeli hangisi olacak?
- Dimension kaç olacak?
- Günlük/aylık maliyet limiti nedir?
- Backfill hangi zaman aralığında çalışacak?
- Feature flag yönetimi nerede tutulacak?
- Rollback politikası ve kabul kriteri nedir?
- Ayrı embedding tablosu mu, chunk üstünde doğrudan kolon mu seçilecek?
- Shadow evaluation süresi kaç gün/soru seti olacak?

## Bu Fazda Yapılmayanlar
- Prisma schema değişmedi.
- Migration oluşturulmadı veya uygulanmadı.
- pgvector extension açılmadı.
- Production DB, Supabase veya Vercel'e dokunulmadı.
- Gerçek OpenAI/embedding çağrısı yapılmadı.
- Kalıcı embedding saklama ve backfill yapılmadı.

## 2026-07-14 Uygulama Durumu
Bu tasarim fazindan sonra PostgreSQL-only pgvector shadow storage altyapisi hazirlandi:

- Migration dosyasi: `prisma/postgresql/migrations/20260714010000_pgvector_semantic_shadow_storage/migration.sql`
- PostgreSQL schema modeli: `KnowledgeChunkEmbedding`
- Vector kolonu: dimension sabitlemeyen `vector`
- Prisma temsili: `Unsupported("vector")`
- Unique anahtar: `chunkId + provider + model + contentHash`
- Query filtresi: aktif chunk, yayinlanmis/indexlenmis/RAG kullanilabilir dokuman, provider, model, dimension, READY status ve guncel chunk content hash
- ANN index: ertelendi; model/dimension karari kesinlesmeden HNSW/IVFFLAT eklenmedi

Bu migration uygulanmadi. Local SQLite schema degismedi. Production DB, Supabase, OpenAI embedding, gercek backfill, deploy ve push yapilmadi.

Runtime varsayilanlari:

- `SEMANTIC_RETRIEVAL_ENABLED=false`
- `RETRIEVAL_MODE=lexical`
- `hybrid_shadow` yalniz acik flag ile metadata uretmek icindir ve kullanici sonucunu degistirmez
- `hybrid_active` kod sozlesmesi olarak hazirdir, production rollout icin kapali kalmalidir
- Presentation mode her zaman lexical davranir

Dry-run backfill plani fixture/dependency tabanlidir; provider cagrisi ve DB write yapmaz. Gercek rollout oncesi disposable veya staging PostgreSQL + pgvector smoke testi, model/dimension karari, maliyet limiti ve rollback plani gerekir.

## 2026-07-14 Disposable pgvector Smoke Sonucu
Project-scoped Docker ortaminda `pgvector/pgvector:pg16` image'i ile disposable PostgreSQL + pgvector smoke testi tamamlandi:

- Local host: `127.0.0.1`
- Test portu: `55439`
- Container: `rasit-sengun-pgvector-test-db`
- Network: `rasit-sengun-pgvector-test-net`
- Volume: `rasit-sengun-pgvector-test-data`
- Uygulanan migration sayisi: `4`
- `vector` extension: dogrulandi
- `KnowledgeChunkEmbedding` tablosu, vector kolonu, unique index ve foreign key: dogrulandi
- ANN/HNSW/IVFFLAT index bulunmadigi: dogrulandi
- Gercek vector insert/upsert ve exact cosine `<=>` sorgusu: dogrulandi
- Ikinci `prisma migrate deploy`: no-op olarak dogrulandi
- Test sonunda container ve volume temizlendi

Bu test gercek embedding kalitesini kanitlamaz. Production DB, Supabase, OpenAI embedding, gercek backfill, deploy ve push yapilmadi.

## 2026-07-14 Resumable Backfill ve Shadow Sonucu

Tasarımın backfill katmanı schema değişikliği olmadan uygulanmıştır:

- Execution modları: `plan`, `mock_write`, kapalı `provider_write`
- Varsayılan mod: `plan`
- Batch size: `4`
- Maksimum retry: `2`
- Cursor: sabit chunk kimliği, batch/success/failure sayaçları, retry kimlikleri ve provider/model/dimension/format version
- Idempotency: aynı `chunkId + provider + model + contentHash` tekrar işlenmez
- Stale: yeni hash yeni version row üretir, eski sürüm korunur
- Rollback: önce retrieval `lexical`, sonra provider/model filtresi, sonra backfill durdurma; migration rollback otomatik değildir

Disposable sonuçta 20 eligible chunk yazılmış, ikinci çalıştırmada write/provider çağrısı yapılmamış ve tek içerik değişikliğinde yalnız tek yeni embedding sürümü oluşmuştur. Production/staging rollout yapılmamıştır.
