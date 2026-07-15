# Gerçek Cloudflare R2 Staging Kabulü

Bu belge Faz 6C-2B-2B kapsamında gerçek Cloudflare R2 staging private storage kabulünü kaydeder. Production bucket, production credential, gerçek müvekkil belgesi, production/staging iş verisi, SMTP, OpenAI, Vercel, DNS, deploy, push, SaaS veya `3010` portu kullanılmadı.

## Hedef Sözleşmesi

- Provider: Cloudflare R2, S3-compatible API
- Jurisdiction: European Union
- Storage class: Standard
- Bucket: private staging documents bucket
- Credential: yalnız hedef bucket için Object Read & Write
- Public Access: Disabled, kullanıcı tarafından dashboard üzerinde doğrulandı
- Public Development URL/custom domain: kapalı
- Public base URL: boş
- Region: `auto`
- Uygulama prefix'i: `rasit-sengun/staging`
- Acceptance prefix'i: `rasit-sengun/staging/acceptance/<run-id>/`

Endpoint, account ID, access key, secret key, tam object key ve fixture içeriği test veya dokümantasyon çıktısına yazılmadı. `.env.staging.local` Git-ignore kapsamında kaldı.

## Provider-Specific Anonymous Deny

Cloudflare R2 path-style anonymous GET ve LIST istekleri `400 InvalidArgument` döndürdü. Exact `401/403` yerine aşağıdaki sözleşme kullanıldı:

- Yanıt `2xx` değildir.
- Fixture body veya object listesi dönmez.
- Object key/bucket içeriği sızmaz.
- Public object URL veya redirect üretilmez.
- `400`, `401`, `403` ve bilgi sızdırmayan `404` güvenli ret olabilir.
- `5xx` güvenli ret sayılmaz; provider/test hatasıdır.

Bu koşullar sağlandığı için `400 InvalidArgument` provider-specific deny olarak kabul edildi. Herhangi bir `2xx`, fixture body/list dönüşü veya public redirect release'i durdurur.

## Object ve Dosya Kabulü

Mevcut S3-compatible provider ile aşağıdakiler doğrulandı:

- Upload, HEAD, server-side read, prefix-limited LIST ve DELETE
- Silme sonrası HEAD/read reddi
- SHA-256 checksum eşleşmesi
- Content-Type ve Content-Length eşleşmesi
- Yalnız internal `s3://bucket/key` referansı
- Public URL dönmemesi
- PDF, JPEG, PNG ve DOCX sentetik fixture
- Geçersiz PDF/JPEG signature reddi
- Zero-byte ve limit üstü dosya reddi
- UUID tabanlı object adı
- Path traversal ve prefix escape reddi
- Unicode display adı desteği
- Reddedilen upload sonrasında object bırakılmaması

`S3_KEY_PREFIX` provider anahtar üretimine bağlandı. R2 HEAD yanıtında standart `Content-Length` bulunmadığında imzalı `x-amz-meta-file-size` metadata değeri güvenli fallback olarak kullanılır.

## Proxy Download

Canonical route `/api/documents/[id]/download` olarak kaldı. Session ve ownership kontrolü provider read işleminden önce çalışır. Response `private, no-store`, güvenli `Content-Disposition`, doğru MIME ve `nosniff` başlıklarını kullanır. R2 endpoint veya credential client'a gönderilmez; test fixture checksum'ı server-side read ile eşleşti.

## Compensation ve Reconciliation

Upload başarılı, metadata persist başarısız senaryosunda compensation DELETE object'i kaldırdı. Kontrollü delete failure ana hatayı gizlemeden ayrı event üretti; test object'i gerçek provider ile sonradan temizlendi ve orphan bırakılmadı.

Reconciliation yalnız acceptance prefix'i üzerinde salt okunur çalıştı. Metadata/object mevcut, metadata var-object yok, object var-metadata yok, size mismatch, content-type mismatch, zero-byte, duplicate reference ve prefix dışı object senaryoları raporlandı. Otomatik silme, metadata update veya object taşıma yapılmadı.

## Least Privilege

- Hedef bucket object read/write/list/delete: başarılı
- Başka bucket LIST/PUT: `403`
- CreateBucket: `403`
- DeleteBucket: `403`
- Account bucket listing/management: `403`
- Yeni bucket'lara otomatik erişim: yok

R2 S3 API `GetBucketPolicy`/`PutBucketPolicy` işlemlerinde `501 unsupported` döndürebilir. Bu sonuç permission-denied kanıtı sayılmaz; yalnız uyumluluk notudur. Yönetim yetkisi sınırı CreateBucket, DeleteBucket, account ve cross-bucket `403` sonuçlarıyla doğrulandı.

## Outage ve Observability

Güvenli invalid endpoint, kısa timeout, geçersiz access key kopyası ve geçersiz signature kopyası kontrollü hata üretti; sonsuz bekleme veya yarım object oluşmadı. Liveness etkilenmez, readiness degraded beklenir.

Upload/download/delete, compensation, provider unavailable ve reconciliation event sözleşmeleri memory provider ile doğrulandı. Eventlerde object key, bucket endpoint, access key, secret, belge adı veya fixture body bulunmadı. `storage.public_access_detected` alarm sözleşmesi mevcut; private kabul sırasında yanlış pozitif event oluşmadı.

## Cleanup ve Release Gate

Her preflight ve acceptance run sonunda run-scoped prefix listelendi, tüm sentetik object'ler silindi ve kalan object sayısı `0` doğrulandı. Gerçek acceptance 95 kontrolle, disposable MinIO regresyonu 54 kontrolle geçti.

`STAGING_STORAGE_ACCEPTANCE_PASSED=true` olduğunda staging `Storage` release gate satırı `pass` olur. Şunlar ayrı kalır:

- Production storage bucket ve credential: `blocked`
- Production lifecycle/versioning/retention: `blocked`
- Production backup/export ve restore: `blocked`
- Gerçek staging SMTP, distributed rate-limit provider, external monitoring, Vercel, DNS, browser/mobile staging kabulü ve KVKK: mevcut durumlarını korur

## Komutlar

```bash
npm run test:staging:storage:preflight
npm run test:staging:storage:acceptance
npm run test:storage:acceptance
npm run ops:storage:check
```

Production'a, SMTP/OpenAI sağlayıcılarına, Vercel/DNS'e, deploy/push akışına veya `3010` portuna dokunulmadı.
