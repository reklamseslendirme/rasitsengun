# pgvector Shadow ve Backfill Operasyonu

## 1. Amac
Bu belge, Hukuk Bilgi Merkezi icin hazirlanan PostgreSQL pgvector semantic shadow storage katmaninin guvenli operasyon sinirlarini tanimlar. Bu faz yalnizca altyapi ve dry-run planlama fazidir.

## 2. Hazir Olanlar
- PostgreSQL-only migration dosyasi: `prisma/postgresql/migrations/20260714010000_pgvector_semantic_shadow_storage/migration.sql`
- PostgreSQL schema modeli: `KnowledgeChunkEmbedding`
- Semantic store repository: `lib/ai/semantic-store.ts`
- Shadow orchestration: `lib/ai/semantic-shadow.ts`
- Retrieval mode sozlesmesi: `lib/ai/retrieval-mode.ts`
- Deterministik semantic content hash: `lib/ai/semantic-content-hash.ts`
- Dry-run backfill planlayici: `lib/ai/semantic-backfill-plan.ts`
- Test scriptleri: `test:semantic-store`, `test:semantic-shadow`, `semantic:backfill:plan`

## 3. Bilerek Uygulanmayanlar
- Production veya remote PostgreSQL migration uygulanmadi.
- Supabase, Vercel veya production DB baglantisi kullanilmadi.
- Gercek OpenAI embedding cagrisi yapilmadi.
- Gercek embedding backfill yapilmadi.
- Hybrid active production rollout acilmadi.
- HNSW veya IVFFLAT ANN index eklenmedi.
- 3010 portu, kalici server, deploy ve push islemlerine dokunulmadi.

## 4. Database Topolojisi
Local gelistirme SQLite schema ile devam eder:

- `prisma/schema.prisma`
- `DATABASE_URL=file:...`

Staging/production PostgreSQL schema ayri tutulur:

- `prisma/postgresql/schema.prisma`
- `prisma/postgresql/migrations`

pgvector modeli yalniz PostgreSQL schema icindedir. SQLite schema, presentation mode ve local build pgvector'a bagimli degildir.

## 5. Embedding Tablosu
`KnowledgeChunkEmbedding` ayri tablo olarak tasarlandi. Temel alanlar:

- `chunkId`
- `provider`
- `model`
- `dimension`
- `contentHash`
- `chunkContentHash`
- `embeddingFormatVersion`
- `embedding` (`vector`)
- `status`
- `errorCategory`
- `lastErrorAt`
- `metadata`
- `createdAt`
- `updatedAt`

Idempotency icin unique anahtar `chunkId + provider + model + contentHash` kombinasyonudur.

## 6. Semantic Query Sinirlari
Semantic store exact cosine distance icin pgvector `<=>` operatorunu kullanir. Query su filtreleri zorunlu tutar:

- Aktif chunk
- Yayinda, silinmemis, AI/asistan/RAG kullanilabilir dokuman
- `indexStatus = INDEXED`
- Provider, model ve dimension eslesmesi
- `status = READY`
- Embedding `chunkContentHash` degeri guncel chunk `contentHash` degeriyle eslesir

SQL `Prisma.sql` ile parametreli calisir. Ham vector, query embedding, API key, tam SQL veya provider request metadata'ya yazilmaz.

## 7. Feature Mode Davranisi
- `lexical`: varsayilan ve production-safe mod. Semantic provider/store kullanilmaz.
- `hybrid_shadow`: kullaniciya lexical sonuc doner; semantic/hybrid karsilastirma yalniz guvenli metadata olarak tutulabilir.
- `hybrid_active`: kod sozlesmesi hazirdir, ancak production icin kapali kalmalidir.

`SEMANTIC_RETRIEVAL_ENABLED` acik degilse her zaman lexical davranis korunur. Presentation mode her zaman lexical kalir.

## 8. Dry-run Backfill
`npm run semantic:backfill:plan` fixture tabanli plan uretir:

