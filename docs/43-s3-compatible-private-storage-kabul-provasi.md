# S3-Compatible Private Storage Kabul Provasi

Faz 6C-2B-1 kapsaminda gercek S3/R2 credential kullanmadan disposable local MinIO uzerinde private bucket kabul provasi hazirlandi.

## Topoloji

- Image: `minio/minio:latest`
- Yardimci image: `minio/mc:latest`
- Binding: yalniz `127.0.0.1` uzerinde benzersiz gecici portlar
- Bucket: `legal-documents-acceptance-<suffix>`
- Credential: test sirasinda uretilen gecici root ve runtime credential
- Cleanup: container, volume ve temp fixture dizini test sonunda silinir
- 3010/3011 portlarina dokunulmaz

## Kabul Sonuclari

`npm run test:storage:acceptance` su alanlari dogrular:

- Anonymous bucket list: `403`
- Anonymous object GET/PUT/DELETE/HEAD: `403`
- Provider upload/read/head/delete: basarili
- PDF, JPEG, PNG ve DOCX sentetik fixture upload: basarili
- Gecersiz signature, zero-byte ve limit ustu dosya: reddedildi
- Reddedilen dosya bucket'ta kalmadi
- Object key canonical `documents/<uuid>.<ext>` formatinda kaldi
- Public object URL donmedi; S3 kaydi internal `s3://bucket/key`
- Checksum upload/read/download akisinda eslesti
- Runtime credential bucket delete ve baska bucket/prefix islemlerinde reddedildi
- Compensation metadata failure sonrasi object delete cagirdi
- Delete failure ayri event olarak raporlandi
- Reconciliation salt okunur rapor uretti; silme/update yapmadi
- Provider outage timeout ile sonlandi ve credential/endpoint sizdirmadi

## Canonical Download Karari

Canonical model uygulama proxy download route'udur: `/api/documents/[id]/download`.

Bu modelde session ve ownership kontrolu uygulama katmaninda kalir, bucket private kalir, access key/secret browser'a cikmaz ve `Content-Disposition`, `Content-Type`, private/no-store cache headerlari merkezi route tarafindan verilir. Signed URL bu fazda etkinlestirilmedi; buyuk dosya/performance ihtiyacinda kisa TTL ve tek object kapsami ile ayrica degerlendirilebilir.

## Reconciliation

S3-compatible inventory sozlesmesi yalniz belirli canonical prefix altinda object key, size, ETag ve last modified gibi guvenli metadata okur. Object body indirmez, prefix disina cikmaz, otomatik silme veya metadata update yapmaz.

## Observability

Eklenen storage eventleri upload, download, delete, compensation, provider outage, reconciliation, public access ve over-privileged credential sinyallerini kapsar. Event metadata ham object key, bucket URL, endpoint, access key, secret veya belge adi tasimaz.

## Sinirlar

Disposable MinIO kabul sonucu tek başına production `pass` değildir. Faz 6C-2B-2B ile Cloudflare R2 EU staging private bucket kabulü ayrıca tamamlandı. Provider-specific anonymous `400 InvalidArgument`, non-2xx/no-data/redirectsiz güvenli ret olarak kabul edildi. Production bucket, versioning/lifecycle, backup/export ve KVKK alt işleyen kararları ayrıca onaylanmalıdır.
