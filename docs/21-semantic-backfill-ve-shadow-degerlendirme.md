# Semantic Backfill ve Shadow Değerlendirme

## 1. Durum

Resumable semantic backfill runner hazırlanmış ve yalnız project-scoped disposable PostgreSQL + pgvector ortamında deterministik mock embedding provider ile doğrulanmıştır. Gerçek OpenAI embedding çağrısı, production/staging backfill, production migration veya `hybrid_active` rollout yapılmamıştır. Production retrieval varsayılanı `lexical` kalır.

Mock embedding yalnız persistence, batch, retry, cursor ve shadow orkestrasyonunu test eder. Gerçek semantic kalite kanıtı değildir.

## 2. Execution Modları

- `plan`: Varsayılan moddur. Provider çağrısı ve store write yapmaz.
- `mock_write`: Yalnız açık `allowMockWrite` onayı, test usage mode ve disposable pgvector orchestrator ile çalışır.
- `provider_write`: Kod sözleşmesi vardır fakat varsayılan kapalıdır. Açık environment flag, provider/model/dimension, batch ve maksimum item limiti, maliyet limiti veya kullanıcı onayı, hazır PostgreSQL semantic store, presentation mode kapalı durumu ve açık staging/production hedefi olmadan başlamaz.

Komutlar:

```bash
npm run semantic:backfill:plan
npm run semantic:backfill:mock
npm run test:semantic-backfill
npm run test:semantic-shadow-evaluation
```

## 3. Runner Sözleşmesi

Runner doğrudan global Prisma client, OpenAI SDK, `process.env`, production database URL veya secret log'a bağlı değildir. Bağımlılıklar:

- Eligible chunk source
- Embedding provider
- Semantic store
- Kontrollü clock
- Progress callback
- Abort signal
- Backfill ayarları

Varsayılan test ayarları batch size `4`, maksimum retry `2`, format version `semantic-v1` şeklindedir. Item durumları `ready`, `missing`, `stale`, `skipped`, `processing`, `succeeded`, `failed`, `retryable` ve `aborted` olarak kod seviyesinde ayrılır. Kalıcı embedding durumları mevcut `PENDING`, `READY`, `STALE`, `FAILED` sözleşmesinde kalır; schema veya migration değişmemiştir.

## 4. Eligible ve Skip Kuralları

Yalnız aktif, silinmemiş, yayınlanmış, AI/asistan/RAG kullanımı açık, `INDEXED` durumunda ve boş olmayan chunk içeriği işlenir. Güvenli skip kategorileri:

- `inactive`
- `deleted`
- `unpublished`
- `ai_disabled`
- `assistant_disabled`
- `rag_disabled`
- `not_indexed`
- `empty_content`
- `already_ready`

Rapor ve progress event'leri ham içerik, vector, API key, database password, tam database URL, provider response veya stack trace içermez.

## 5. Hash, Idempotency ve Stale

Semantic metin `title + heading + content + formatVersion` üzerinden normalize edilir ve SHA-256 hash üretilir. Idempotency anahtarı `chunkId + provider + model + contentHash` kombinasyonudur.

- Aynı içerik ikinci çalıştırmada provider'a tekrar gönderilmez.
- İçerik veya chunk content hash değişince kayıt `stale` olarak sınıflanır.
- Yeni hash için yeni embedding sürümü yazılır.
- Eski embedding sürümü silinmez.
- Cleanup veya hard delete bu fazın kapsamında değildir.

## 6. Resume Cursor

Cursor ham içerik, vector veya secret taşımaz. Sözleşme:

- `version`
- `lastChunkId`
- `batchNumber`
- `succeededCount`
- `failedCount`
- `retryChunkIds`
- `provider`
- `model`
- `dimension`
- `embeddingFormatVersion`

Sıralama sabit chunk kimliğiyle deterministiktir. Resume koşusunda önce retry kimlikleri işlenir; daha önce başarıyla yazılan aynı provider/model/hash kaydı provider'a tekrar gönderilmez.

## 7. Retry ve Abort

Timeout, rate limit, network ve geçici provider/store hataları maksimum retry sınırı içinde tekrar denenir. Boş girdi, output count mismatch, dimension mismatch, NaN/Infinity ve validation hataları tekrar denenmez. Batch içindeki geçerli vector'ler, başka bir vector geçersiz olduğu için kaybedilmez.

