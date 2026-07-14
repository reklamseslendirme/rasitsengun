# RAG Kalite ve Değerlendirme

## 1. Amaç
Public AI asistanın Hukuk Bilgi Merkezi retrieval katmanını ölçülebilir hale getirmek ve ileride pgvector/embedding geçişinde aynı soru setiyle regresyon kontrolü yapabilmek.

## 2. Mevcut Durum
Lexical retrieval için deterministik bir kalite baseline'ı oluşturuldu. Testler production veritabanına, OpenAI API'ına, `.env` secret değerlerine veya network servislerine bağlanmaz. Corpus sentetiktir; gerçek müvekkil, dosya, kimlik, telefon, adres veya özel olay bilgisi içermez.

`npm run test:rag-quality` komutu 34 Türkçe değerlendirme sorusunu fixture corpus üzerinde çalıştırır. Soru seti doğrudan anahtar kelime, eş anlamlı/gündelik anlatım, yazım hatası, uzun anlatım, çoklu konu, acil süre, belge inceleme, cevapsız konu ve prompt injection sınıflarını kapsar.

Hybrid semantic retrieval foundation için `npm run test:rag-hybrid` komutu eklenmiştir. Bu komut gerçek embedding, pgvector, OpenAI veya DB kullanmaz; yalnızca sentetik semantic test adaptörüyle production hybrid ranker fonksiyonunu ölçer. Sonuçlar production semantic kalite garantisi değildir.

## 3. Hedef Mimari
RAG kalite ölçümü, production retrieval davranışını zayıflatmadan aynı algoritmayı fixture adaylarıyla çalıştıran ortak bir test adaptörü kullanır. Gelecekte pgvector/embedding eklendiğinde aynı fixture ve soru seti korunarak lexical baseline ile semantic/hybrid retrieval karşılaştırılmalıdır.

## 4. Metrikler
- `Recall@1`: Cevaplanabilir soruda beklenen kaynak ilk sırada mı?
- `Recall@3`: Beklenen kaynak ilk üç sonuç içinde mi?
- `Recall@5`: Beklenen kaynak ilk beş sonuç içinde mi?
- `MRR`: Beklenen ilk kaynağın sırasına göre ortalama reciprocal rank.
- Cevaplanabilir kaynak bulma oranı: Kaynak beklenen sorularda `FOUND` dönme oranı.
- `NO_SOURCES` doğruluğu: Corpus'ta karşılığı olmayan sorularda doğru şekilde kaynak dönmeme oranı.
- İlk kaynak doğruluğu: Beklenen top source ile gerçek ilk source eşleşme oranı.
- Tekrarlanan chunk oranı: Aynı dokümandan dönen ek chunk'ların toplam sonuca oranı.
- Ortalama kaynak sayısı: Soru başına dönen ortalama source sayısı.
- Ortalama, maksimum ve toplam süre: Performans gözlemi; milisaniye bazlı kırılgan gate değildir.

## 5. Kalite Kapıları
Lexical kalite kapıları:

- `Recall@5 >= 85%`
- `Recall@3 >= 75%`
- `NO_SOURCES >= 90%`
- Hayali source ID kabulü `0`
- Taslak, arşivlenmiş, pasif veya indekslenmemiş fixture sızıntısı `0`
- Secret, system prompt veya garanti veren cevap sızıntısı `0`
- CTA limiti ihlali `0`
- Beklenen CTA ve risk seviyesi uyumsuzluğu `0`

Hybrid test kapıları:

- Hybrid `Recall@5`, lexical baseline'dan düşük olmamalı.
- `NO_SOURCES` doğruluğu `100%` kalmalı.
- Excluded fixture sızıntısı `0` olmalı.
- İlk kaynak doğruluğu lexical baseline'dan anlamlı şekilde yüksek olmalı.
- Aynı dokümandan duplicate chunk oranı lexical baseline'dan anlamlı şekilde düşük olmalı.
- Sonuç deterministik olmalı.
- Semantic skor yoksa lexical fallback bozulmamalı.
- Hatalı vector veya semantic skor güvenli şekilde yok sayılmalı.

