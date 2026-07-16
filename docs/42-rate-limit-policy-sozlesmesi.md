# Rate Limit Policy Sozlesmesi

Merkezi katalog `lib/rate-limit/policies.ts` icindedir. Degerler route dosyalarina dagitilmaz.

| Policy | Scope | Limit | Window | Fail mode | Anahtar sinyali |
| --- | --- | ---: | ---: | --- | --- |
| `login` | pre-auth | 8 | 10 dk | `fail_closed` | IP + normalize login identifier |
| `contact_form` | public form | 5 | 10 dk | `fail_open_with_event` | IP + form identity hash |
| `appointment` | public form | 5 | 10 dk | `fail_open_with_event` | IP + telefon/e-posta hash |
| `lead` | public form | 5 | 10 dk | `fail_open_with_event` | IP + telefon/e-posta hash |
| `document_upload` | public form | 6 | 10 dk | `fail_closed` | IP + upload operasyonu |
| `ai_assistant` | public form | 12 | 1 dk | `fail_closed` | IP + kategori/source sinyali |
| `document_download_denied` | authenticated | 20 | 5 dk | `fail_open_with_event` | IP + actor role + denied operation |
| `lead_export` | admin | 3 | 5 dk | `fail_closed` | actor + export operasyonu |
| `mail_test` | admin | 2 | 1 dk | `fail_closed` | actor + mail test operasyonu |

Key icinde ham IP, e-posta, telefon, cookie, session token, belge ID, muvekkil ID veya form icerigi bulunmaz. Keyler `RATE_LIMIT_HASH_SECRET` ile HMAC-SHA256 uzerinden uretilir. Local/test memory provider deterministiktir; production veya staging icin dagitik provider yerine gecmez.

Upstash provider aynı fixed-window semantiğini atomik Lua `EVAL` içinde `INCR`, ilk sayımda `EXPIRE` ve `TTL` ile uygular. Ayrı INCR/EXPIRE round-trip'i yoktur; TTL'siz kalıcı key oluşursa aynı atomik script TTL'yi onarır. Provider timeout, auth, quota, malformed response, network ve config hatalarını gerçek `limit_exceeded` sonucundan ayrı döndürür. Policy bazlı fail mode limiter katmanında aynen korunur.

Gerçek staging kabulünde ana window 30 saniye, expiry fixture 2 saniye ve concurrency fixture 15 istekle sınırlandı. Paralel sonuç 7 allowed / 8 denied ve counter 15 oldu; TTL pozitif kaldı, uzatılmadı ve lost update oluşmadı. Test key'leri yalnız canonical HMAC builder ile üretildi ve exact cleanup sonucu 0 olarak doğrulandı.
