# Güvenlik ve KVKK

## 1. Amaç
Platformdaki kimlik, yetki, kişisel veri, belge ve AI veri işleme risklerini tanımlamak.

## 2. Mevcut Durum
Cookie tabanlı JWT session, bcrypt password, server-side RBAC/ownership helperları, proxy koruması, AuditLog, ConsentLog, rate limit ve sanitize yardımcıları vardır. Session her korumalı istekte aktif kullanıcı ve güncel rol ile DB'den yeniden doğrulanır. KVKK, çerez ve kullanım şartları metinleri hukukçu onayı bekler. Belge yükleme local storage kullanır ve production'da guard ile kapatılır.

## 3. Hedef Mimari
Her kullanıcı yalnızca rolüne ve ilişki sahibi olduğu kayda erişmelidir. ConsentLog açık rıza izini tutmalı, AuditLog kritik admin aksiyonlarını kaydetmeli, belge ve AI verisi KVKK saklama/imha politikasıyla yönetilmelidir.

## 4. Ana Modüller
- RBAC: SUPER_ADMIN, ADMIN, LAWYER, ASSISTANT, EDITOR, CLIENT.
- Cookie auth: httpOnly, sameSite ve production secure cookie.
- AuditLog: admin aksiyon izi.
- ConsentLog: KVKK, açık rıza, iletişim izni, hukuki disclaimer.
- Upload security: MIME allowlist + dosya imzası, boyut limiti, UUID storage key, path traversal guard ve production storage guard.
- Download security: session + ownership kontrollü API route; doğrudan local upload URL erişimi kapalı.
- Presentation security: production fail-closed ve local salt okunur demo davranışı.
- AI security: hukuki tavsiye vermeme, prompt injection önlemleri.
- Admin password security: default admin yasaklanmalı.

## 5. Veri Akışı
Form gönderimlerinde consent checkboxları doğrulanır ve ConsentLog yazılır. Admin aksiyonları role kontrolünden geçer. Belge upload işleminde dosya provider tarafından saklanır, Document metadata DB'ye yazılır. AI konuşmaları consentAccepted ve mesaj kayıtlarıyla tutulur.

## 6. Riskler
- KVKK metinleri canlıya hazır değildir.
- Belge yükleme özel nitelikli veri içerebilir.
- AI provider üçüncü taraf veri aktarımı doğurabilir.
- Production S3/R2 bucket private ACL ve signed/server-side download ile doğrulanmalıdır.
- Dağıtık rate limiting, malware taraması ve merkezi session revocation yoktur.
- Production monitoring yoktur.

## 7. Sonraki Adımlar
KVKK/çerez/kullanım metinleri hukukçu tarafından onaylanmalı, saklama/imha politikası yazılmalı, production S3 erişim politikası ve signed download doğrulanmalı, dağıtık rate limiting/monitoring kurulmalı, production secret ve admin credential standardı uygulanmalıdır.

## 8. Faz 6C-1 Production Güvenlik Sözleşmesi

Production environment artık statik readiness testiyle değerlendirilir. Test; production'da presentation mode, SQLite, local storage, mock mail, default auth secret, HTTP canonical URL, public env secret sızıntısı, public bucket işareti, debug log seviyesi ve readiness onayı olmayan `hybrid_active` kullanımını fail-closed kabul eder.

Kalan production güvenlik işleri: dağıtık rate limiting, malware taraması, merkezi session revocation/MFA değerlendirmesi, immutable audit/alerting, private bucket signed/proxy download doğrulaması, KVKK saklama-imha kararları ve alt işleyen onaylarıdır.

## Faz 6C-2D-3 Rate Limit Notu

Provider-neutral rate-limit katmanı, HMAC tabanlı güvenli key üretimi, client IP/proxy trust sözleşmesi ve merkezi policy kataloğu eklendi. Local/test memory provider production dağıtık koruma yerine geçmez; gerçek provider, KVKK alt işleyen değerlendirmesi ve staging smoke ayrı fazda tamamlanmalıdır.

