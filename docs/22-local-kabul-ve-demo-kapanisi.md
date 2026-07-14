# Local Kabul ve Demo Kapanışı

## 1. Kapsam

FAZ 6A, yeni büyük özellik eklemeden platformun local presentation/demo kullanımını kabul seviyesine getirmek için yürütüldü. Kontroller local SQLite, güvenli demo verisi ve `PRESENTATION_MODE=true` ile yapıldı; production DB, Supabase, gerçek OpenAI/embedding, SMTP, production storage, deploy ve push kullanılmadı.

## 2. Denetlenen Public Rotalar

`/`, `/hakkimizda`, `/avukat-rasit-sengun`, `/hizmet-alanlari`, `/hizmet-alanlari/aile-hukuku`, `/makaleler`, `/makaleler/tebligat-geldiginde-ilk-kontrol`, `/hukuk-sozlugu`, `/hukuk-sozlugu/tebligat`, `/hesaplama-araclari`, `/hesaplama-araclari/kidem-tazminati-hesaplama`, `/hesaplama-araclari/dava-masrafi-on-bilgilendirme`, `/sss`, `/iletisim`, `/randevu`, `/on-gorusme`, `/ai-asistan`, `/belge-yukle`, `/kvkk`, `/cerez-politikasi`, `/kullanim-sartlari`, `/rize/tapu-iptal-ve-tescil-davasi`, `/robots.txt` ve `/sitemap.xml` smoke kapsamındadır.

HTML sayfalarında `title` ve meta description, görünür teknik presentation metinleri, ana sayfadaki iç linklerin HTTP sonucu ve temel CTA hedefleri kontrol edilir.

## 3. Denetlenen Admin Rotaları

`/admin`, leads, randevular, müvekkiller, dosyalar, belgeler, görevler, duruşmalar, bildirimler, notlar, KPI, kullanıcılar, hizmet alanları, makaleler, SSS, hukuk sözlüğü, programatik SEO, AI görüşmeleri, AI içerik, AI ayarları, Hukuk Bilgi Merkezi, bilgi tabanı, hesaplama araçları ve sistem sağlığı rotaları smoke kapsamındadır.

Admin tarafında presentation kimliği, demo KPI verileri, mobil navigasyon, menüde tamamlanmamış sunum linklerinin gizlenmesi ve cache'in paylaşımlı/public olmaması doğrulanır.

## 4. Denetlenen Müvekkil Rotaları

`/giris`, `/panel`, `/panel/dosyalarim`, `/panel/belgelerim`, `/panel/randevularim`, `/panel/bildirimlerim`, `/panel/profilim` ve `307` ile ana sayfaya dönen `/cikis` kontrol edilir.

Demo client yalnız kendi dosyasını görür; başka demo müvekkilin dosyası ve admin route bağlantıları panel HTML'inde bulunmaz. Mobil client navigasyonu yatay taşmayı kontrollü scroll ile yönetir.

## 5. Düzeltilen Sorunlar

- Admin için mobil dropdown navigasyonu eklendi; dashboard ve tabloların dar ekrandaki minimum genişlik/taşma davranışı düzeltildi.
- Admin ekranında `Yerel sunum`, müvekkil panelinde `Demo` rozetiyle veri bağlamı açık hale getirildi.
- Presentation mode'da sunum için tamamlanmamış `/admin/ekip` ve `/admin/kvkk` menü bağlantıları gizlendi.
- Demo client bildirimleri admin sayfalarına değil yalnız panel rotalarına yönlendirildi.
- Formülü olmayan hesaplama araçlarının gerçek hesap yapıyormuş gibi sonuç kaydetmesi engellendi; bu sayfalar bilgi ve randevu yönlendirmesi sunar.
- Ana sayfa hero görseli optimize edilmiş yerel WebP asset'e taşındı; Unsplash ve internet bağlantısı gereksinimi kaldırıldı.
- README'deki placeholder dönemine ait proje tanımı güncellendi.

## 6. Presentation Mode Sonucu

Presentation bypass yalnız development ortamında `localhost`, loopback, özel ağ IP'leri ve local host adlarında; managed runtime işareti bulunmadığında çalışır. `NODE_ENV=production` altında fail-closed davranır. Local presentation admin, panel ve public form POST istekleri salt okunur politika ile reddedilir; gerçek OpenAI/embedding, SMTP, storage veya kalıcı form işlemi başlatılamaz. Demo seed yalnız local SQLite üzerinde çalışır ve `PRESENTATION_DEMO_2026` işaretli kayıtları idempotent biçimde yönetir.

## 7. Hesaplama Araçları

Doğrulanmış uygulama formülü bulunan araçlar:

- Kıdem tazminatı
- İhbar tazminatı
- Miras payı ön hesabı
- Kira artış oranı
- Tebligat süre kontrolü
- İcra itiraz süresi kontrolü

Diğer hesaplama sayfaları, formül ve mevzuat doğrulaması yapılana kadar `Bilgilendirme aracı` olarak çalışır; hesaplama sonucu veya CRM calculation kaydı üretmez. Tüm sonuçlar ön bilgilendirme niteliğindedir ve hukuki kesinlik/garanti oluşturmaz.

## 8. AI Asistan

Presentation mode'da production provider ve semantic retrieval aktive edilmez; lexical kaynak akışı veya güvenli fallback kullanılır. Kaynak yoksa kesin hukuki cevap üretilmez, kullanıcı randevu/ön görüşme kanallarına yönlendirilir. Production retrieval varsayılanı lexical kalır.

## 9. Bilinen Eksikler ve Manuel Kontrol

- Fiziksel iPhone Safari'de `/`, `/admin`, `/panel`, `/on-gorusme`, `/randevu`, örnek landing ve hesaplama sonucu ekranı manuel olarak görülmelidir.
- Admin mobil menüsü, uzun tablolar, checkbox/input dokunma alanları ve sticky public CTA fiziksel cihazda denenmelidir.
- Demo client ile dosya, belge, randevu ve bildirim kapsamı; admin ile KPI, Bugün ve Yakın Takip alanları sunumdan hemen önce kontrol edilmelidir.
- AI asistanın kaynak yok/provider kapalı fallback metni ve admin AI görüşmesi kaydı manuel olarak gözden geçirilmelidir.

## 10. Production Kapsamına Bırakılanlar

Production PostgreSQL/Supabase migration rehearsal, private storage bucket ve signed download, SMTP worker/cron, WhatsApp, OpenAI production provider, gerçek embedding/backfill ve pgvector rollout, OCR, monitoring, tam browser E2E, onaylı KVKK metinleri ve nihai hukuki içerik incelemesi bu fazın dışındadır.

Local demo kabulünün başarılı olması production readiness anlamına gelmez. Production geçişi ayrı staging checklist, credential yönetimi, veri koruma ve rollback onayı gerektirir.
