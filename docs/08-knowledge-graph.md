# Knowledge Graph

## 1. Amaç
Hukuki kavramlar, hizmetler, içerikler, şehirler, belgeler ve AI cevapları arasında ilişki kuracak bilgi grafı hedefini tanımlamak.

## 2. Mevcut Durum
Hukuk Bilgi Merkezi için `KnowledgeCategory`, `KnowledgeDocument`, `KnowledgeRevision`, `KnowledgeTag`, `KnowledgeDocumentTag` ve `KnowledgeChunk` modelleri vardır. Belgeler admin panelinde yönetilir, onaylanır, soft delete edilir ve deterministik chunk/index altyapısı ile aktif chunk'lara ayrılır. Public AI asistan bu fazda yalnızca yayınlanmış, AI/asistan/RAG kullanımı açık ve `INDEXED` durumundaki aktif chunk'lar üzerinden kaynaklı ön yanıt üretir.

Gerçek graph node/edge modeli, pgvector, semantik embedding ve ilişki sorguları henüz yoktur. Mevcut retrieval lexical skorlamaya ve merkezi limitlere dayanır.

## 3. Hedef Mimari
Knowledge Graph, AI ve SEO için ortak anlam katmanı olmalıdır. Kanun, madde, mahkeme, dava türü, hizmet alanı, makale, FAQ, hesaplama aracı, şehir, landing, AI cevap bloğu, içtihat ve belge türleri node olarak modellenmeli; aralarındaki ilişkiler arama, öneri ve RAG için kullanılmalıdır.

## 4. Ana Modüller
- KnowledgeDocument: onaylı hukuki kaynak, içerik ve kullanım bayrakları.
- KnowledgeChunk: indekslenmiş, aktif/pasif ayrımı yapılabilen kaynak parçaları.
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
Editor veya admin bir KnowledgeDocument ekler. LAWYER/SUPER_ADMIN/ADMIN onay akışı ve yayın bayrakları tamamlandıktan sonra belge indekslenir. AI asistan kullanıcının mesajından ana terimleri çıkarır, uygun aktif chunk'ları kaynak başına sınırlayarak seçer, kaynakları kullanıcıya ve admin paneline gösterir. Kaynak bulunmazsa kesin hukuki cevap üretmez ve insan yönlendirmesi yapar.

## 6. Riskler
- Hukuki kaynakların güncelliği ve doğruluğu kritik risktir.
- Lexical retrieval eş anlamlıları ve karmaşık bağlamı kaçırabilir.
- Yanlış kategori/etiket veya eski kaynak AI cevabını yanıltabilir.
- İçtihat ve mevzuat telif/lisans kaynakları kontrol edilmelidir.
- Mock/deterministik embedding production semantik arama için yeterli değildir.

## 7. Sonraki Adımlar
Graph node ve edge şeması tasarlanmalı, pgvector veya ayrı vector store seçilmeli, gerçek embedding üretim politikası belirlenmeli, kaynak kalite skoru ve güncellik denetimi eklenmeli, AI cevaplarında kaynak gösterme standardı test setleriyle doğrulanmalıdır.
