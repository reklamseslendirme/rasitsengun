# Monitoring Provider Secim Matrisi

Bu belge belirli bir saglayici secmez. Gercek entegrasyon ayrica onaylanacak fazda yapilmalidir.

| Kriter | Degerlendirme Sorusu |
| --- | --- |
| Next.js/Vercel uyumu | App Router, server action, route handler ve middleware olaylari destekleniyor mu? |
| Server-side exception | Server exception ve request ID korelasyonu var mi? |
| Source map | Production sourcemap yukleme guvenli ve secret siz mi? |
| Release korelasyonu | Git/Vercel commit SHA ile release takibi var mi? |
| Log redaksiyonu | Client/server SDK redaction hook destekliyor mu? |
| Alerting | Threshold, rate, uptime ve escalation var mi? |
| Uptime | Region bazli HTTP monitor var mi? |
| Veri bolgesi | EU/Turkiye veri bolgesi veya yeterli aktarim sozlesmesi var mi? |
| Retention | Log/event saklama suresi kontrol edilebilir mi? |
| KVKK alt isleyen | DPA/alt isleyen listesi mevcut mu? |
| Maliyet | Private beta ve production hacmi icin ongorulebilir mi? |
| Sampling | Severity bazli sampling/dedup kontrolu var mi? |
| Self-hosted | Gerektiginde self-hosted secenek var mi? |
| Export/delete | Event export ve silme talepleri destekleniyor mu? |

## Adapter Ihtiyaclari

Gelecek provider adapter'i DSN/API key, environment, release, request ID, redaction hook, sampling, flush, exception capture ve metric capture alanlarini desteklemelidir. Credential client HTML'e cikmamalidir.
