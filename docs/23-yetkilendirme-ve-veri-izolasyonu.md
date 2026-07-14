# Yetkilendirme ve Veri İzolasyonu

## 1. Kapsam

Faz 6B-1; public, admin ve müvekkil iş akışlarında server-side yetkilendirme, IDOR/BOLA riski, belge erişimi, session güncelliği ve presentation mode izolasyonunu denetledi. Prisma schema/migration, production DB, Supabase veya gerçek provider kullanılmadı.

## 2. Erişim Matrisi

| Aktör | İzin verilen alan |
| --- | --- |
| Public ziyaretçi | Public sayfalar ve doğrulanmış public form girişleri |
| Müvekkil | Yalnız session `sub` değeriyle eşleşen profil, dosya, belge, randevu ve bildirimler |
| LAWYER | Yalnız kendisine atanmış lead, dosya, randevu ve bunlara bağlı görev/not/duruşma/belgeler |
| ASSISTANT | Mevcut `canManageCases` kapsamındaki operasyon kayıtları; kullanıcı/secret yönetimi hariç |
| ADMIN | Yönetim kayıtları; SUPER_ADMIN rolü ve kayıtları hariç |
| SUPER_ADMIN | Mevcut yönetim yetkilerinin tamamı |
| Presentation demo admin | Yalnız development + local host, salt okunur admin sunumu |
| Presentation demo müvekkil | Yalnız development + local host, salt okunur ve kendi sentetik demo verileri |

## 3. Denetlenen Yüzey

- 24 admin sunum rotası ve 6 müvekkil panel rotası
- Public iletişim, randevu, ön görüşme, belge upload, AI asistan ve login akışları
- 16 action dosyasında 84 export edilen server action
- Login, logout, lead export ve belge download olmak üzere 4 route handler
- Local/S3 storage provider, dosya adı/key üretimi, MIME ve boyut kontrolleri

## 4. Bulunan Sorunlar

- JWT içindeki rol/aktiflik bilgisi DB'den yeniden doğrulanmıyordu.
- Panel sayfaları session varlığını kontrol ediyor, merkezi `CLIENT` rol guard'ı kullanmıyordu.
- Client belge upload formundaki `caseId` ownership kontrolü olmadan kaydedilebiliyordu.
- Belge bağlantıları doğrudan public `fileUrl` değerini açıyordu.
- LAWYER bazı update action'larında mevcut nesnenin eski ilişkisi kontrol edilmeden ID ile update yapabiliyordu.
- ADMIN, doğrudan action çağrısıyla SUPER_ADMIN rolü/kaydı üzerinde işlem deneyebiliyordu.
- Presentation mode production için mutlak fail-closed ve local write engeli içermiyordu.
- Login redirect doğrulaması iki farklı yerde çoğaltılmıştı ve login rate limit yoktu.
- Export işlemi auditlenmiyor ve spreadsheet formula injection'a karşı hücre koruması uygulamıyordu.

## 5. Yapılan Düzeltmeler

- Session token sonrası kullanıcı `id + email + isActive` ile DB'den yeniden okunur; rol güncel DB kaydından alınır.
- Production ortamında varsayılan geliştirme JWT secret'ı kullanılamaz.
- `requireClientSession` tüm panel sayfaları ve client action'larında merkezi guard olarak kullanılır.
- Case, document, appointment ve notification için ortak ownership `where` üreticileri eklendi.
- LAWYER update işlemleri hem mevcut kaydın eski ilişkisini hem yeni relation ID'lerini kontrol eder.
- ADMIN, SUPER_ADMIN rolü atayamaz veya SUPER_ADMIN kaydını değiştiremez; client action'ları yalnız gerçek CLIENT hedefini günceller.
- Atanmamış AI görüşmeleri LAWYER kapsamından çıkarıldı.
- Internal redirect doğrulaması merkezileştirildi; external, protocol-relative, backslash ve encoded backslash hedefleri reddedilir.
- Presentation mode production'da kapalı, localde GET/HEAD/OPTIONS dışında salt okunurdur.

