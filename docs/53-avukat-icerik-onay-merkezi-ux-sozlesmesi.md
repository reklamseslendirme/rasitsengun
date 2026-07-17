# Avukat İçerik Onay Merkezi UX Sözleşmesi

## Amaç

Avukat görünümü teknik SEO paneli değil, hukuki karar ve onay çalışma alanıdır. Teknik yönetici ekranları korunur; avukata yalnız içerik, kaynak, risk, revision ve sade kalite sonucu gösterilir. Bu faz UI değiştirmez.

## Dashboard ve Kuyruklar

Ana görünüm şu gerçek kuyrukları içerir: onay bekleyenler, düzeltme bekleyenler, onaylananlar, planlananlar, yayındakiler, güncelleme gerekenler, riskli içerikler ve kaynak eksik içerikler. Header hızlı geçişinde Onay Merkezi, Riskli, Kaynak Eksik ve Planlanan hedefleri bulunabilir.

## İçerik Detayı

Avukat başlık, okunabilir içerik, kaynak listesi, kaynak otoritesi, hukuki riskler, önceki/yeni revision farkı, kalite/özgünlük puanı, teknik SEO özeti, yayın engelleri ve son güncelleme bilgisini görür.

Komutlar: düzenle, düzeltme iste, onayla, planla, reddet, arşivle. “Yayınla” yalnız publish yetkili teknik kullanıcıda ve publication gate geçince görünür; avukat onayı tek başına publish çağrısı yapmaz.

## Kaynak ve Risk Görünümü

Mahkeme kararında mahkeme, esas/karar, tarih ve resmî kaynak; kanun/yönetmelikte otorite, sürüm ve tarih görünür. AI tarafından önerilen fakat doğrulanmamış kaynak onay için yeterli sayılmaz.

`HIGH/CRITICAL` riskler üstte ve açık gerekçeyle gösterilir. Sonuç garantisi, kişisel veri, reklam yasağı, hatalı süre ve geçersiz atıf sade Türkçe ile açıklanır; teknik hata kodu ana görünüme taşınmaz.

## Revision Karşılaştırması

Önceki onaylı revision ile güncel revision arasındaki ekleme, çıkarma ve değişiklikler gösterilir. Güncel revision farklıysa eski onayın taşınmadığı belirtilir ve yeni onay gerekir.

## Gizlenecek Teknik Alanlar

Avukatın varsayılan görünümünde slug, canonical mode, schema JSON, sitemap ayarları, raw SEO audit, Open Graph ayrıntıları, URL registry, internal teknik ID, raw AI prompt ve token/chunk/embedding bilgileri bulunmaz.

Sade sonuçlar: teknik SEO hazır/hazır değil, kaynak kontrolü geçti/kaldı, kalite puanı, özgünlük puanı, yayın engelleri ve son güncelleme tarihi.

## Teknik Yönetici Ayrımı

`SUPER_ADMIN`, `ADMIN` ve mevcut yetkili teknik editör ekranları ayrıntılı SEO alanlarını koruyabilir. Teknik değişiklik hukuki metni etkiliyorsa yeni revision üretmelidir.

## Masaüstü ve Mobil

Masaüstünde kuyruk + detay iki kolonlu olabilir. Mobilde tek kolon, sticky karar aksiyonları ve en az 44px dokunma hedefleri kullanılmalıdır. Uzun içerik, kaynak ve revision bölümleri açılır/kapanır; risk ve yayın engelleri ilk ekranda kalır.

## Güvenlik

Buton gizleme yetki değildir. Gelecek UI fazında transition, approval, schedule ve publish komutları server action seviyesinde mevcut RBAC ve domain sözleşmesiyle doğrulanmalıdır. AI, CLIENT ve yetkisiz roller için approve/publish yolu bulunmamalıdır.
