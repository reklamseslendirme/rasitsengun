# Gercek Staging PostgreSQL Kabulu

## Kapsam

Faz 6C-2A-2B, yalniz onayli ve silinebilir `rasit-sengun-staging` Supabase projesinde gerceklestirildi. Production DB, production veri, Vercel, DNS, storage, SMTP, OpenAI, deploy, push ve `3010` portu kapsama alinmadi.

## Kimlik ve Preflight

- Provider: Supabase.
- PostgreSQL major: `17`.
- Redakte project ref fingerprint: `d895b635c25f`.
- `DATABASE_URL` ve `DIRECT_URL` ayni beklenen staging project/database kimligine baglandi.
- Production sinyali bulunmadi.
- Baslangicta public uygulama tablosu, Prisma migration, auth kullanicisi, storage nesnesi veya is verisi yoktu.
- Repository'deki 4 migration SHA-256 hash'i disposable kabul degerleriyle eslesti.
- Migration oncesi custom-format dump, SHA-256 ve `pg_restore --list` kontrolu gecti.

Credential, tam URL, host, kullanici adi veya secret dokumana ve test ciktisina yazilmadi.

## Vector

Supabase panelinde etkinlestirilen `vector 0.8.2`, `extensions` schema'sinda bulundu. `extensions.vector` ve search path uzerinden unqualified `vector` type resolution basarili oldu. Migration icindeki `CREATE EXTENSION IF NOT EXISTS vector` mevcut extension nedeniyle no-op kaldi.

## Migration

| Kontrol | Sonuc |
| --- | --- |
| Repository migration | `4` |
| Baslangic remote migration | `0` |
| Uygulanan migration | `4/4` |
| Failed/rolled back | `0/0` |
| Public tablo | `44` |
| Enum | `14` |
| Foreign key | `55` |
| Index | `99` |
| Ikinci deploy | No-op |
| Prisma schema drift | Yok |
| `KnowledgeChunkEmbedding.embedding` | `vector` |
| `updatedAt` default | `CURRENT_TIMESTAMP` |

Schema, migration SQL veya Prisma schema degistirilmedi. `prisma db push` kullanilmadi.

## Seed ve Workflow

`SEED_PROFILE=staging` idempotent calisti:

- Hizmet alani: `52`.
- Sehir: `81`.
- Site ayari: `10`.
- Kullanici: yalniz reserved `.test` staging admin.
- Lead, case, document, appointment ve presentation/demo marker: `0`.
- Provider secret: `0`.

Sentetik `.test` workflow kabulunde lead -> client/case/appointment, duplicate conversion, task transition, hearing, notification, belge metadata, ownership, audit, transaction rollback, foreign key ve unique davranisi gecti. Ayni lead icin iki concurrent conversion yalniz bir client olusturdu.

## pgvector ve Retrieval

Gercek embedding/OpenAI cagrisi yapilmadi. Sentetik 3 boyutlu mock vector insert/read exact distance `0` verdi; gerekli embedding index'i bulundu. Test kaydi temizlendi. Retrieval modu `lexical`, `hybrid_active` kapali kaldi.

## Dump ve Restore

- Migration sonrasi custom-format dump alindi.
- SHA-256 checksum olusturuldu.
- `pg_restore --list` basarili oldu.
- Pre ve post dump Git-ignore edilen ayri `var/operations` klasorlerinde korundu.
- Post dump'in `public` uygulama semasi disposable PostgreSQL 17 + pgvector hedefe restore edildi.
- Restore hedefinde 4 migration, 52 hizmet alani, 81 sehir, sifir demo/is verisi, vector kolon ve Prisma read dogrulandi.
- Disposable container ve gecici scriptler temizlendi.

Supabase yonetimli sistem semalari plain PostgreSQL container restore kabulunun parcasi degildir; uygulama semasi ve verisi kabul edilmistir.

## Release Gate

Kanita dayali staging durumu:

- Staging PostgreSQL: `pass`.
- Migrations: `pass`.
- Staging backup/restore: `pass`.
- Production database: `blocked`.
- Production backup/PITR: `blocked`.

Kalan blokajlar: gercek staging private bucket, gercek staging SMTP/domain, distributed rate-limit provider, external monitoring delivery, KVKK hukukcu onayi, Vercel staging deployment, DNS ve manuel browser/mobile staging kabuludur.
