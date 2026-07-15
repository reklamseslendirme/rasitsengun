# Staging Private Storage Runbook

## Gerçek R2 Staging Kabul Durumu

Cloudflare R2 EU jurisdiction içindeki private staging bucket kabulü tamamlandı. Acceptance runner yalnız `rasit-sengun/staging/acceptance/<run-id>/` prefix'ine yazar, failure dahil cleanup çalıştırır ve kalan object sayısını `0` doğrular. Anonymous GET/LIST için exact `401/403` aranmaz; non-2xx, no-data, redirect yok ve `5xx` değil sözleşmesi uygulanır. R2 `400 InvalidArgument` bu koşullarda güvenli deny kabul edilir.

Bu runbook gercek staging private bucket calismasina baslamadan once gerekli alanlari ve durdurma kriterlerini listeler. Bu belgede gercek credential veya endpoint yazilmaz.

## Gerekli Alanlar

- Provider
- Endpoint
- Region
- Staging bucket adi
- Staging-only access key
- Staging-only secret key
- Path-style gereksinimi
- Private/public policy
- Runtime least-privilege policy
- Versioning durumu
- Lifecycle durumu
- DELETE izni
- CORS gereksinimi
- Backup/export yaklasimi
- Bucket'in silinebilir staging kaynagi oldugu onayi
- Remote staging storage testi icin acik kullanici onayi

## Least-Privilege Beklentisi

Runtime credential mumkunse yalniz gerekli prefix uzerinde `PutObject`, `GetObject`, `HeadObject`, `DeleteObject` ve sinirli `ListBucket` yetkilerine sahip olmalidir. Runtime credential bucket silme, policy degistirme, baska bucket veya baska prefix erisimi icin kullanilamaz.

## Staging Durdurma Kriterleri

- Bucket public list/get/put/delete izni veriyorsa
- Runtime credential bucket yonetim yetkisine sahipse
- Endpoint veya credential loglarda gorunuyorsa
- Upload validation gecersiz signature'i kabul ediyorsa
- App proxy download yerine public object URL uretiliyorsa
- Compensation orphan object birakiyorsa
- Reconciliation salt okunur kalmiyorsa
- Provider outage timeout ile sonlanmiyorsa
- Production/staging DB veya gercek kullanici belgesi etkileniyorsa

## Versioning ve Lifecycle

Versioning yanlis silmede kurtarma icin degerlendirilmeli; lifecycle incomplete multipart cleanup, gecici upload retention, eski version retention ve maliyet etkisini kapsamalidir. Object lock ve immutable retention hukuk operasyonu, KVKK saklama-imha kararlari ve provider maliyetiyle birlikte ayrica degerlendirilmelidir.

## Kabul Komutlari

Gercek staging credential baglanmadan once disposable kabul:

```bash
npm run test:storage:acceptance
npm run test:staging:storage:preflight
npm run test:staging:storage:acceptance
npm run ops:storage:check
```

Gercek staging calismasi ayrica acik onayla, staging-only credential ile ve production kaynaklarina dokunmadan yapilmalidir.
