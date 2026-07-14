# Kritik İş Akışları ve Veri Bütünlüğü

## 1. Kapsam

Faz 6B-2 şu hattı denetler:

`Lead -> Müvekkil -> Dosya -> Belge -> Randevu -> Görev -> Duruşma -> Bildirim`

Amaç yeni bir CRM veya state machine kurmak değil; mevcut modellerin server-side mutation sınırlarını transaction, doğrulama, idempotency ve compensation ile güçlendirmektir.

## 2. Transaction Sınırları

- Lead -> client dönüşümünde client create/update ile `convertedClientId` ve lead status aynı Prisma interactive transaction içindedir.
- Lead -> appointment dönüşümünde appointment ile `convertedAppointmentId` aynı transaction içindedir.
- Lead -> case dönüşümünde gerekli client, case ve lead bağlantıları aynı transaction içindedir.
- Public lead/randevu create ile consent log kayıtları aynı transaction içinde tamamlanır.
- Document metadata, deterministik mock analiz ve consent kayıtları aynı DB transaction içindedir. Storage bu transaction dışında olduğu için compensation kullanılır.
- Analytics, IntegrationEvent ve AuditLog ana mutation tamamlandıktan sonra yazılır. Analytics/audit best-effort, entegrasyon queue helper'ı ise hata durumunda `null` döndürerek ana kaydı geri almaz.

## 3. Idempotency ve Duplicate Azaltma

- Dönüşmüş lead tekrar dönüştürülürse bağlı kayıt doğrulanır ve aynı kayıt idempotent sonuç olarak döner.
- Transaction içindeki compare-and-set `updateMany`, eşzamanlı dönüşümde kaybeden transaction'ın yarım hedef kayıt bırakmasını engeller.
- Public lead duplicate kontrolü normalize telefon/e-posta + aynı kategori + aynı özet için kısa zaman penceresi kullanır. Aynı kişinin farklı başvurusu engellenmez.
- Public/client appointment duplicate kontrolü aynı kişi, gün, saat ve kategori/aktif status üzerinden yapılır.
- Case number, task doğal anahtarı ve hearing case+tarih+saat için uygulama seviyesinde duplicate kontrolü vardır.

## 4. İlişki ve Durum Kuralları

- Client ve assigned user kimlikleri DB'de var, aktif ve beklenen rolde olmalıdır.
- Case update ile başka client'a taşınamaz. CLOSED case örtük biçimde yeniden açılamaz.
- Kapalı veya inactive case yeni client document, task ya da hearing kabul etmez.
- Task ve hearing update sırasında başka case/lead/appointment ilişkisine taşınamaz.
- Appointment terminal durumları `REJECTED`, `COMPLETED` ve `CANCELLED`; task terminal durumları `done` ve `cancelled`; hearing terminal durumları `completed` ve `cancelled` olarak server-side korunur.
- Aynı duruma geçiş veri yazmayan güvenli no-op olabilir.
- Modelde süre alanı olmadığı için appointment collision aynı gün+saat slotunda assigned user veya client bazında kontrol edilir.

## 5. Storage Compensation

`StorageProvider` upload yanında server tarafından üretilmiş UUID storage key ile `delete` destekler. Local provider path containment ve UUID key doğrulaması yapar. S3-compatible provider aynı key için SigV4 DELETE üretir.

Akış:

1. Dosya storage'a yazılır.
2. Metadata, analiz ve consent DB transaction'ı çalışır.
3. DB başarısızsa storage object silinir.
4. Silme de başarısızsa belge içeriği, dosya adı veya secret taşımayan compensation failure audit'i yazılır.
5. Kullanıcıya teknik provider/DB ayrıntısı yerine genel upload hatası gösterilir.

## 6. Bildirim Bütünlüğü

- `actionUrl` yalnız internal relative path olabilir.
- CLIENT hedefinde yalnız `/panel` yolları kabul edilir.
- Case, document veya appointment entity bağlantısı hedef CLIENT'a ait olmalıdır.
- Read/archive/restore mutation'ları mevcut ownership query'sini kullanır.
- IntegrationEvent yazımı başarısız olursa başarılı ana CRM mutation geri alınmaz. Background retry/worker bu fazın kapsamı dışındadır.

## 7. Audit Sıralaması

Başarı audit'i yalnız ana mutation başarıyla tamamlandıktan sonra çağrılır. Idempotent no-op tekrarlarında ikinci başarı audit'i ve ikinci conversion event üretilmez. Audit metadata; secret, belge içeriği, tam form metni, local path veya storage credential içermez.

Audit halen best-effort çalışır. Immutable hedef, merkezi alarm ve retention politikası eklenmemiştir.

## 8. Testler

`npm run test:critical-workflows` local SQLite ve fake storage provider ile 55 senaryo doğrular:

- İletişim normalizasyonu ve public duplicate ayrımı
- Lead -> client/appointment/case idempotency
- Dönüşüm rollback ve yarım client bırakmama
- Case/client foreign key ve conflict davranışı
- Appointment/task/hearing/lead/case status geçişleri
- Kapalı case operasyon engeli
- Notification internal path kuralları
- Storage metadata failure cleanup ve cleanup failure raporu
- Mutation öncesi authorization, mutation sonrası audit ve presentation guard kaynak sözleşmeleri

Bu test mevcut auth/ownership, storage security, RBAC, presentation, route smoke ve AI/RAG testleriyle birlikte çalıştırılır.

## 9. Schema Gerektirdiği İçin Ertelenen Riskler

- Çoklu instance için kalıcı idempotency key tablosu
- Case number ve uygun doğal anahtarlar için DB unique constraint
- Task/Hearing string status alanları için enum/check constraint
- Appointment duration/end time ve gerçek interval overlap constraint
- Audit delivery/outbox garantisi
- Storage orphan envanteri ve periyodik reconciliation job

Bu maddeler migration gerektirdiği için Faz 6B-2'de uygulanmadı.

## 10. Faz 6B-3

Sıradaki güvenli faz backup/restore ve sistem sağlığıdır: local/staging yedek alma, geri yükleme provası, audit/compensation alarm görünürlüğü, storage orphan tarama planı, kritik servis health göstergeleri ve operasyonel kurtarma runbook'u hazırlanmalıdır. Production DB, gerçek provider veya deploy adımı ayrı onay gerektirir.

## 11. Faz 6B-3 Sonucu

Local backup/restore ve operasyon görünürlüğü `docs/25-local-backup-restore-ve-operasyon-dayanikliligi.md` belgesinde tanımlandı. Storage compensation hataları artık sistem sağlığı audit özetinde sayılabilir; reconciliation metadata/fiziksel dosya farklarını salt okunur raporlar. Gerçek provider cleanup, production backup ve aktif restore apply halen ayrı onay gerektirir.
