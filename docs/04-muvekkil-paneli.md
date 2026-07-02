# Müvekkil Paneli

## 1. Amaç
Müvekkil panelinin dosya takibi, belge paylaşımı, randevu ve bildirim süreçlerinde self-servis alan olarak rolünü tanımlamak.

## 2. Mevcut Durum
`app/(client)/panel` altında panel ana sayfası, dosyalarım, belgelerim, randevularım, bildirimlerim ve profilim sayfaları vardır. Panel cookie session ile korunur. Mevcut seviye başlangıç/MVP iskeletidir.

## 3. Hedef Mimari
Müvekkil paneli, yalnızca ilgili müvekkilin kendi ClientCase, Document, Appointment ve Notification kayıtlarına eriştiği güvenli bir alan olmalıdır. Belge yükleme production storage ile, bildirimler mail/WhatsApp entegrasyonlarıyla desteklenmelidir.

## 4. Ana Modüller
- Dosya görünümü: dosya durumu, duruşma, görev ve timeline özeti.
- Belge alanı: güvenli yükleme ve belge listesi.
- Randevu alanı: yeni talep ve geçmiş randevular.
- Bildirimler: in-app, ileride mail/WhatsApp destekli.
- Profil: iletişim ve temel müvekkil bilgileri.

## 5. Veri Akışı
Client role kullanıcı panele giriş yapar. Panel, session `sub` değeriyle User kaydını bulur ve ilişkili ClientCase, Document, Appointment, Notification kayıtlarını filtreler. Belge yükleme Document kaydı üretir ve storage provider üzerinden dosyayı saklar.

## 6. Riskler
- Müvekkil verisi izolasyonu kritik güvenlik riskidir.
- Local storage production için uygun değildir.
- Belge yükleme özel nitelikli veri içerebilir.
- Panel henüz tam self-servis ürün seviyesinde değildir.

## 7. Sonraki Adımlar
Object-level authorization test edilmeli, storage provider bağlanmalı, belge indirme yetkileri netleştirilmeli ve müvekkil paneli için E2E test senaryoları hazırlanmalıdır.
