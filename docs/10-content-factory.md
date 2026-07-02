# Content Factory

## 1. Amaç
AI destekli ama insan onaylı içerik üretim hattını tanımlamak.

## 2. Mevcut Durum
`ContentDraft` modeli hedef tip, prompt, üretilen başlık, meta description, summary, content, FAQ, schema preview, internal links, SEO risk ve legal risk notları tutar. Admin AI içerik ekranı taslak üretim ve yayın akışını gösterir. Provider mock seviyesindedir.

## 3. Hedef Mimari
İçerik üretim hattı şu prensiple çalışmalıdır: AI Taslak -> Editör İncelemesi -> Avukat Onayı -> Yayın. AI hiçbir içeriği doğrudan public yayına almamalıdır. Her içerik SEO ve hukuki risk kontrolünden geçmelidir.

## 4. Ana Modüller
- Hizmet sayfası.
- Şehir + hizmet landing.
- Makale.
- FAQ.
- Hukuk sözlüğü.
- Hesaplama aracı açıklaması.
- AI kısa cevap bloğu.
- Schema preview ve internal link önerileri.

## 5. Veri Akışı
Admin hedef tipi ve promptu seçer. AI provider taslak üretir ve ContentDraft kaydı oluşur. Editör metni düzenler, avukat hukuki doğruluğu onaylar. Yayına aktarım hedef modele göre ServiceArea, CityServiceLanding, Article, FAQ, GlossaryTerm veya CalculatorTool alanlarını günceller.

## 6. Riskler
- Mock provider üretimi production kalitesinde değildir.
- Avukat onayı atlanırsa hukuki yanlış bilgi riski oluşur.
- Programmatic içerikte kopya/thin content riski yüksektir.
- Reklam yasağına aykırı üstünlük iddiaları filtrelenmelidir.

## 7. Sonraki Adımlar
İçerik onay matrisini kesinleştir, her taslak için diff/review geçmişi ekle, yayın öncesi schema/SEO kontrol listesi oluştur ve Search Console performansını içerik kararlarına bağla.