Abort signal yeni store write öncesinde kontrol edilir. Yarım batch'in kalan güvenli chunk kimlikleri cursor içindeki retry listesinde korunur. Başarılı kayıtlar silinmez veya yeniden yazılmaya zorlanmaz.

## 8. Disposable Sonuç

Son doğrulamada:

- Eligible chunk: `20`
- Skipped chunk: `5`
- İlk çalıştırma write: `20`
- İkinci çalıştırma write: `0`
- İkinci çalıştırma provider çağrısı: `0`
- Değişen chunk stale tespiti: `1`
- Değişen chunk yeni write: `1`
- Değişen chunk toplam sürüm: `2`
- Eski embedding sürümü: korundu
- Abort/resume: başarılı item tekrar işlenmedi
- Geçici provider hatası: ikinci çağrıda başarılı
- Container, network ve volume: temizlendi
- SQLite Prisma client: geri üretildi

## 9. Shadow Evaluation

Mevcut 34 soruluk corpus lexical ve disposable pgvector'dan gelen mock semantic adaylarla karşılaştırılmıştır. Public sonuç lexical kalmış, hidden hybrid sonuç yalnız değerlendirme için hesaplanmıştır.

- Lexical Recall@5: `%96.6`
- Hybrid Recall@5: `%100.0`
- Lexical ilk kaynak doğruluğu: `%79.3`
- Hybrid ilk kaynak doğruluğu: `%79.3`
- Lexical duplicate same-document chunk oranı: `%40.9`
- Hybrid duplicate same-document chunk oranı: `%23.6`
- NO_SOURCES doğruluğu: `%100`
- Top source changed: `%0`
- Semantic candidate availability: `%100`
- Shadow failure public sonucu etkileme: `%0`
- Store unavailable lexical fallback: `%100`
- Excluded source sızıntısı: `0`

Milisaniye ölçümleri raporlanır fakat küçük yerel zaman farkları kalite kapısını kırmaz.

## 10. Rollout Kabul Politikası

- Hybrid Recall@5 lexical baseline'dan düşük olamaz.
- NO_SOURCES doğruluğu `%100` kalmalıdır.
- İlk kaynak doğruluğu lexical baseline'dan düşük olamaz.
- Duplicate same-document chunk oranı lexical baseline'dan yüksek olamaz.
- Excluded source sızıntısı `0` olmalıdır.
- Invalid vector kabulü `0` olmalıdır.
- Shadow public sonucu değiştirmemelidir.
- Semantic store unavailable olduğunda lexical fallback `%100` olmalıdır.
- Presentation mode semantic çağrı oranı `%0` olmalıdır.
- Raw vector/secret log sızıntısı `0` olmalıdır.

Bu kapılar mock embedding'in kalitesini değil runner, pgvector persistence ve shadow orkestrasyonunun güvenli çalışmasını kanıtlar.

## 11. Rollback

### Seviye 1 - Retrieval rollback

`hybrid_shadow` veya gelecekteki `hybrid_active` kapatılır, mod `lexical` yapılır. Embedding kayıtlarına dokunulmaz.

### Seviye 2 - Provider/model rollback

Önceki provider/model/dimension filtresine dönülür. Yeni embedding sürümleri kullanılmaz, eski sürümler silinmez.

### Seviye 3 - Backfill durdurma

Yeni batch başlatılmaz. Mevcut cursor, başarılı kayıtlar ve retry kimlikleri korunur; toplu rapor güvenli şekilde saklanır.

### Seviye 4 - Migration rollback

Bu faz migration rollback uygulamaz. İleride tablo/indeks kaldırma yalnız bağımlılık analizi ve yedek sonrası yapılmalıdır. `vector` extension başka tablolar tarafından kullanılabileceği için kör biçimde drop edilmemelidir.

## 12. Gerçek Provider Öncesi Açık Kararlar

- Staging PostgreSQL hedefi ve pgvector extension yetkisi
- Embedding provider, model ve dimension
- Günlük/aylık maliyet limiti ve açık çalışma onayı
- Batch size, maksimum item ve çalışma penceresi
- Production içerikle kalite corpus'u
- Shadow gözlem süresi ve kabul eşiği
- Model değiştirme ve stale sürüm saklama politikası
- İzleme, alarm ve rollback sorumlusu

Bu kararlar ayrıca onaylanmadan `provider_write`, gerçek backfill veya `hybrid_active` açılmamalıdır.
