# SMTP Mailpit Kabul Provasi

Bu belge Faz 6C-2C-1 kapsaminda gercek SMTP credential veya gercek alici kullanmadan yapilan disposable Mailpit kabulunu tarif eder.

## Topoloji

- Image: `axllent/mailpit:latest`
- Binding: yalniz `127.0.0.1`
- Portlar test sirasinda rastgele secilir; `3010` ve `3011` haric tutulur.
- Container adi `rasit-mailpit-*` formatindadir.
- Kalici volume kullanilmaz ve test sonunda container silinir.

Gercek `.env`, `.env.local` veya staging secret dosyalari degistirilmez. Testler yalniz process environment kullanir.

## SMTP Provider Kabulu

`test:mail:mailpit` mevcut `MailProvider` factory ve `SmtpMailProvider` yolunu kullanir. Plain text ve HTML + text fallback mail gonderimi Mailpit API uzerinden dogrulanir. From config kaynaklidir, kullanici formundan gelmez. Reply-To ayri dogrulanir.

Dogrulananlar:

- SMTP baglantisi kuruluyor.
- Text ve HTML icerik ulasiyor.
- Turkce karakterler korunuyor.
- Reply-To header guvenli sekilde tasiniyor.
- Message-ID uretiliyor ve alici bilgisi tasimiyor.
- Observability eventleri tam recipient, subject veya body yazmiyor.

## Recipient Allowlist

`MAIL_RECIPIENT_ALLOWLIST` staging/test/local SMTP kullanimi icin merkezi korumadir.

Desteklenen girisler:

- Tam adres: `person@example.test`
- Domain: `@example.test` veya `example.test`

Davranis:

- Buyuk/kucuk harf normalize edilir.
- Plus tag domain allowlist icinde kabul edilir.
- TO, CC ve BCC ayni allowlist kontrolunden gecer.
- Staging/test/local SMTP'de bos allowlist fail-closed davranir.
- `*` staging ve production icin reddedilir.
- Allowlist disi recipient icin SMTP cagrisina gidilmez.

## Header Injection

Merkezi validator To, CC/BCC, From name, From address, Reply-To, Subject ve Correlation ID alanlarinda CRLF, null byte, kontrol karakteri ve coklu adres enjeksiyonunu reddeder.

Reddedilen payload loglanmaz; observability yalniz hata kategorisi tasir.

## Icerik Guvenligi

Mevcut template sistemi text fallback uretir ve kullanici girdisini HTML escape eder. Mail govdesine tam hassas mesaj, belge icerigi, secret, internal URL veya database bilgisi eklenmez. Bu faz kapsamli template redesign yapmaz.

## Duplicate ve Retry

Kalici outbox veya distributed idempotency tablosu bu fazda eklenmedi. Mevcut `IntegrationEvent` davranisi korunur:

- `sent` event tekrar islenirse duplicate gonderim baskilanir.
- Hata durumunda retry count metadata olarak guncellenir.
- Kalici ve yaris kosullarina dayanikli retry icin ileride outbox/worker gerekir.

## Outage Sonucu

Yanlis localhost portu ile connection refused/timeout simule edilir. Beklenen davranis:

- Sonsuza kadar beklemez.
- Secret, SMTP host veya recipient eventlerde gorunmez.
- Ana is akisi icin mail failure ayri raporlanir.
- Liveness SMTP'ye bagli degildir.

## Kapsam Disi

- Gercek SMTP provider
- Gercek recipient
- SPF/DKIM/DMARC kaydi
- Bounce/delivery webhook
- Production veya staging DB
- Vercel/DNS/deploy/push

