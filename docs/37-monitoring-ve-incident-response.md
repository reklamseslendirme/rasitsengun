# Monitoring ve Incident Response Runbook

Bu belge Faz 6C-2D-2 icin provider baglamadan hazirlanan teknik incident response temelidir. Hukuki bildirim sureleri ve KVKK kararlarinda kesin yorum yerine hukukcu/KVKK sorumlusu onayi gerekir.

## Genel Ilkeler

- Olayi once dogrula; alarm tek basina kesin ihlal kaniti degildir.
- Request ID, release ve environment korelasyonunu kaybetme.
- Log, audit ve backup kanitlarini silme veya degistirme.
- Secret sizintisi supheliyse ilgili secret rotate edilir.
- Production/staging ayrimi netlesmeden destructive islem yapma.
- Kullanici veya hukukcu bilgilendirmesi gerekliligini hukukcu/KVKK sorumlusuna aktar.

## Site Tamamen Erisilemiyor

- Tespit: liveness/readiness, uptime provider, Vercel status, DNS/SSL kontrolu.
- Ilk 15 dakika: son deploy/release, domain, health ve platform status kontrol edilir.
- Kapatmadan once: DB veya storage saglamken gereksiz rollback yapma.
- Loglar: deployment log, request ID, edge/function error.
- Rotate: secret sizintisi yoksa rotate gerekmez.
- Rollback: son deploy sonrasi basladiysa onceki deployment.
- Kapanis: smoke, health, public ana sayfa ve admin login kontrolu.

## Database Baglantisi Basarisiz

- Tespit: readiness warning, DB connection error, migration readiness alarm.
- Ilk 15 dakika: provider status, DATABASE_URL/DIRECT_URL env varligi, migration status.
- Kapatmadan once: schema push veya manuel SQL calistirma.
- Loglar: redakte DB hata kodu, migration logu.
- Rotate: credential supheli ise DB password rotate.
- Rollback: uygulama rollback veya PITR/backup runbook.
- Kapanis: migration no-op, readiness, kritik workflow smoke.

## Login Saldirisi veya Yuksek Basarisiz Giris

- Tespit: `auth.login.failed`, `auth.login.rate_limited`.
- Ilk 15 dakika: kaynak IP pattern, hedef hesap, rate-limit durumu.
- Kapatmadan once: tum login'i kapatma yerine rate limit/koruma arttirma dusunulur.

## Rate Limit Eventleri

Rate-limit eventleri: `rate_limit.exceeded`, `rate_limit.provider_unavailable`, `rate_limit.provider_timeout`, `rate_limit.provider_auth_failed`, `rate_limit.provider_response_invalid`, `rate_limit.provider_rate_limited`, `rate_limit.configuration_invalid`, `rate_limit.fail_open`, `rate_limit.invalid_client_ip`, `rate_limit.suspicious_burst`, `rate_limit.dry_run_exceeded`. İncelemede token, tam URL, ham Redis key, IP, e-posta, telefon veya form içeriği aranmaz; `policyId`, route, actor role, provider ve güvenli hata kategorisi kullanılır.

Upstash auth/config hatasında hassas policy'ler fail-closed kalır. Yalnız mevcut katalogda `fail_open_with_event` olan public form policy'leri event üreterek açılabilir; yeni global fail-open yoktur. Timeout/quota artışı gerçek route limit aşımıyla karıştırılmaz.

Gerçek staging kabulünde allowed/denied kararları, `provider_auth_failed`, kontrollü offline `provider_timeout`, `provider_unavailable`, `configuration_invalid` ve policy bazlı fail-open eventleri redaction altında doğrulandı. Eventlerde endpoint, host, token, Redis key, HMAC çıktısı, run ID veya ham sentetik subject bulunmadı. Harici monitoring delivery production öncesi hâlâ gereklidir.

## Storage Incident Eventleri

Storage olaylarında `storage.public_access_detected`, `storage.provider_unavailable`, `storage.compensation_failed`, `storage.reconciliation.issue`, `storage.credential_overprivileged` ve upload/download/delete eventleri incelenir. Ham object key, bucket URL, endpoint, access key, secret veya belge adı loglarda aranmaz ve yazılmaz.

Cloudflare R2 anonymous path-style GET/LIST isteği `400 InvalidArgument` döndürebilir. Bu yanıt yalnız non-2xx, fixture/object listesi içermeyen, redirect üretmeyen ve `5xx` olmayan durumda provider-specific deny kabul edilir. Herhangi bir `2xx`, fixture body/list dönüşü veya public redirect `storage.public_access_detected` kritik olayıdır ve release durdurulur.
- Loglar: request ID, route, actor role yoksa anonim, maskeli email.
- Rotate: hedef hesap ele gecmis supheliyse sifre ve session secret degerlendirilir.
- Kapanis: login test, auth regression, audit kontrolu.

## Yetkisiz Belge Erisimi Suphesi