## 6. Belge Erişimi

Belge listeleri artık doğrudan storage URL'si göstermez. `/api/documents/[id]/download` önce session ve ownership sorgusu yapar; yetkisiz istekte storage okunmadan genel `404` döner. Başarılı yanıt `private, no-store`, `nosniff` ve güvenli `Content-Disposition` kullanır. Doğrudan local `/uploads/...` istekleri proxy tarafından `404` ile kapatılır.

Upload doğrulaması allowlist MIME yanında PDF/JPEG/PNG/DOC/DOCX dosya imzasını, pozitif boyutu ve üst limiti kontrol eder. Stored key kullanıcı dosya adından değil UUID ve server-side klasör sanitization ile üretilir.

Production S3/R2 için private bucket ACL ve signed/server-side imzalı GET ayrıca zorunludur; mevcut local route tek başına bucket politikasını güvenli yapmaz.

## 7. Presentation İzolasyonu

`PRESENTATION_MODE=true` yalnız development ve local/private hostlarda çalışır. Production veya managed runtime'da demo auth oluşturulmaz. Local presentation sırasında admin/panel/public form POST istekleri `403` alır; demo kimliği server action, gerçek storage, mail veya OpenAI işlemi başlatamaz.

## 8. Audit Log

Müvekkil, dosya, belge, kullanıcı/rol, AI/provider, archive ve kritik CRM değişikliklerindeki mevcut audit kayıtları korundu. Belge download ve lead CSV export audit kapsamına eklendi. Metadata içine secret, belge içeriği, parola veya tam hassas form metni yazılmaz.

Audit sistemi best-effort çalışır; merkezi alarm, immutable log hedefi ve retention politikası production işi olarak kalır.

## 9. Güvenlik Testleri

`test:security-authorization` 29 senaryoda internal redirect, rol yükseltme, aktif session kullanıcısı, Client A/B case/document/appointment/notification izolasyonu, LAWYER atama kapsamı, anonymous/client admin route reddi, production presentation fail-closed, local presentation read-only ve direct upload URL engelini doğrular.

`test:storage-security` 13 senaryoda geçerli/geçersiz MIME imzası, unsupported MIME, boş/aşırı büyük dosya, traversal klasörü, UUID key, kullanıcı storage key override denemesi, path containment ve header injection güvenliğini doğrular.

## 10. Faz 6C / Production Riskleri

- Dağıtık rate limiting ve bot/spam koruması
- Private S3/R2 ACL, signed URL ve provider download testi
- Malware/antivirüs taraması, karantina ve orphan dosya telafisi
- Merkezi session revocation/token blacklist ve MFA değerlendirmesi
- Audit log alarmı, immutability ve retention
- Security headers/CSP production doğrulaması
- Gerçek reverse proxy ve browser E2E saldırı senaryoları
- KVKK saklama/imha ve veri sahibi başvuru operasyonu

## 11. Faz 6B-2 ile Korunan Operasyon Sınırları

Yetkilendirme kontrolleri artık kritik mutation öncesinde ilişki varlığını da doğrular. LAWYER yalnız atanmış lead/case/appointment kapsamındaki task ve hearing kayıtlarını işleyebilir; ilişkisiz görevde yalnız kendi ataması kabul edilir. Case client ilişkisi, task/hearing case ilişkisi ve CLIENT notification entity ilişkisi update sırasında kontrolsüz değiştirilemez.

Presentation mode proxy korumasına ek olarak kritik public/admin/client server action girişlerinde de salt okunur kontrol korunur. Bu ek katman auth/cookie mimarisini değiştirmez ve production'da presentation bypass açmaz.

Yeni bütünlük testleri mevcut `test:security-authorization` ve `test:storage-security` setlerini tamamlar. Ayrıntılı transaction, idempotency ve compensation sözleşmesi `docs/24-kritik-is-akislari-ve-veri-butunlugu.md` belgesindedir.
