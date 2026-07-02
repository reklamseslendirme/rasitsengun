# Knowledge Graph

## 1. Amaç
Hukuki kavramlar, hizmetler, içerikler, şehirler, belgeler ve AI cevapları arasında ilişki kuracak bilgi grafı hedefini tanımlamak.

## 2. Mevcut Durum
Mevcut sistemde `KnowledgeSource` ve `KnowledgeChunk` modelleri vardır. Chunk kayıtlarında token tahmini ve `embeddingMock` tutulur. Gerçek graph modeli, pgvector, retrieval ve ilişki sorguları henüz yoktur.

## 3. Hedef Mimari
Knowledge Graph, AI ve SEO için ortak anlam katmanı olmalıdır. Kanun, madde, mahkeme, dava türü, hizmet alanı, makale, FAQ, hesaplama aracı, şehir, landing, AI cevap bloğu, içtihat ve belge türleri node olarak modellenmeli; aralarındaki ilişkiler arama, öneri ve RAG için kullanılmalıdır.

## 4. Ana Modüller
- Kanun ve Madde: mevzuat referansları.
- Mahkeme ve Dava Türü: yargı yolu bağlamı.
- Hizmet Alanı ve Makale: public içerik ilişkisi.
- FAQ ve Hukuk Sözlüğü: kavram açıklama katmanı.
- Hesaplama Aracı: ilgili hukuki süreç ve lead niyeti.
- Şehir ve Landing: lokal SEO bağlamı.
- AI Cevap Bloğu: güvenli kısa cevap şablonları.
- İçtihat: ileride doğrulanmış karar özetleri.
- Belge Türü: dava/başvuru için gerekli belge grafı.

## 5. Veri Akışı
Editör veya admin bir KnowledgeSource ekler, içerik chunklara bölünür, token/embedding hazırlanır. Hedef yapıda her chunk graph node ve relation setine bağlanır. AI, cevap üretirken yalnızca onaylı ve ilgili node/chunkları retrieval ile kullanır.

## 6. Riskler
- Hukuki kaynakların güncelliği ve doğruluğu kritik risktir.
- Yanlış graph ilişkisi AI cevabını yanıltabilir.
- İçtihat ve mevzuat telif/lisans kaynakları kontrol edilmelidir.
- Mock embedding production için yeterli değildir.

## 7. Sonraki Adımlar
Graph node ve edge şeması tasarlanmalı, pgvector veya ayrı vector store seçilmeli, kaynak onay iş akışı kurulmalı ve AI cevaplarında kaynak gösterme standardı belirlenmelidir.