## Faz 6C-2B-1 Private Storage Notu

Disposable MinIO kabulünün ardından Cloudflare R2 EU staging private bucket da doğrulandı. Anonymous GET/LIST `400 InvalidArgument` ile non-2xx ve veri döndürmeden reddedildi; bucket-scoped token çapraz bucket ve bucket yönetiminde `403` aldı. Production için ayrı bucket/credential, KVKK alt işleyen, saklama-imha, versioning/lifecycle ve backup/export kararları hâlâ hukuk/operasyon onayı bekler.
# Faz 6C-2D-1 Internet Exposure Katmani

Merkezi guvenlik basliklari `proxy.ts` uzerinden eklenir: `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`, `X-Frame-Options`, `Cross-Origin-Opener-Policy`, `Cross-Origin-Resource-Policy`, CSP ve production-only HSTS. Admin, panel, auth, API, upload, download, export ve health rotalari `no-store`; admin/panel/API rotalari `X-Robots-Tag: noindex, nofollow, noarchive` davranir.

CSP baslangic minimumu `default-src 'self'`, `object-src 'none'`, `base-uri 'self'`, `frame-ancestors 'none'`, `form-action 'self'` kurallarini icerir. Next/Tailwind uyumu icin `style-src` altinda sinirli `unsafe-inline` kalir; nonce/hash gecisi teknik borctur. Production `script-src` icinde `unsafe-eval` yoktur.

Her request icin guvenli `x-request-id` uretilir veya formatli inbound deger kabul edilir. Log redaksiyon yardimcisi authorization, cookie, secret isimli alanlar, credential URL, e-posta, telefon ve TC benzeri degerleri maskeler. Health endpointleri secret, host, path, bucket, DB URL veya kayit sayisi dondurmez.

# Faz 6C-2D-2 Teknik Veri Ihlali Proseduru

Teknik surec: olayi dogrula, request/release korelasyonunu belirle, etkilenen sistemi sinirla, ilgili credential'i rotate et, supheli erisimi kapat, audit/monitoring kanitlarini koru, backup butunlugunu dogrula, hukukcu/KVKK sorumlusuna aktar, temiz deployment veya restore uygula, post-incident review yap. Log veya delil temizligi onerilmez.
# Faz 6C-2D-1 Internet Exposure Katmani

Merkezi guvenlik basliklari `proxy.ts` uzerinden eklenir: `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`, `X-Frame-Options`, `Cross-Origin-Opener-Policy`, `Cross-Origin-Resource-Policy`, CSP ve production-only HSTS. Admin, panel, auth, API, upload, download, export ve health rotalari `no-store`; admin/panel/API rotalari `X-Robots-Tag: noindex, nofollow, noarchive` davranir.

CSP baslangic minimumu `default-src 'self'`, `object-src 'none'`, `base-uri 'self'`, `frame-ancestors 'none'`, `form-action 'self'` kurallarini icerir. Next/Tailwind uyumu icin `style-src` altinda sinirli `unsafe-inline` kalir; nonce/hash gecisi teknik borctur. Production `script-src` icinde `unsafe-eval` yoktur.

Her request icin guvenli `x-request-id` uretilir veya formatli inbound deger kabul edilir. Log redaksiyon yardimcisi authorization, cookie, secret isimli alanlar, credential URL, e-posta, telefon ve TC benzeri degerleri maskeler. Health endpointleri secret, host, path, bucket, DB URL veya kayit sayisi dondurmez.
## Faz 6C-2C-1 E-posta Guvenligi

Mail gonderiminde kullanici formundaki adres `From` olarak kullanilmaz. Kullanici adresi gerekiyorsa dogrulanmis `Reply-To` olarak tasinir. Subject, From name, From address, Reply-To, TO/CC/BCC ve correlation ID alanlarinda CRLF/control-character/header injection denemeleri SMTP cagrisindan once reddedilir.

Mail template'leri minimum gerekli veri yaklasimini izler; hassas belge icerigi veya tam form mesaji e-postaya eklenmez.