- Tespit: `document.download.denied`, ownership violation, 403/404 spike.
- Ilk 15 dakika: document download route, ownership helper, son release kontrolu.
- Kapatmadan once: belge download gecici kapatma ancak public siteyi durdurma.
- Loglar: request ID, route, actor role, entity type; belge adi/icerigi loglanmaz.
- Rotate: session secret veya storage credential supheliyse rotate.
- Rollback: ilgili release ownership regresyonu yarattiysa rollback.
- Kapanis: `test:security-authorization`, `test:storage-security`.

## Storage Upload/Download Arizasi

- Tespit: storage provider warning, compensation failure, download 404/500.
- Ilk 15 dakika: provider config, bucket ACL, signed/proxy download, local guard.
- Kapatmadan once: metadata silme veya object cleanup yapma.
- Loglar: mime/size aggregate, compensation audit; fileName/path yok.
- Rotate: S3/R2 key supheliyse rotate.
- Kapanis: storage security, reconciliation, upload/download smoke.

## Backup Basarisiz

- Tespit: `backup.failed`, backup verification alarm.
- Ilk 15 dakika: disk alanı, manifest, checksum, backup root.
- Kapatmadan once: eski backup silme.
- Loglar: backup ID, checksum sonucu; local path redakte.
- Rotate: gerekmez, secret sizintisi yoksa.
- Kapanis: `ops:backup:create`, `ops:restore:verify`.

## Restore Rehearsal Basarisiz

- Tespit: `restore.failed`.
- Ilk 15 dakika: manifest, checksum, temp root, SQLite/PostgreSQL restore logu.
- Kapatmadan once: aktif DB uzerinde restore apply yapma.
- Loglar: redakte hata kodu, backup ID.
- Rotate: gerekmez.
- Kapanis: disposable restore rehearsal gecer.

## Mail Gonderim Arizasi

- Tespit: mail provider failed, IntegrationEvent failed.
- Ilk 15 dakika: provider status, allowlist, DNS SPF/DKIM/DMARC.
- Kapatmadan once: gercek kisiye test maili gonderme.
- Loglar: provider type ve message status; mail icerigi yok.
- Rotate: SMTP password supheliyse rotate.
- Kapanis: admin mail test ve event duplicate kontrolu.

## OpenAI veya AI Provider Arizasi

- Tespit: `ai.provider.timeout`, fallback spike, NO_SOURCES artisi.
- Ilk 15 dakika: provider status, key varligi, rate/quota.
- Kapatmadan once: genel model cevabi acma.
- Loglar: model, duration, fallback reason; user prompt tam metni yok.
- Rotate: API key supheliyse rotate.
- Kapanis: `test:ai-rag`, `test:rag-quality`.

## Veri Ihlali Suphesi

- Tespit: yetkisiz erisim, belge exposure, secret leakage veya audit anomaly.
- Ilk 15 dakika: olayi dogrula, request/release korelasyonu, etkilenmis sistemi sinirla.
- Kapatmadan once: log veya audit delili temizleme.
- Loglar: request ID, release, route, actor role, entity type.
- Rotate: etkilenen credential, session secret, storage/mail/API key.
- Rollback: guvenli onceki release veya provider key revoke.
- Bilgilendirme: hukukcu/KVKK sorumlusuna aktar.
- Kapanis: post-incident review ve ilgili regression setleri.

## Secret Sizintisi

- Tespit: public env secret, logda credential, repo tarama.
- Ilk 15 dakika: secret revoke/rotate, etkilenen provider access log.
- Kapatmadan once: panik commit history rewrite yapma; once containment.
- Loglar: secret degeri yazilmaz, yalniz key tipi.
- Kapanis: production-readiness, release-readiness, provider access kontrolu.

## Hatali Migration

- Tespit: failed migration, drift, app error spike.
- Ilk 15 dakika: migration log, `_prisma_migrations`, pre-migration backup.
- Kapatmadan once: schema push veya manuel SQL.
- Rollback: DB backup/PITR + uygulama rollback runbook.
- Kapanis: migrate status, drift diff, critical workflows.

## Hatali Deployment

- Tespit: error spike, health degraded, route 500.
- Ilk 15 dakika: release SHA, build log, changed files.
- Kapatmadan once: DB/storage mutate eden rollback etkisi dusunulur.
- Rollback: onceki Vercel deployment.
- Kapanis: route smoke, lint/typecheck/build.

## DNS/SSL Arizasi

- Tespit: TLS error, domain resolution, canonical mismatch.
- Ilk 15 dakika: DNS record, SSL cert status, Vercel domain status.
- Kapatmadan once: app env degistirme.
- Rotate: gerekmez.
- Kapanis: HTTPS canonical, robots/sitemap, mobile smoke.
## Mail Guvenlik Eventleri

Ek sinyaller: `mail.provider_unavailable`, `mail.timeout`, `mail.recipient_blocked`, `mail.invalid_header`, `mail.retry_exhausted`. Bu eventlerde recipient, subject, body, SMTP host veya credential bulunmamalidir.
