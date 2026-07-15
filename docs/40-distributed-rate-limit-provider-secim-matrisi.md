# Distributed Rate Limit Provider Secim Matrisi

Bu belge Faz 6C-2D-3 icin provider secmeden once kullanilacak degerlendirme matrisidir. Bu fazda Upstash, Redis, Vercel KV veya baska bir remote servis baglanmadi.

| Kriter | Degerlendirme sorusu |
| --- | --- |
| Vercel/serverless uyumu | Edge/serverless ortamda cold start ve connection pooling sorunu var mi? |
| Atomik increment | `increment + ttl` ayni operasyon icinde guvenilir mi? |
| TTL | Window sonunda key otomatik temizleniyor mu? |
| Multi-region | Bolgeler arasi tutarlilik ve eventual consistency riski nedir? |
| Turkiye/AB veri bolgesi | KVKK ve alt isleyen beklentisi karsilaniyor mu? |
| Latency | Login ve form POST gecikmesine etkisi kabul edilebilir mi? |
| Availability | Provider outage icin SLA ve status sayfasi var mi? |
| Failover | Fail-open/fail-closed kararlarini destekleyecek operasyon planı var mi? |
| REST destegi | Node SDK zorunlulugu olmadan HTTP tabanli adapter yazilabilir mi? |
| Node SDK zorunlulugu | Bundle, edge uyumu ve secret yonetimi riski nedir? |
| Maliyet | Gunluk istek hacmi ve burst maliyeti ongorulebilir mi? |
| Gunluk istek limiti | Kota dolunca hangi endpointler etkilenir? |
| Monitoring | Limit, hata ve latency metrikleri alinabiliyor mu? |
| Data retention | Key ve sayac verisi ne kadar saklaniyor? |
| Key deletion | Yanlis pozitif veya kullanici talebi durumunda key silinebiliyor mu? |
| Vendor lock-in | Adapter degistirme maliyeti nedir? |
| Test/staging ayrimi | Staging ve production key namespace ayrimi guvenli mi? |

Secim yapildiginda adapter, staging smoke, quota testi ve KVKK alt isleyen kaydi ayrica onaylanmalidir.
