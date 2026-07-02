# Hesaplama Araçları

## 1. Amaç
Hukuki hesaplama araçlarının SEO, lead generation ve CRM bağlantısı içindeki rolünü tanımlamak.

## 2. Mevcut Durum
CalculatorTool ve CalculationResult modelleri vardır. Mevcut araçlar arasında kıdem tazminatı, ihbar tazminatı, miras payı, kira artış oranı, tebligat/süre kontrolü, icra itiraz süresi ve bazı placeholder araçlar bulunur. Sonuçlar kayıt altına alınabilir ve lead ile ilişkilendirilebilir.

## 3. Hedef Mimari
Hesaplama araçları SEO trafiği çeker, kullanıcıya yaklaşık ön bilgi verir ve uygun noktada ön görüşme/lead akışına bağlanır. Her araç kendi formül versiyonu, disclaimer, input schema ve risk notuyla yönetilmelidir.

## 4. Ana Modüller
- Calculator registry: alanlar, tipler, formül davranışı.
- Public calculator pages: SEO landing ve form.
- CalculationResult: input, result, visitor, user, lead ve sourcePath.
- Admin calculator page: araç ve sonuç yönetimi.
- Disclaimer: araç bazlı hukuki sınır metni.

## 5. Veri Akışı
Kullanıcı hesaplama sayfasına gelir, inputları girer, server action sonucu hesaplar ve CalculationResult kaydı oluşturur. Sonuç ekranı kullanıcıyı ön görüşme veya AI asistan akışına yönlendirebilir. CRM tarafında calculatorSlug lead kaynağı olarak tutulabilir.

## 6. Riskler
- Bazı araçlar `placeholder-v1` durumundadır.
- Formül doğruluğu hukuki/mevzuat/muhasebe kontrolü ister.
- Yaklaşık sonuç kesin sonuç gibi algılanmamalıdır.
- Süre hesaplarında resmi tatil ve usul kuralları kritik olabilir.

## 7. Sonraki Adımlar
Araç bazlı disclaimerlar güçlendirilmeli, formüller avukat tarafından onaylanmalı, versiyonlama sıkı tutulmalı ve her araç için lead CTA ve analytics ölçümü eklenmelidir.