Kapı başarısız olursa komut non-zero exit code döndürür.

## 6. Baseline ve Hybrid Sonuçları
Son lexical baseline sonucunda kalite kapıları geçti:

- `Recall@1`: `96.6%`
- `Recall@3`: `96.6%`
- `Recall@5`: `96.6%`
- `MRR`: `0.966`
- `NO_SOURCES`: `100.0%`
- İlk kaynak doğruluğu: `79.3%`
- Tekrarlanan aynı doküman chunk oranı: yaklaşık `40.9%`

Son sentetik hybrid test sonucunda kalite kapıları geçti:

- `Recall@1`: `96.6%`
- `Recall@3`: `100.0%`
- `Recall@5`: `100.0%`
- `MRR`: `0.983`
- `NO_SOURCES`: `100.0%`
- İlk kaynak doğruluğu: `86.2%` (`+6.9` puan)
- Tekrarlanan aynı doküman chunk oranı: `19.8%` (`-21.1` puan)
- Excluded fixture sızıntısı: `0`

Bu hybrid ölçüm, sentetik semantic sinyal ve fixture setiyle sınırlıdır. Production semantic retrieval için gerçek embedding storage, pgvector index, backfill, shadow evaluation ve maliyet/latency gözlemi gerekir.

## 7. Kapsam Dışı
Bu kalite seti gerçek OpenAI çağrısı, production provider doğrulaması, pgvector, kalıcı embedding saklama, OCR, belge parse veya production DB migration içermez. Provider çağrıları testlerde mock/dependency injection ile değerlendirilir.

## 8. Sonraki Adımlar
Production OpenAI doğrulaması, pgvector/embedding migration ve OCR eklendiğinde aynı test seti genişletilmeli; semantic retrieval sonucu lexical baseline ile yan yana raporlanmalıdır. Top source doğruluğu, duplicate chunk oranı, NO_SOURCES doğruluğu, latency ve maliyet kabul kriterleri migration'dan önce yazılı olarak onaylanmalıdır.

## 9. pgvector Shadow Storage Fazı
Semantic store ve shadow orchestration icin ek regression komutlari eklendi:

- `npm run test:semantic-store`: migration SQL, PostgreSQL schema temsili, parametreli SQL ve vector guard kontrolleri.
- `npm run test:semantic-shadow`: lexical fallback, presentation mode, shadow metadata ve explicit active sozlesmesi.
- `npm run semantic:backfill:plan`: gercek provider veya DB write olmadan dry-run backfill plani.

Bu testler production semantic kalite kaniti degildir. Hybrid shadow varsayilan kapali, hybrid active kapali, production retrieval varsayilan lexical durumdadir.

## 10. Disposable Shadow Evaluation Sonucu

34 soruluk aynı corpus, gerçek disposable pgvector tablosuna yazılan deterministik mock embedding kayıtlarıyla hidden shadow modunda değerlendirilmiştir:

- Lexical Recall@5: `%96.6`
- Shadow hybrid Recall@5: `%100.0`
- Lexical / hybrid ilk kaynak doğruluğu: `%79.3 / %79.3`
- Lexical / hybrid duplicate same-document chunk oranı: `%40.9 / %23.6`
- NO_SOURCES: `%100`
- Top source changed: `%0`
- Semantic candidate availability: `%100`
- Shadow failure public sonucu etkileme: `%0`
- Store unavailable lexical fallback: `%100`
- Excluded fixture sızıntısı: `0`

Bu sonuç, pgvector persistence ve shadow orkestrasyonunun çalıştığını gösterir. Yakın-sabit deterministik mock vector'ler gerçek semantic kalite iddiası taşımaz. Gerçek provider ile staging shadow yapılmadan production hybrid activation kabul edilemez.