- Eligible, missing, stale, ready ve skipped chunk sayilari
- Batch size ve tahmini batch sayisi
- Tahmini karakter/token sayisi
- Resume cursor
- Idempotency key alanlari
- `writesPlanned=false`
- `providerCallsPlanned=false`
- `costEstimate=not_calculated`

Komut provider cagrisi, DB write, migration veya production baglantisi yapmaz.

## 9. Rollout Oncesi Zorunlu Kararlar
- Production/staging PostgreSQL ortaminda pgvector extension yetkisi var mi?
- Embedding provider kesin olarak hangisi olacak?
- Model ve dimension ne olacak?
- Gunluk/aylik maliyet limiti nedir?
- Backfill batch size ve zaman penceresi nedir?
- ANN index gerekecek mi, gerekiyorsa HNSW/IVFFLAT hangisi ve hangi dimension ile?
- Shadow evaluation kabul kriterleri nelerdir?
- Rollback icin feature flag, stale temizligi ve eski embedding saklama politikasi nedir?

## 10. Sonraki Guvenli Faz
Bir sonraki guvenli faz, disposable veya staging PostgreSQL + pgvector ortaminda migration smoke testi ve kucuk shadow evaluation planidir. Bu faz production disi ortam gerektirir ve migration uygulama riski tasir; production DB uzerinde dogrudan calistirilmamalidir.

## 11. Disposable Smoke Durumu
`npm run test:pgvector` komutu eklendi ve project-scoped disposable Docker PostgreSQL + pgvector ortaminda basariyla calisti.

Dogrulananlar:

- Tum PostgreSQL migration zinciri bos disposable DB'ye uygulandi.
- `vector` extension mevcut.
- `KnowledgeChunkEmbedding` tablosu ve `embedding vector` kolonu mevcut.
- `chunkId + provider + model + contentHash` unique index'i mevcut.
- Chunk foreign key mevcut.
- Provider/model/dimension/status filtre index'i mevcut.
- ANN/HNSW/IVFFLAT index yok.
- Gercek vector upsert duplicate uretmedi.
- Farkli content hash ve farkli provider/model ayri kayit olarak saklandi.
- Exact cosine query en yakin chunk'i ilk sirada dondurdu.
- Yanlis provider, model, dimension, stale hash, pending status, pasif chunk ve yayin disi dokuman filtrelendi.
- Ikinci migration deploy no-op kaldi.
- Test container ve volume temizlendi.

Bu smoke testi production rollout degildir. Gercek OpenAI embedding cagrisi, gercek backfill ve hybrid active aktivasyonu yapilmadi.

## 12. Resumable Runner

Backfill operasyonu artık yalnız dry-run planından ibaret değildir. `lib/ai/semantic-backfill-runner.ts` şu kontrollü davranışları sağlar:

- Varsayılan `plan`, disposable test için `mock_write`, kapalı `provider_write`
- Batch size `4`, maksimum retry `2`
- Eligible/skip kategorileri
- Provider ve store retry sınıfları
- Deterministik resume cursor
- Content hash ile stale/version tespiti
- Abort sonrası kalan güvenli chunk kimliklerini koruma
- Ham içerik/vector/secret içermeyen toplu rapor

`npm run semantic:backfill:mock` mevcut project-scoped Docker orchestrator'ı kullanır. Remote DB, production DB ve Supabase hedefi kabul edilmez. Test sonunda container, network, volume temizlenir ve SQLite Prisma client geri üretilir.

## 13. Rollback Sırası

1. Retrieval modunu `lexical` yap; embedding kayıtlarını silme.
2. Önceki provider/model/dimension filtresine dön; yeni sürümleri kullanma.
3. Yeni batch başlatma; cursor ve başarılı kayıtları koru.
4. Migration rollback'i ayrı operasyon olarak değerlendir. `vector` extension'ı başka tablolar kullanabileceği için kör biçimde drop etme.

Ayrıntılı acceptance ve sonuçlar `docs/21-semantic-backfill-ve-shadow-degerlendirme.md` içindedir.
