# Local pgvector Smoke Testi

## 1. Amac
Bu belge, pgvector semantic shadow storage migration'inin yalniz local ve disposable Docker PostgreSQL ortaminda dogrulanma yontemini ve sonucunu kaydeder.

## 2. Kapsam
Test komutu:

```bash
npm run test:pgvector
```

Bu komut:

- Docker ve Docker Compose varligini kontrol eder.
- `127.0.0.1` uzerinde project-scoped disposable PostgreSQL + pgvector container baslatir.
- PostgreSQL Prisma client uretir.
- Tum PostgreSQL migration zincirini bos DB'ye uygular.
- pgvector extension, tablo, kolon, index ve foreign key kontrollerini yapar.
- Semantic store repository ile gercek vector upsert ve exact cosine query smoke testi calistirir.
- Ikinci migration deploy komutunun no-op kaldigini dogrular.
- Container, network ve volume'u temizler.
- SQLite Prisma client'i geri uretir.

## 3. Kullanilan Disposable Kaynaklar
- Docker image: `pgvector/pgvector:pg16`
- Container: `rasit-sengun-pgvector-test-db`
- Network: `rasit-sengun-pgvector-test-net`
- Volume: `rasit-sengun-pgvector-test-data`
- Local host: `127.0.0.1`
- Varsayilan local test portu: `55439`
- Database: `rasit_pgvector_test`
- Kullanici: `pgvector_test_user`

Credential test amaclidir ve production sistemlerinde kullanilmaz.

## 4. Son Smoke Sonucu
Son basarili smoke sonucunda:

- Uygulanan migration sayisi: `4`
- `vector` extension: basarili
- `KnowledgeChunkEmbedding`: basarili
- Vector kolonu: basarili
- Unique index: basarili
- Foreign key: basarili
- Provider/model/dimension/status filter index: basarili
- ANN index yoklugu: dogrulandi
- Embedding rows after upsert: `8`
- Same unique key duplicate count: `1`
- Farkli content hash version rows: `2`
- Farkli provider rows: `1`
- Exact cosine top chunk: `pgv_chunk_tebligat`
- Top similarity: `1`
- Yanlis provider/model/dimension sonuclari: `0`
- Invalid vector guard: `empty_vector`, `non_finite_value`, `dimension_mismatch`
- Shadow fallback: basarili
- Lexical ve presentation mode semantic store cagirmadi
- Ikinci migration deploy: no-op
- Cleanup: container ve volume silindi
- SQLite client restore: basarili

## 5. Guvenlik Sinirlari
Bu test:

- Production DB'ye baglanmaz.
- Supabase kullanmaz.
- Mevcut `.env` veya `.env.local` secret degerlerini kullanmaz.
- Gercek OpenAI embedding cagrisi yapmaz.
- Gercek embedding backfill yapmaz.
- Hybrid active rollout yapmaz.
- HNSW veya IVFFLAT index eklemez.
- Vercel deploy veya git push yapmaz.
- `3010` portuna dokunmaz.

## 6. Bilinen Eksikler
Bu smoke testi migration ve repository seviyesinde guven verir; gercek semantic kaliteyi kanitlamaz. Production rollout oncesi staging PostgreSQL, model/dimension karari, maliyet limiti, backfill batch plani, shadow evaluation kabul kriterleri ve rollback proseduru ayrica tamamlanmalidir.

## 7. Backfill ve Shadow Modları

Aynı Docker orchestrator'a iki kontrollü mod eklenmiştir:

- `backfill`: 20 eligible / 5 skipped chunk üzerinde ilk write `20`, ikinci write `0`, ikinci provider çağrısı `0`, stale değişiklik write `1`, version row `2`, retry ve abort/resume başarılı.
- `shadow-evaluation`: 34 soruluk lexical/hybrid shadow karşılaştırması, Recall@5 `%96.6/%100`, NO_SOURCES `%100`, duplicate oranı `%40.9/%23.6`, acceptance başarılı.

Her iki mod da aynı container/network/volume adlarını kullanır. Ayrı Docker orchestrator veya global cleanup yoktur. Her testin sonunda yalnız proje kaynakları kaldırılır ve SQLite Prisma client geri üretilir.
