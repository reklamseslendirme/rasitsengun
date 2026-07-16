# Gerçek Upstash Staging Rate Limit Kabulü

## Kaynak ve Kapsam

- Kaynak: `rasit-sengun-staging-rate-limit`
- Amaç: yalnız staging distributed rate-limit kabulü
- Bölge: Frankfurt / `eu-central-1`
- Plan: Free
- Bağlantı: REST + TLS
- Credential: standard writable token

Endpoint, token ve HMAC secret yalnız Git-ignore edilen `.env.staging.local` içinde kullanıldı. Gerçek endpoint, host, database ID, token, HMAC çıktısı veya Redis key raporlanmadı. Endpoint/token çiftinin kaynak kimliği kullanıcı tarafından manuel doğrulanan staging sözleşmesine dayanır; provider yanıtından database adı tahmin edilmedi.

## Preflight

Secret-safe config kontrolü ve düşük etkili `PING` geçti. HTTPS Upstash host sözleşmesi, credentialsız/query'siz URL, güçlü HMAC secret, 1000 ms timeout, retry=0 ve başlangıç acceptance flag `false` doğrulandı. PING başarısından önce hiçbir sentetik key oluşturulmadı.

## Gerçek Provider Kabulü

Mevcut provider'ın atomik Lua `EVAL` yolu gerçek staging üzerinde çalıştırıldı. Script tek round-trip içinde `INCR`, ilk sayımda `EXPIRE`, `TTL` okuma ve eksik TTL onarımı yapar.

- İlk, ikinci ve limitteki son istek allowed
- Limit üstü istek denied
- Sayaç sonucu: 4
- TTL pozitif ve window sınırında
- Sonraki isteklerde TTL tam window'a uzatılmadı
- 2 saniyelik kontrollü expiry fixture sonrası yeni sayaç başladı
- RateLimitResult remaining, retryAfter ve resetAt sözleşmesi geçti

## Concurrency ve İzolasyon

Yük testi yapılmadan 15 kontrollü paralel istek gönderildi. Limit 7 iken sonuç 7 allowed, 8 denied ve counter 15 oldu. Lost update, negatif remaining veya TTL'siz key oluşmadı; SDK retry kapalı kaldı.

Farklı subject, policy ve acceptance run girdileri canonical HMAC key builder üzerinden birbirinden ayrıldı. Aynı canonical input deterministik davrandı. Ham subject ve run ID Redis key, event veya log içinde görünmedi; prefix escape oluşmadı.

## Failure Path ve Gözlemlenebilirlik

Gerçek token değiştirilmeden process memory içinde kontrollü bozulmuş kopya ile tek auth çağrısı yapıldı ve `provider_auth_failed` olarak sınıflandırıldı. Ardından geçerli credential ile PING tekrar geçti.

Timeout testi gerçek Upstash'ı yavaşlatmadan controlled offline hanging transport ile 1000 ms sınırında `provider_timeout` üretti. Network unavailable, invalid configuration, quota ve malformed response ayrımı da remote kota tüketmeden offline regression testlerinde doğrulandı.

Policy kataloğu değişmedi. Hassas login policy provider arızasında fail-closed; yalnız mevcut `fail_open_with_event` public form policy'si event ile fail-open kaldı. Global/sessiz fallback ve memory/noop fallback oluşmadı. Eventlerde endpoint, host, token, Authorization header, Redis key, HMAC, subject, IP veya body bulunmadı.

## Cleanup ve Gate

Runner oluşturabileceği bütün exact acceptance key'lerini önceden takip etti. `KEYS *`, `FLUSHDB`, `FLUSHALL` veya prefix dışı işlem kullanılmadı. Explicit delete ve existence kontrolü sonrası kalan key sayısı `0` oldu.

İlk kabul tüm kontroller ve izin verilen regresyonlar geçtikten sonra ignored staging env'de `RATE_LIMIT_DISTRIBUTED_ACCEPTANCE_PASSED=true` yapıldı. İkinci gerçek kabulde:

- Staging distributed rate-limit gate: `pass`
- Production distributed rate-limit gate: `blocked`
- Cleanup kalan key: `0`

## Kalan Blokajlar

Production Upstash kaynağı ve credential'ı, production proxy trust sözleşmesi, production remote acceptance, gerçek external monitoring delivery, KVKK/hukukçu onayı, Vercel production env, DNS/domain geçişi ve browser/mobile staging kabulü tamamlanmadı. Bu faz production, Supabase, Cloudflare R2, gerçek SMTP, OpenAI, Vercel, DNS, deploy, push, SaaS veya `3010` portuna dokunmadı.
