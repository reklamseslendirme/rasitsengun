# PostgreSQL Migration Kabul Provasi

## Kapsam

Bu belge Faz 6C-2A-1A kapsaminda gercek staging veya production credential kullanmadan yapilan disposable PostgreSQL kabul provasini kaydeder. Production DB, staging DB, Supabase, S3/R2, SMTP, OpenAI, Vercel, DNS, deploy, push veya 3010 portu kullanilmadi.

## Ilk Durdurma Nedeni

Ilk `npm run test:postgres:migrations` calismasi schema drift nedeniyle fail-closed durdu:

```text
KnowledgeChunkEmbedding.updatedAt default changed from Some(Now) to None
```

Kok neden: `20260714010000_pgvector_semantic_shadow_storage` migration SQL'i `updatedAt TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP` olusturuyordu, ancak `prisma/postgresql/schema.prisma` bu DB default'unu temsil etmiyordu.

## Minimal Hizalama

Yalniz PostgreSQL Prisma schema temsili hizalandi:

```prisma
updatedAt DateTime @default(now()) @updatedAt
```

Local SQLite schema degistirilmedi. Migration SQL dosyalari degistirilmedi. Yeni migration olusturulmadi.

## Migration Butunlugu

Acceptance runner mevcut 4 migration SQL dosyasinin SHA-256 hash'ini kontrol eder. Beklenen migration seti:

| Migration | Amac |
| --- | --- |
| `20260621100000_init` | Temel enum, tablo, index ve foreign key kurulumu |
| `20260713010000_legal_knowledge_center` | Hukuk Bilgi Merkezi modelleri |
| `20260713020000_knowledge_document_chunking` | Knowledge chunking alanlari ve backfill |
| `20260714010000_pgvector_semantic_shadow_storage` | pgvector extension ve `KnowledgeChunkEmbedding` |

## Disposable Sonuc

Son tam acceptance sonucu:

| Kontrol | Sonuc |
| --- | --- |
| Docker image | `pgvector/pgvector:pg16` |
| Host | `127.0.0.1` |
| Port | `55500` |
| Uygulanan migration | `4 / 4` |
| Tablo sayisi | `44` |
| Enum sayisi | `14` |
| Foreign key sayisi | `55` |
| pgvector extension | Basarili |
| Vector kolon | Basarili |
| Mock vector insert/read | Basarili |
| `createdAt` DB default | Basarili |
| `updatedAt` DB default | Basarili |
| Ikinci deploy | No-op |
| Drift | Yok |
| Failure proof | Fail-closed |
| Container/volume cleanup | Basarili |
| SQLite client restore | Basarili |

## Seed Sonucu

`SEED_PROFILE=staging` profili disposable PostgreSQL uzerinde iki kez calistirildi.

| Kontrol | Sonuc |
| --- | --- |
| User sayisi | `2` |
| Hizmet alani | `52` |
| Sehir | `81` |
| Site ayari | `10` |
| Demo marker | `0` |
| Presentation client | Yok |
| `client@example.com` local demo client | Yok |
| Kullanici e-posta domainleri | `.test` |
| Ikinci seed | Idempotent |

## Workflow Smoke

PostgreSQL uzerinde su smoke kontrolleri gecti:

- Kullanici/rol okuma.
- Lead olusturma.
- Lead -> client conversion.
- Lead -> case conversion.
- Appointment conversion.
- Task, hearing, notification ve document metadata olusturma.
- Transaction rollback.
- Ownership sorgusu.
- Audit kaydi.
- Duplicate conversion korumasi.
- Eszamanli conversion ikinci client olusturmuyor.
- Foreign key failure beklenen sekilde hata veriyor.
- Unique constraint failure yakalaniyor.

Schema gerektiren kalici distributed lock veya idempotency tablosu eklenmedi.

## Backup ve Restore

Disposable PostgreSQL icin `pg_dump` alindi, SHA-256 checksum uretildi, ayri disposable DB'ye restore edildi ve Prisma read smoke calisti.

Son acceptance dump checksum:

```text
eff6f89247aa5c46a955bc69ca42b5baa0dbca07496e641763e51f80e1bc32fc
```

Dump temp alanda olusturuldu ve test sonunda silindi. Git'e eklenmedi.

## Failure ve Rollback

Sentetik hatali SQL ile migration failure provasi yapildi. Hata basarili gibi raporlanmadi, sonraki adim otomatik devam etmedi ve secret loglanmadi.

Staging icin rollback ilkesi:

1. Migration oncesi backup/PITR noktasi.
2. Migration status kaydi.
3. Migration deploy.
4. Smoke test.
5. Hata varsa uygulama deploy'unu durdur.
6. Forward fix veya snapshot restore karari.
7. Eski uygulama deployment'ina donus.
8. Restore sonrasi tekrar smoke.

## Komutlar

```bash
npm run test:postgres:migrations
npm run test:postgres:seed
npm run test:postgres:workflows
npm run test:postgres:backup-restore
npm run test:postgres:acceptance
```

Bu komutlar remote DB kullanmaz, `.env` dosyasini degistirmez, 3010/3011 portlarina dokunmaz, credential ciktilarini redakte eder ve failure durumunda cleanup dener.
