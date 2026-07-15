# Internete Acilma Guvenlik Katmani

Bu belge Faz 6C-2D-1 kapsaminda remote credential kullanmadan hazirlanan guvenlik katmanini kaydeder. Production DB, staging DB, Supabase, S3/R2, SMTP, OpenAI, Vercel, DNS, deploy, push veya 3010 portu kullanilmadi.

## Ortam Siniflandirmasi

Uygulama ortamlari server-side sinyallerle siniflandirilir:

| Ortam | Davranis |
| --- | --- |
| `local_presentation` | Local, dis servis yok, noindex kabul edilebilir, yazmalar presentation guard ile kisitli |
| `local_development` | Gelistirme, HSTS yok |
| `preview` | `noindex, nofollow, noarchive`, production canonical kabul edilmez |
| `staging` | `noindex, nofollow, noarchive`, ayrik provider sozlesmesi |
| `production` | HTTPS canonical, HSTS, public SEO sayfalari indexlenebilir |
| `test` | Noindex ve remote baglantisiz test davranisi |

Kullanici header, query veya cookie degeri ortam belirleyemez.

## Security Headers

Merkezi header uygulamasi `proxy.ts` ve `lib/security/headers.ts` uzerindedir:

- `X-Content-Type-Options: nosniff`
- `Referrer-Policy: strict-origin-when-cross-origin`
- `Permissions-Policy`
- `X-Frame-Options: DENY`
- `Cross-Origin-Opener-Policy: same-origin`
- `Cross-Origin-Resource-Policy: same-origin`
- `Content-Security-Policy`
- `Strict-Transport-Security` yalniz production runtime'da

Private rotalar ve API rotalari `Cache-Control: no-store` alir. Public SEO rotalarina global `no-store` verilmez.

## CSP

Baslangic CSP minimumlari:

- `default-src 'self'`
- `object-src 'none'`
- `base-uri 'self'`
- `frame-ancestors 'none'`
- `form-action 'self'`
- `script-src 'self'` production'da `unsafe-eval` icermez

`style-src 'unsafe-inline'` Next/Tailwind uyumu icin gecici istisnadir. Nonce/hash gecisi teknik borctur.

## Robots ve Canonical

Preview, staging, test ve local presentation metadata/robots seviyesinde noindex davranir. Production robots admin, panel, login/logout, API ve upload rotalarini disallow eder. Sitemap yalniz indexing acik ortamlarda uretilir.

## Health ve Request ID

`/api/health/live` yalniz `{ ok: true }` dondurur. `/api/health/ready` secret icermeyen toplu readiness ozeti dondurur; DB URL, host, kullanici, bucket, path, kayit sayisi veya stack trace gostermez.

Her request icin guvenli `x-request-id` uretilir veya formatli inbound deger kabul edilir. Uzun veya kontrolsuz inbound deger degistirilir.

## Log Redaksiyonu

`lib/security/redact.ts` credential URL, bearer token, cookie/secret alanlari, e-posta, telefon ve TC benzeri degerleri maskeler. Operasyonel olarak request ID, route pattern, method, status, sure, hata kategorisi, actor role ve entity type kullanilabilir.

## Kalan Istisnalar

- CSP nonce/hash gecisi yapilmadi.
- Harici monitoring provider yok.
- Dagitik rate limiting yok.

## Faz 6C-2D-3 Güncellemesi

Dağıtık provider henüz bağlanmadı; ancak provider-neutral rate-limit katmanı, policy kataloğu, güvenli key üretimi, client IP doğrulaması ve 429 header sözleşmesi hazırlandı. Internet exposure hâlâ gerçek provider, proxy trust ve staging smoke bekler.
- Gercek staging/production uzerinde browser header dogrulamasi yapilmadi.

## Faz 6C-2D-2 Baglantisi

Request ID, release bilgisi, redaction ve readiness alanlari observability event sozlesmesine baglandi. Health endpointleri artik `observabilityConfigured`, `observabilityProvider`, `alertRulesLoaded` ve `releaseKnown` gibi secret icermeyen toplu alanlari dondurebilir.
