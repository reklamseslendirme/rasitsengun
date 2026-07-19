# Editorial Security Hardening Migration

## Scope

Faz 7A-1B-3C-2A designs and accepts a PostgreSQL-only additive security hardening migration for the five editorial persistence tables:

- `EditorialItem`
- `EditorialRevision`
- `EditorialApproval`
- `EditorialPublication`
- `EditorialTargetLink`

This phase did not connect to real staging, did not use `.env.staging.local`, did not run a staging migration, did not run backfill writes, and did not touch production, Vercel, R2, Upstash, SMTP, OpenAI, DNS or port `3010`.

## Migration

New PostgreSQL migration:

```text
prisma/postgresql/migrations/20260718010000_harden_editorial_privileges/migration.sql
```

The migration is intentionally scoped:

- Revokes all table privileges on the five editorial tables from `PUBLIC`, `anon` and `authenticated`.
- Enables RLS on the five editorial tables.
- Leaves policy count at `0`, making RLS deny-by-default for non-owner API roles.
- Revokes `CREATE` on schema `public` from `PUBLIC`, `anon` and `authenticated`.
- Revokes future default table, sequence and function grants for `anon` and `authenticated`.
- Revokes future default function `EXECUTE` from `PUBLIC`.

The migration does not use broad `ON ALL TABLES IN SCHEMA public` or `ON ALL SEQUENCES IN SCHEMA public`, does not modify legacy tables, does not modify existing migrations, and does not change either Prisma schema file.

## Disposable Acceptance

Acceptance command:

```bash
npm run test:editorial:security-hardening:postgres
```

The test uses the preserved rollback dump only as a source for a disposable PostgreSQL 17 container. The source dump remains unchanged and gitignored.

Verified results:

| Check | Result |
| --- | --- |
| Source dump baseline | `4` migrations, `0` editorial tables |
| Persistence migration on disposable copy | `5` migrations, `5` editorial tables, `0` editorial rows |
| Risk reproduction before hardening | `anon=35`, `authenticated=35`, RLS `0/5` |
| Hardening migration | `6` migrations, failed `0` |
| Table privileges after hardening | `PUBLIC=0`, `anon=0`, `authenticated=0` |
| Sequence privileges after hardening | `PUBLIC=0`, `anon=0`, `authenticated=0` |
| RLS after hardening | enabled `5/5`, forced `0`, policies `0` |
| Schema privileges | `USAGE=true`, `CREATE=false` |
| Default ACL future risk | `0` for `PUBLIC`, `anon`, `authenticated` |
| Runtime owner smoke | pass |
| Second deploy | no-op |
| Drift | zero |
| Post-hardening dump/restore | pass |
| Real staging connections | `0` |

## Release Gate

This phase proves that the security hardening migration is safe on a disposable PostgreSQL 17 restore copy. It does not apply the migration to real staging.

Real staging privilege remediation remains blocked until a separate explicit approval allows:

- a fresh real staging backup/dump,
- real staging migration deploy,
- second deploy no-op check,
- post-migration privilege analysis,
- full regression acceptance.

Backfill, legacy reapproval and production editorial migration remain blocked.

## Real Staging Rollout Result

Faz 7A-1B-3C-2B kapsaminda bu exact migration gercek `rasit-sengun-staging` PostgreSQL 17 hedefinde uygulanmis ve post-migration kabulden gecmistir.

Guncel kanit: [61 - Gercek Staging Editorial Security Hardening Rollout](./61-gercek-staging-editorial-security-hardening-rollout.md).

Bu sonuc production migration, backfill, legacy reapproval veya daha genis server-only ACL hardening onayi degildir.
