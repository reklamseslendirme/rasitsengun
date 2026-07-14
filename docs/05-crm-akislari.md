# CRM Akışları

## 1. Amaç
Ziyaretçiden müvekkil dosyasına uzanan operasyonel dönüşüm hattını tanımlamak.

## 2. Mevcut Durum
Lead, Appointment, User, ClientCase, Document, Task, InternalNote, Hearing ve Notification modelleri mevcuttur. Admin ekranları lead yönetimi, randevu, müvekkil, dosya, görev, not ve duruşma operasyonlarını destekler.

## 3. Hedef Mimari
CRM, Visitor -> AI Conversation -> Lead -> Appointment -> Client -> Case -> Document -> Task -> Hearing -> Closure yolculuğunu izlenebilir hale getirmelidir. Her aşamada kaynak, consent, sorumlu kişi, durum ve sonraki aksiyon görülebilmelidir.

## 4. Ana Modüller
- Lead capture: ön görüşme, AI, hesaplama ve iletişim formları.
- Qualification: lead score, urgency, deadline risk.
- Appointment: randevu talebi, onay, avukat atama.
- Client conversion: lead'den client user ve case üretimi.
- Case ops: document, task, note, hearing ve timeline.
- Notifications: in-app ve hedefte mail/WhatsApp.

## 5. Veri Akışı
Public form veya AI asistan Lead üretir. Lead, admin tarafından randevuya veya müvekkile dönüştürülür. Müvekkil için ClientCase açılır, Document kayıtları bağlanır, Task ve Hearing ile operasyon takip edilir. ConversionEvent ve IntegrationEvent kayıtları büyüme/entegrasyon izini tutar.

## 6. Riskler
- Lead kaynak takibi eksik veya tutarsız kalırsa SEO/CRM ölçümü zayıflar.
- Mail/WhatsApp gerçek gönderim yoktur.
- Süre riski olan dosyalarda manuel takip hatası hukuki risk doğurur.
- Demo seed verisi production'a taşınmamalıdır.

## 7. Sonraki Adımlar
Lead pipeline statüleri standardize edilmeli, SLA/hatırlatma kuralları eklenmeli, conversion analytics güçlendirilmeli ve randevu onayı mail/WhatsApp ile entegre edilmelidir.

## 8. Faz 6B-2 Bütünlük Kuralları

- Lead dönüşümleri client/appointment/case kaydı ile lead bağlantısını aynı transaction içinde tamamlar ve tekrar çağrıda duplicate üretmez.
- Public lead ve randevu gönderimlerinde normalize edilmiş iletişim bilgisi, içerik ve zaman dilimi üzerinden kısa süreli duplicate azaltma uygulanır.
- Case client ilişkisi update sırasında serbestçe değiştirilemez; case numarası için uygulama seviyesinde duplicate kontrolü yapılır.
- Kapalı case yeni document/task/hearing kabul etmez. Task ve hearing başka case'e update ile taşınamaz.
- Randevu çakışması mevcut modelde süre alanı bulunmadığı için aynı gün ve aynı saat diliminde assigned lawyer veya client bazında kontrol edilir.
- Bildirim action URL'leri internal relative path olmak zorundadır; CLIENT hedeflerinde yalnız `/panel` ve sahip olunan entity bağlantıları kabul edilir.
- Audit başarı mutasyonundan sonra best-effort yazılır. Entegrasyon event hatası ana CRM kaydını geri almaz.

Race-proof global benzersizlik için yeni unique constraint veya idempotency tablosu gerekir. Faz 6B-2 schema değiştirmediği için public duplicate ve case number yarış koşullarının çok dar bir bölümü production riski olarak kalır.
