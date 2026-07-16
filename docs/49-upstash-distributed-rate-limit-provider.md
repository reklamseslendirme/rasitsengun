# Upstash Distributed Rate Limit Provider

Bu belge Faz 6C-3A kapsamında eklenen Upstash Redis dağıtık rate-limit provider temelini ve Faz 6C-3B gerçek staging kabul sonucunu kaydeder. Credential değerleri yalnız Git-ignore edilen `.env.staging.local` içinde tutulur; source, dokümantasyon ve kullanıcı çıktısına yazılmaz.

## Kaynak ve Rol

Kullanıcı tarafından `rasit-sengun-staging-rate-limit` adlı Free plan staging kaynağı Frankfurt / `eu-central-1` bölgesinde oluşturuldu. REST API ve TLS aktiftir. Endpoint/token çifti kullanıcı tarafından staging kaynağı olarak manuel doğrulandı; provider API database adını güvenilir biçimde döndürmediği için kimlik tahmin edilmedi.

Upstash yalnız mevcut provider-neutral rate-limit katmanının distributed counter adapter'ıdır. Route policy kataloğu, limit/window değerleri, HMAC key üretimi ve policy bazlı fail-open/fail-closed kararları mevcut uygulama katmanında kalır.

## Environment Sözleşmesi

```bash
RATE_LIMIT_PROVIDER="upstash"
RATE_LIMIT_PROVIDER_TIMEOUT_MS="1000"
RATE_LIMIT_DISTRIBUTED_ACCEPTANCE_PASSED="false"
UPSTASH_REDIS_REST_URL=""
UPSTASH_REDIS_REST_TOKEN=""
```

`UPSTASH_REDIS_REST_URL` ve `UPSTASH_REDIS_REST_TOKEN` yalnız server-side kullanılır. `NEXT_PUBLIC_` öneki kullanılamaz. URL yalnız HTTPS, credentialsız ve query'siz `*.upstash.io` hostunu kabul eder. Token boş olamaz ve hiçbir log, health/readiness veya public response içine yazılmaz.

Local/test varsayılan provider `memory` olarak kalır. Env alanları dolu olsa bile `RATE_LIMIT_PROVIDER=memory` iken Upstash client çağrısı yapılmaz. `memory`, `noop` ve `unconfigured` staging/production readiness için geçerli distributed provider değildir.

## Atomik Fixed Window

Provider resmî `@upstash/redis` HTTP istemcisini kullanır. Her kontrol tek Lua `EVAL` çağrısında:

1. `INCR` ile sayacı atomik artırır.
2. İlk sayımda `EXPIRE` ile window TTL'sini kurar.
3. `TTL` değerini aynı script içinde okur.
4. TTL eksikse aynı atomik script içinde onarır.

Böylece INCR ile EXPIRE arasında crash kaynaklı kalıcı key bırakılmaz. Key, mevcut HMAC-SHA256 üretiminden gelir; ham IP, e-posta, telefon, cookie, session token, user agent, belge/müvekkil ID veya form içeriği içermez. Key uzunluğu provider girişinde sınırlandırılır.

## Timeout ve Hata Sözleşmesi

Resmî istemci retry yapmadan, request başına timeout sinyaliyle kullanılır. Adapter ayrıca bounded timeout uygular. Şu durumlar ayrı kategorilerdir:

- Configuration invalid
- Authentication/write denied
- Timeout
- Network unavailable
- Provider quota/rate limit
- Invalid provider response
- Redis command error
- Gerçek route limit exceeded

Provider problemi global fail-open oluşturmaz. `login`, belge upload, AI asistan, export ve mail test gibi hassas policy'ler mevcut `fail_closed` davranışını korur. Yalnız katalogda `fail_open_with_event` olan public form/izleme policy'leri event ile açılabilir. Dry-run yalnız mevcut `dryRunAllowed` policy'lerde çalışır.

## Observability

Timeout, auth, invalid response, provider quota, configuration ve availability eventleri ayrıdır. Eventlerde token, tam URL, Redis key, HMAC digest, ham identifier veya request body bulunmaz. Provider adı düşük hassasiyetli `upstash` enum'u olarak kullanılabilir.

## Offline Kabul

`npm run test:rate-limit:upstash` inject edilen gerçekçi fake `eval` transportuyla adapter'ın Lua/EVAL yolunu çalıştırır. Testler config, URL güvenliği, allowed/denied semantiği, remaining/reset/retry-after, expiry, concurrency, identifier/policy/prefix izolasyonu, HMAC privacy, atomic TTL, timeout, network, auth, write denial, provider quota, malformed response, dry-run, fail mode, memory/noop fallback reddi ve server-only guard davranışını kapsar.

Offline test sayısı: 53 kontrol. Gerçek URL, token, kullanıcı verisi veya remote Upstash çağrısı kullanılmadı.

## Release Gate

- Upstash provider implementasyonu: hazır
- Offline integration testleri: pass
- Gerçek staging distributed acceptance: pass
- Production distributed rate limiting: blocked

Gerçek PING, atomik counter/TTL, limit denial, concurrency, isolation, auth failure, redaction ve cleanup tamamlandıktan sonra yalnız ignored staging env'de `RATE_LIMIT_DISTRIBUTED_ACCEPTANCE_PASSED=true` yapıldı. Geçerli config tek başına yeterli değildir; production credential, quota, gerçek latency/outage, monitoring delivery ve KVKK alt işleyen değerlendirmesi ayrı kabul gerektirir.

## Sonraki Manuel Adım

Onaylı staging acceptance fazında yalnız aşağıdaki server-side env alanları doldurulmalıdır:

- `RATE_LIMIT_PROVIDER`
- `RATE_LIMIT_PREFIX`
- `RATE_LIMIT_HASH_SECRET`
- `RATE_LIMIT_TRUST_PROXY`
- `RATE_LIMIT_DRY_RUN`
- `RATE_LIMIT_PROVIDER_TIMEOUT_MS`
- `UPSTASH_REDIS_REST_URL`
- `UPSTASH_REDIS_REST_TOKEN`

Gerçek acceptance geçtikten sonra `RATE_LIMIT_DISTRIBUTED_ACCEPTANCE_PASSED` ayrı kanıtla `true` yapılabilir. Production, Vercel, DNS, Supabase, R2, SMTP, OpenAI, deploy, push, SaaS ve `3010` portu bu fazın dışındadır.
