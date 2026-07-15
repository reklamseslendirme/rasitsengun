# Staging SMTP ve Domain Runbook

Gercek staging SMTP testine gecmeden once acik kullanici onayi ve ayri staging credential gerekir. Production credential veya gercek muvekkil adresi kullanilmaz.

## Gerekli Alanlar

Degerler bu dokumana yazilmaz; yalniz secret manager veya Vercel environment icinde tutulur.

- Provider
- SMTP host
- Port
- TLS/STARTTLS modu
- Username
- Password
- From name
- From address
- Reply-To
- Staging recipient allowlist
- Verified sender/domain
- SPF durumu
- DKIM durumu
- DMARC durumu
- Bounce/delivery gorunurlugu
- Rate limit/quota
- Staging-only credential onayi
- Gercek staging SMTP testi icin acik kullanici onayi

## Zorunlu Politika

- Production'da `MAIL_PROVIDER=MOCK` release gate'ten gecmez.
- Production SMTP icin `SMTP_SECURE=true` veya `SMTP_REQUIRE_TLS=true` gerekir.
- Production SMTP auth credential eksikse release blocked kalir.
- Staging'de allowlist bossa gercek gonderim yapilmaz.
- `*` wildcard staging/production icin kabul edilmez.
- From adresi kullanici formundan gelmez.
- Kullanici e-postasi gerekiyorsa yalniz dogrulanmis Reply-To olarak kullanilabilir.

## Domain Kontrolu

Staging veya production mail acilmadan once:

1. Sender domain dogrulanir.
2. SPF kaydi kontrol edilir.
3. DKIM selector dogrulanir.
4. DMARC politikasi degerlendirilir.
5. Bounce/delivery visibility saglanir.
6. Test yalniz allowlisted sentetik veya acik onayli staging adreslerine yapilir.

## Durdurma Kriterleri

- Gercek recipient riski
- Production credential kullanimi
- TLS kapali gercek SMTP
- Allowlist eksikligi
- Header injection validator basarisizligi
- Secret/log sizintisi
- Bounce gorunurlugu yokken production acma talebi

Bu runbook Supabase, production DB, DNS degisikligi, Vercel deploy, OpenAI, gercek S3/R2 ve `3010` portunu kapsamaz.

