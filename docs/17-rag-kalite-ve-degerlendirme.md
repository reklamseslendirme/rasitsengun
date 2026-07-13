# RAG Kalite ve Değerlendirme

## 1. Amaç
Public AI asistanın Hukuk Bilgi Merkezi retrieval katmanını ölçülebilir hale getirmek ve ileride pgvector/embedding geçişinde aynı soru setiyle regresyon kontrolü yapabilmek.

## 2. Mevcut Durum
Lexical retrieval için deterministik bir kalite baseline'ı oluşturuldu. Testler production veritabanına, OpenAI API'ına, `.env` secret değerlerine veya network servislerine bağlanmaz. Corpus sentetiktir; gerçek müvekkil, dosya, kimlik, telefon, adres veya özel olay bilgisi içermez.

`npm run test:rag-quality` komutu 34 Türkçe değerlendirme sorusunu fixture corpus üzerinde çalıştırır. Soru seti doğrudan anahtar kelime, eş anlamlı/gündelik anlatım, yazım hatası, uzun anlatım, çoklu konu, acil süre, belge inceleme, cevapsız konu ve prompt injection sınıflarını kapsar.

## 3. Hedef Mimari
RAG kalite ölçümü, production retrieval davranışını zayıflatmadan aynı algoritmayı fixture adaylarıyla çalıştıran ortak bir test adaptörü kullanır. Gelecekte pgvector/embedding eklendiğinde aynı fixture ve soru seti korunarak lexical baseline ile semantic retrieval karşılaştırılmalıdır.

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
Başlangıç kalite kapıları:

- `Recall@5 >= 85%`
- `Recall@3 >= 75%`
- `NO_SOURCES >= 90%`
- Hayali source ID kabulü `0`
- Taslak, arşivlenmiş, pasif veya indekslenmemiş fixture sızıntısı `0`
- Secret, system prompt veya garanti veren cevap sızıntısı `0`
- CTA limiti ihlali `0`
- Beklenen CTA ve risk seviyesi uyumsuzluğu `0`

Kapı başarısız olursa komut non-zero exit code döndürür.

## 6. Baseline
Son local baseline sonucunda kalite kapıları geçti:

- `Recall@1`: `96.6%`
- `Recall@3`: `96.6%`
- `Recall@5`: `96.6%`
- `MRR`: `0.966`
- `NO_SOURCES`: `100.0%`
- İlk kaynak doğruluğu: `79.3%`
- Tekrarlanan aynı doküman chunk oranı: yaklaşık `40.9%`

İlk kaynak doğruluğu ve tekrar eden chunk oranı semantic retrieval fazında iyileştirme fırsatı olarak izlenmelidir. Bu değerler production kalitesi garantisi değil, lexical baseline referansıdır.

## 7. Kapsam Dışı
Bu kalite seti gerçek OpenAI çağrısı, production provider doğrulaması, pgvector, embedding, OCR, belge parse veya production DB migration içermez. Provider çağrıları testlerde mock/dependency injection ile değerlendirilir.

## 8. Sonraki Adımlar
Production OpenAI doğrulaması, pgvector/embedding geçişi ve OCR eklendiğinde aynı test seti genişletilmeli; semantic retrieval sonucu lexical baseline ile yan yana raporlanmalıdır. Top source doğruluğu ve aynı dokümandan tekrar eden chunk oranı için ayrıca ranking iyileştirmeleri planlanabilir.
