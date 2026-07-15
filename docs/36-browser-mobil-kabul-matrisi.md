# Browser ve Mobil Kabul Matrisi

Bu matris staging internete acildiginda manuel uygulanacak kabul listesidir. Bu fazda fiziksel cihaz testi yapildigi iddia edilmez.

## Cihaz ve Tarayicilar

| Cihaz/Tarayici | Oncelik |
| --- | --- |
| iPhone Safari | P0 |
| Android Chrome | P0 |
| Windows Chrome | P0 |
| Windows Edge | P1 |
| macOS Safari | P1 |

## Kritik Akislar

Her akis mobil tasma, klavye/focus, touch target, loading, hata mesaji, geri tusu, session, cache ve download davranisi acisindan kontrol edilir.

| Akis | Kontrol |
| --- | --- |
| Public ana sayfa | Header, hero, CTA, alt CTA, telefon linki |
| Menu | Mobil menu ac/kapat, aktif link, kaydirma |
| Hizmet sayfasi | Okunabilirlik, CTA, schema/noindex durumu |
| Iletisim | Form validation, telefon/e-posta/adres |
| Randevu | Date/select/input kullanimi, KVKK onayi |
| On gorusme | Uzun form yorgunlugu, hata/success |
| AI Asistan fallback | Provider yokken guvenli insan yonlendirmesi |
| Admin login | Cookie, redirect, no cache |
| Admin mobil menu | Sidebar grup ac/kapat, tasma yok |
| Lead -> client | Yetki, audit, duplicate davranisi |
| Case | Liste/detay, assignment, ownership |
| Belge upload/download | MIME, yetki, download, cache/no-store |
| Appointment | Slot, status, takvim gorunumu |
| Task | Geciken/tamamlanan durumlari |
| Hearing | Yaklasan durusma sirasi |
| Client login | Yalniz kendi paneli |
| Client belge/dosya/bildirim | Baska muvekkil verisi gorunmez |
| Logout | Cookie temizlenir, geri tusu korumali sayfa gostermemeli |
| 404 | Sade hata, stack yok |
| Hata ekrani | Teknik detay yok, tekrar dene CTA |

## Kabul Kriteri

P0 cihaz ve akislar gecmeden private beta baslatilmaz. P1 eksikler owner, tarih ve risk notuyla release gate'e islenir.
