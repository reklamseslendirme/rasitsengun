# Roadmap

## 1. Amaç
LegalOS dönüşümünü kontrollü fazlara ayırmak ve tamamlanan teknik temeller ile sıradaki production risklerini net tutmak.

## 2. Mevcut Durum
Geniş MVP/Beta adayı bir platform vardır. Public site, admin paneli, CRM, müvekkil paneli, SEO, programmatic SEO, AI içerik akışı, hesaplama araçları, presentation mode, storage provider abstraction, mail provider abstraction, OpenAI ayar altyapısı, Hukuk Bilgi Merkezi, provider-backed kaynaklı AI asistan RAG akışı ve lexical RAG kalite baseline'ı mevcuttur.

Canlıya çıkış için gerçek KVKK/metin onayları, production PostgreSQL doğrulaması, gerçek storage bucket konfigürasyonu, SMTP/WhatsApp gibi provider bilgileri, OpenAI production provider doğrulaması, monitoring ve kapsamlı smoke/E2E kontrolleri gerekir.

## 3. Hedef Mimari
Roadmap, önce güvenli ve doğrulanmış tek-avukat production çıkışını, sonra AI/RAG/SEO intelligence ve uzun vadede SaaS/çoklu ofis potansiyelini hedefler.

## 4. Ana Modüller
- FAZ 1: Blueprint ve dokümantasyon. Tamamlandı, belgeler güncellenerek sürdürülür.
- FAZ 2: İçerik ve avukat gerçek bilgileri. Temel bilgiler işlendi; hukukçu onaylı KVKK ve bazı public içerik kontrolleri gerekir.
- FAZ 3: Production staging. Vercel/PostgreSQL hazırlığı var; staging migration ve env doğrulaması gerekir.
- FAZ 4: Storage + Mail + WhatsApp. Storage ve mail provider altyapısı hazır; gerçek bucket/SMTP/WhatsApp bağlantıları ayrı fazdır.
- FAZ 5: OpenAI + RAG + OCR. OpenAI ayar altyapısı, kaynaklı provider-backed generation, deterministik fallback ve lexical RAG kalite kapıları hazır; pgvector/embedding, OCR ve production provider doğrulaması bekler.
- FAZ 6: SEO Intelligence + Knowledge Graph. Programmatic SEO ve bilgi merkezi temeli hazır; gerçek graph/semantic search bekler.
- FAZ 7: Production launch. Production checklist, monitoring ve smoke doğrulaması gerekir.
- FAZ 8: SaaS/çoklu ofis potansiyeli. Ertelenmiş stratejik fazdır.

## 5. Veri Akışı
Fazlar ilerledikçe veri akışı public lead üretiminden CRM operasyonuna, oradan bilgi merkezi ve AI destekli ön değerlendirmeye genişler. Hukuk Bilgi Merkezi onaylı kaynaklar indekslenir; AI asistan yalnızca uygun aktif chunk'lardan kaynaklı provider cevabı üretir veya kaynak/provider güvenli değilse insan yönlendirmesi yapar. RAG retrieval kalitesi sentetik fixture setiyle regression gate'e bağlanmıştır. Her faz, önce local/staging doğrulaması ve risk azaltımı ile tamamlanmalıdır.

## 6. Riskler
- Fazlar karışırsa mock/deterministik özellikler production provider gibi algılanabilir.
- İçerik ve KVKK metinleri tamamlanmadan SEO ölçeklemek domain kalitesini zedeler.
- Gerçek OpenAI, OCR ve üçüncü taraf provider kullanımı KVKK ve secret yönetimi gerektirir.
- Production PostgreSQL migration ve storage bucket doğrulanmadan dosya/CRM operasyonu açılmamalıdır.
- Çoklu ofis/SaaS hedefi erken refactor baskısı yaratabilir.

## 7. Sonraki Adımlar
Production staging için PostgreSQL migration ve env seti doğrulanmalı, gerçek storage bucket ve SMTP bilgileri güvenli biçimde bağlanmalı, WhatsApp provider seçimi yapılmalı, mevcut AI RAG kalite seti production içerikle genişletilmeli, OpenAI provider production doğrulaması yapılmalı ve KVKK/çerez/kullanım metinleri avukat onayından geçirilmelidir.
