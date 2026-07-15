# Staging PostgreSQL Runbook

## Amac

Bu runbook Faz 6C-2A-2 gercek staging PostgreSQL migration smoke baslamadan once gerekli sozlesmeyi tanimlar. Bu belge credential icermez.

## Gerekli Bilgiler

Kullanicidan alinacak alanlar:

- `DATABASE_URL`: runtime pooled PostgreSQL URL.
- `DIRECT_URL`: migration icin direct PostgreSQL URL.
- PostgreSQL provider ve region.
- Host, database adi ve kullanici.
- SSL mode.
- Connection pool limiti.
- Automated backup/PITR durumu.
- Restore yetkisi.
- IP allowlist gerekiyorsa detay.
- Staging verisinin silinebilir/test verisi oldugu onayi.

Kesin kurallar:

- Migration `DIRECT_URL` uzerinden calisir.
- Runtime `DATABASE_URL` uzerinden calisir.
- Staging ve production ayri project/database olmalidir.
- Staging credential production credential olamaz.
- Remote migration icin kullanicidan acik onay alinmadan baglanti denenmez.

## Baslangic Kriterleri

Faz 6C-2A-2 ancak su kosullarla baslar:

- Disposable acceptance tamamen gecti.
- Drift sifir.
- 4 migration temiz DB'ye uygulanabiliyor.
- Ikinci deploy no-op.
- Staging seed idempotent.
- Demo/presentation verisi seed'e girmiyor.
- Workflow smoke gecti.
- Backup/restore gecti.
- Failure senaryosu fail-closed.
- `DIRECT_URL` hazir.
- Backup/PITR karari yazili.
- Remote migration icin acik onay var.

## Uygulama Sirasi

1. Credential'larin staging oldugunu dogrula.
2. `APP_ENV=staging`, `PRESENTATION_MODE=false`, `MAIL_PROVIDER=MOCK` veya test SMTP allowlist, `STORAGE_PROVIDER` staging politikasina uygun ayarla.
3. Production readiness kontrolunu staging sozlesmesiyle calistir.
4. Migration oncesi backup/PITR noktasi al.
5. `prisma migrate status` ile mevcut durum kaydet.
6. `prisma migrate deploy --schema prisma/postgresql/schema.prisma` calistir.
7. Ikinci deploy'u no-op olarak calistir.
8. Drift kontrolu yap.
9. `SEED_PROFILE=staging` ile seed calistir.
10. Seed'i ikinci kez calistir ve idempotency dogrula.
11. Public/admin/client temel smoke testlerini staging URL'de yap.
12. Sonucu audit/runbook notu olarak kaydet.

## Durdurma Kriterleri

- Credential production veya Supabase production projesine ait gorunuyor.
- `DIRECT_URL` yok veya pooler URL oldugu dusunuluyor.
- Backup/PITR yok.
- Migration failure.
- Drift cikiyor.
- Seed demo/presentation veri uretiyor.
- Private bucket veya mail allowlist hazir degilken ilgili provider aciliyor.
- Secret log veya client bundle'a siziyor.

## Rollback

Prisma otomatik down migration saglamaz. Rollback stratejisi:

- Uygulama deploy'u migration smoke gecmeden yapilmaz.
- Destructive olmayan hata icin forward fix degerlendirilir.
- Veri/schema tutarsizligi varsa backup/PITR restore edilir.
- Eski uygulama deployment'ina donulur.
- Restore sonrasi migration tablosu, seed kayitlari ve kritik workflow tekrar test edilir.

## Staging Seed Profili

`SEED_PROFILE=staging`:

- Reserved `.test` e-posta domaini kullanir.
- Staging admin icin guvenli sentetik credential ister veya varsayilan `.test` degeri kullanir.
- Local demo client, presentation user, demo belge metadata ve `PRESENTATION_DEMO_2026` marker olusturmaz.
- Gercek mail gondermez.
- Provider secret uretmez.
- Ikinci calismada duplicate uretmez.

## Kapsam Disi

Bu runbook production rollout, production migration, Supabase production, gercek mail gonderimi, gercek S3/R2 bucket islemi, OpenAI/embedding provider write, DNS, deploy, push, SaaS ve 3010 portunu kapsamaz.
# Faz 6C-2A-2B Kabul Notu

Gercek Supabase staging PostgreSQL 17 kabulu tamamlandi. Kimlik project ref/database sozlesmesiyle kilitlendi; `vector 0.8.2` `extensions` schema'sinda cozuldu. Dort migration, ikinci no-op, sifir drift, idempotent staging seed, workflow/concurrency/pgvector smoke, pre/post dump ve PG17 disposable restore gecti.

Tekrar kabul komutu `npm run test:staging:postgres:acceptance` yalniz `.env.staging.local` icindeki staging onaylariyla calisir. Production URL, production sinyali, eksik migration, non-test kullanici veya dolu is tablosu gorurse fail-closed durur. Ayrintili kanit `docs/47-gercek-staging-postgresql-kabulu.md` belgesindedir.
