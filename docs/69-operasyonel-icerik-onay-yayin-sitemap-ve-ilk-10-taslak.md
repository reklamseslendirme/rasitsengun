# Operasyonel içerik onay, yayın, sitemap ve ilk 10 taslak

Avukat onayı, yalnız güncel revision için verilir. LAWYER rolü panelde içeriği inceleyebilir, değişiklik isteyebilir, hukuken onaylayabilir veya reddedebilir. Onay kaydı actor ve timestamp bilgisiyle EditorialApproval üzerinde tutulur; onay tek başına yayın oluşturmaz.

Admin yayını, yalnız SUPER_ADMIN veya ADMIN rolüyle ve güncel revision için geçerli avukat onayı varsa çalışır. Yayın öncesinde publication gate fail-closed değerlendirilir; başarılı işlemde EditorialPublication, PUBLISHED workflow durumu ve audit kaydı oluşur.

Sitemap index adresi /sitemap.xml rotasıdır. Search Console’a production domain hazır olduğunda bir kez verilecek adres: https://rasitsengun.av.tr/sitemap.xml.

Child sitemap rotaları: /sitemaps/pages.xml, /sitemaps/services.xml, /sitemaps/city-services-1.xml, /sitemaps/articles.xml, /sitemaps/faqs.xml, /sitemaps/glossary.xml. Dinamik içerik sitemap’leri yalnız PUBLISHED, indexable, güncel revision publication kaydı bulunan içerikleri listeler; taslak, IN_REVIEW, CHANGES_REQUESTED ve yalnız APPROVED içerikler sitemap’e girmez.

İlk 10 taslak dağılımı, mevcut gerçek katalog ve aktif landing sınırı nedeniyle 3 şehir+hizmet, 4 hizmet/rehber, 1 makale, 1 SSS ve 1 hukuk sözlüğü olarak uygulanır. Taslaklar IN_REVIEW durumunda kalır; approval, publication, public URL ve sitemap URL oluşturulmaz.

Sonraki batch planı: önce 50 içerik, panel geri bildirimi ve ölçüm sonuçlarından sonra 100 içerik, ardından duplicate ve kaynak kontrolü korunarak 200 içerik.
