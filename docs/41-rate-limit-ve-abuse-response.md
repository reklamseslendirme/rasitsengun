# Rate Limit ve Abuse Response Runbook

Rate-limit eventleri ham IP, e-posta, telefon, token veya key icermez. Inceleme `policyId`, route, actor role, retry-after ve outcome uzerinden yapilir.

| Olay | Tespit | Ilk mudahale | Policy | Fail modu | Geri alma |
| --- | --- | --- | --- | --- | --- |
| Login brute-force | `rate_limit.exceeded` + `login` policy artisi | Hedef hesabi ve auth audit kayitlarini incele | `login` | `fail_closed` | Limit degeri normale cekilir |
| Public form spam | `contact_form`, `lead`, `appointment` eventleri | Duplicate/idempotency ve form validation kontrol edilir | Public form policyleri | Gerekirse gecici fail-open | Yanlis pozitifte window artirilir |
| AI maliyet saldirisi | `ai_assistant` limit asimi | AI provider ve conversion kayitlari kontrol edilir | `ai_assistant` | `fail_closed` | Maliyet riski bitince limit normale doner |
| Belge upload abuse | `document_upload` limit asimi | Storage/MIME/size kayitlari incelenir | `document_upload` | `fail_closed` | Guvenli kullanici icin manuel destek verilir |
| Yetkisiz belge tarama | `document.download.denied` + `rate_limit.suspicious_burst` | Actor scope ve ownership loglari incelenir | `document_download_denied` | Denied akista 404 korunur | Gerekirse session iptal/MFA fazi |
| Export abuse | `lead_export` limit asimi | AuditLog ve rol kapsamı incelenir | `lead_export` | `fail_closed` | Yetkili operasyon icin kontrollu tekrar |
| Provider outage | `rate_limit.provider_unavailable` | Provider status ve release gate kontrol edilir | Etkilenen policy | Kritiklerde fail-closed | Provider duzelince dry-run kapatilir |
| Yanlis pozitif | Kullanici sikayeti + policy event | Actor/route bazli etkilenme kontrol edilir | Ilgili policy | Gerekirse gecici fail-open | Policy window/limit revize edilir |
| Proxy/IP hatasi | `rate_limit.invalid_client_ip` | `RATE_LIMIT_TRUST_PROXY` ve reverse proxy zinciri incelenir | Client IP sozlesmesi | Production pass verilmez | Proxy sozlesmesi dogrulanir |
| Provider quota dolmasi | Provider unavailable veya quota metriği | Kritik endpointler fail-closed kalir | Tum policyler | Public formda kontrollu fail-open | Kota/plan artisi ve tekrar smoke |

Kritik provider outage sampling ile kaybolmamalidir. Tekil 429, tek validasyon hatasi veya normal kullanici tekrar denemesi kritik alarm kabul edilmez.
