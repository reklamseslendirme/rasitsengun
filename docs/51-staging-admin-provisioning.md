# Staging Ana Yönetici Provisioning

## Amaç ve Hesaplar

Bu komut yalnız doğrulanmış staging PostgreSQL veritabanında aşağıdaki iki ana yönetici hesabını idempotent biçimde oluşturmak veya kontrollü güncellemek için hazırlanmıştır:

- Muhammet Raşit Şengün: `r.sengun@rasitsengun.av.tr`
- Yusuf SELEK: `yusufmertselek@gmail.com`

Mevcut en yüksek yönetici rolü `SUPER_ADMIN` olduğundan iki hesap bu role atanır. Yeni rol, schema veya migration eklenmez.

## Komut

```bash
npm run ops:staging:provision-admins
```

Geçici parola komut satırı argümanı, source, dokümantasyon veya Git dosyasından alınmaz. Kullanıcı komutu çalıştırmadan önce parolayı yalnız kendi terminal oturumunda `STAGING_ADMIN_TEMP_PASSWORD` environment değişkeni olarak sağlamalıdır. Komut parola değerini veya hash'ini çıktıya yazmaz.

Parola en az 14 karakter, büyük harf, küçük harf, rakam ve özel karakter içermelidir. Bilinen placeholder/örnek parçaları reddedilir. Saklama için mevcut `lib/auth/password.ts` içindeki bcrypt cost 12 helper'ı kullanılır; plaintext veritabanına yazılmaz.

## Staging Guard

Komut `.env.staging.local` dosyasının Git-ignore kapsamında olduğunu doğrular ve mevcut staging kimlik sözleşmesini uygular:

- `APP_ENV=staging`
- Supabase staging provider sözleşmesi
- Beklenen host, database ve project-ref eşleşmesi
- Production sinyali reddi
- Remote migration onayı
- Tamamlanmış staging PostgreSQL kabul flag'i
- `PRESENTATION_MODE=false`

Kimlik veya parola preflight'i başarısızsa Prisma bağlantısı kurulmadan ve remote write yapılmadan komut durur. PostgreSQL client yalnız komut süresince üretilir; wrapper sonunda local SQLite Prisma client'ını geri yükler.

## Idempotency ve Audit

İki kullanıcı tek transaction içinde e-posta ile upsert edilir. Mevcut kullanıcı silinmez; yalnız adı, normalize e-postası, `SUPER_ADMIN` rolü, aktif durumu ve parola hash'i kontrollü güncellenir. Eksik kullanıcı oluşturulur. Başka kullanıcı veya müvekkil kayıtlarına dokunulmaz.

Her create/update için secret içermeyen `AuditLog` kaydı oluşturulur. Audit metadata yalnız staging provisioning scope, normalize e-posta, rol, aktif durum ve parolanın hash olarak saklandığı bilgisini içerir. Audit yazımı başarısızsa transaction geri alınır.

## Login ve Yetki

Provisioning sonrasında iki hesap e-posta ile tekrar okunur; aktif durum, `SUPER_ADMIN` rolü, doğru parola doğrulaması, yanlış parola reddi ve mevcut `/admin` authorization sözleşmesi process içinde kontrol edilir. User modelinde `emailVerified` veya `mustChangePassword` alanı bulunmadığından bu faz böyle bir alan eklemez.

İlk girişten sonra iki yöneticinin birbirinden farklı kalıcı parola belirlemesi gerekir. Zorunlu ilk giriş parola değişimi UI/akışı mevcut değildir ve sonraki auth UX fazı için açık blocker'dır.

`SUPER_ADMIN` mevcut RBAC ile admin dashboard, müvekkiller, dosyalar, belgeler, randevular, ön görüşme talepleri, makaleler, hizmet alanları, programatik SEO, AI görüşmeleri, AI içerik, sistem sağlığı, kullanıcı yönetimi ve site ayarlarına erişebilir.

## Production Ayrımı

Bu staging hesapları production hesabı veya production provisioning onayı değildir. Domain değişikliği kullanıcı hesabının kimliğini otomatik değiştirmez. Staging veritabanından production veritabanına geçildiğinde hesaplar ayrı production kimlik kapısı, ayrı runtime parolaları ve ayrı audit kanıtıyla yeniden güvenli biçimde oluşturulmalıdır.
