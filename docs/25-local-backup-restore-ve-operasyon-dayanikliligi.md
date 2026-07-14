# Local Backup, Restore ve Operasyon Dayanıklılığı

## 1. Kapsam

Bu faz yalnız local SQLite ve local `public/uploads` storage için güvenli operasyon altyapısı sağlar. Production PostgreSQL, Supabase, S3/R2 backup veya aktif restore apply içermez.

Backup kapsamı:

- SQLite tarafından üretilen tutarlı snapshot
- Local storage içindeki kullanıcı upload dosyaları
- Backup manifesti
- Git commit ve uygulama sürümü
- Dosya sayısı ve toplam boyutlar
- Database ve storage SHA-256 checksum'ları

## 2. Hariç Tutulanlar

Backup'a alınmaz:

- `.env`, `.env.local` ve diğer secret dosyaları
- API key, SMTP password, session secret ve storage credential
- `.next`, `node_modules`, cache, log ve coverage
- Git metadata
- Docker volume verisi
- Generated Prisma client
- Test temp klasörleri
- Production credential veya remote database içeriği

Backup yalnız açıkça tanımlanan SQLite dosyası ve local upload root'undan oluşturulur; proje kökü genel olarak kopyalanmaz.

## 3. SQLite Snapshot Yöntemi

Aktif local database `prisma/dev.db` dosyası doğrudan kopyalanmaz. Prisma SQLite bağlantısı üzerinden `PRAGMA integrity_check` çalıştırılır ve SQLite'ın `VACUUM INTO` komutuyla yeni bir snapshot üretilir. Bu yöntem transactionally consistent yeni bir SQLite dosyası oluşturur ve WAL/SHM dosyalarını manuel birleştirme ihtiyacını kaldırır.

Local database remote URL ise, ortam production/managed runtime ise veya storage provider LOCAL değilse operasyon fail-closed durur. 3010 portu ya da çalışan server process'i kapatılmaz.

## 4. Backup Yapısı ve Manifest

Backup dizini:

`var/backups/<YYYYMMDDTHHMMSSmmmZ>/`

İçerik:

- `manifest.json`
- `database/app.db`
- `storage/<relative-storage-key>`

Manifest alanları:

- `formatVersion`
- `createdAt`
- `gitCommit`
- `applicationVersion`
- `databaseEngine`
- `databaseFilename`
- `databaseSize` ve `databaseChecksum`
- `databaseJournalMode`
- `requiredTables`
- `storageFileCount` ve `storageTotalBytes`
- Her storage dosyası için relative path, size ve checksum
- `backupMode`
- `status=complete|incomplete`

Manifest mutlak path, belge içeriği veya secret içermez. Backup checksum doğrulaması geçmeden `complete` kabul edilmez.

## 5. Komutlar

```bash
npm run ops:backup:plan
npm run ops:backup:create
npm run ops:restore:verify
npm run ops:restore:rehearse
npm run ops:storage:reconcile
npm run ops:backup:retention:plan
```

`ops:backup:plan` yazma yapmaz. `ops:backup:create` bilinçli ve açık create komutudur. Restore komutları son tamamlanmış backup'ı kullanır; belirli backup için `--backup=<backup-id>` verilebilir.

## 6. Verify

Verify şu kontrolleri yapar:

- Desteklenen manifest formatı ve `complete` durumu
- Beklenen bütün dosyaların varlığı
- Eklenmiş beklenmeyen/secret dosya olmaması
- Relative path containment
- Absolute, traversal, symlink ve junction reddi
- Database ve storage size/checksum eşleşmesi
- SQLite integrity ve beklenen tablolar

Doğrulama başarısızsa restore rehearsal başlamaz.

## 7. Restore Rehearsal

Rehearsal backup'ı OS temp altında `rasit-restore-rehearsal-*` disposable klasöre açar. Kopyalanan backup tekrar doğrulanır, SQLite tabloları açılır ve güvenli kayıt sayıları okunur. Sonuçtan sonra temp klasör silinir.

Aktif database URL, aktif DB dosyası ve aktif upload root değiştirilmez. Son başarılı prova özeti `var/operations/last-restore-rehearsal.json` altında secret ve path içermeden saklanabilir.

## 8. Gerçek Restore Apply Ön Koşulları

Bu fazda apply uygulanmamıştır. Gelecekte zorunlu şartlar:

1. Açık `--apply` ve backup ID
2. Uygulamanın kapalı olduğunun doğrulanması
3. Otomatik pre-restore backup
4. İnsan onayı
5. Aynı disk üzerinde atomik rename/swap
6. Storage için ayrı staging alanı
7. Hata halinde otomatik rollback
8. Restore sonrası integrity, ownership ve route smoke

Bu şartlar olmadan aktif DB veya storage üzerine restore yapılmamalıdır.

## 9. Storage Reconciliation

Reconciliation şu farkları raporlar:

- Metadata var, fiziksel dosya yok
- Fiziksel dosya var, metadata yok
- Size veya MIME/extension uyuşmazlığı
- Güvensiz relative path veya root dışına çıkış
- Zero-byte dosya
- Duplicate storage key
- Aynı fiziksel dosyaya birden fazla metadata
- Inactive/arşivlenmiş belge dosyası

Rapor referansları hash'lenir; belge adı veya hassas kullanıcı içeriği gösterilmez. Araç dosya silmez, taşımaz ve metadata güncellemez.

## 10. Sistem Sağlığı

`/admin/sistem-sagligi` şu kontrolleri izole biçimde gösterir:

- SQLite erişimi ve integrity
- Local storage okunabilirliği
- Son tamamlanmış backup
- Son restore rehearsal
- Storage reconciliation özeti
- Son audit zamanı ve 24 saatlik audit sayısı
- Compensation cleanup failure sayısı
- Mail/storage/AI provider yapılandırma özeti
- Presentation ve retrieval modu
- Sistem zamanı, timezone ve toplu boş disk bilgisi

Bir kontrol hata verirse diğer kontroller çalışmaya devam eder. Ekranda secret, database URL, mutlak path veya belge adı gösterilmez.

## 11. Retention Planı

Varsayılan plan son 7 günlük, son 4 haftalık ve son 6 aylık backup örneklerini koruma kümesine alır. Diğer tamamlanmış backup'lar silme adayı olarak raporlanır. Incomplete ve bozuk backup'lar ayrı listelenir.

Bu fazda retention yalnız plan üretir. Otomatik veya manuel gerçek silme komutu çalıştırılmaz.

## 12. Testler

```bash
npm run test:ops-backup
npm run test:ops-restore
npm run test:storage:reconciliation
npm run test:system-health
```

Testler OS temp altında sentetik SQLite, sentetik storage ve bozuk manifest/checksum fixture'ları kullanır. Gerçek müvekkil DB'sine veya aktif upload klasörüne yazmaz.

## 13. Acil Durum Adımları

1. Yeni yazma işlemlerini durdurun; çalışan process'i körlemesine kapatmayın.
2. `ops:backup:plan` ile local kapsamı kontrol edin.
3. Mevcut backup için `ops:restore:verify` çalıştırın.
4. Verify başarılıysa `ops:restore:rehearse` çalıştırın.
5. Rehearsal başarısızsa aktif DB/storage'ı değiştirmeyin.
6. Aktif restore apply henüz desteklenmediği için doğrulanmış dosyaları manuel olarak ezmeyin.
7. Sorunu, backup ID ve güvenli hata koduyla teknik sorumluya iletin; credential veya belge içeriği paylaşmayın.

## 14. Production Neden Ayrı Fazdır

Production PostgreSQL/Supabase point-in-time recovery, provider snapshot, transaction log, erişim politikası ve farklı restore araçları gerektirir. S3/R2 tarafında versioning, lifecycle, object lock, bölgesel kopya ve bucket policy ayrıca doğrulanmalıdır. Local `VACUUM INTO` ve filesystem kopyası bu ihtiyaçların yerine geçmez.

## 15. Faz 6B-4A Gerçek Local Kabul Sonucu

İlk gerçek backup `20260714T195416456Z`, geçerli `_prisma_migrations` tablosunun identifier doğrulamasında yanlış reddedilmesi nedeniyle `manifest_invalid` ile fail-closed durdu ve `incomplete` kaldı. Bu backup restore kaynağı olarak kabul edilmez; retention planında incomplete olarak ayrı görünür.

Identifier sözleşmesi `^[A-Za-z_][A-Za-z0-9_]*$` sınırına getirildi. Böylece `_prisma_migrations` ve normal Prisma tabloları kabul edilirken boşluk, nokta, quote, backtick, slash, kontrol karakteri ve SQL metacharacter'ları reddedilmeye devam eder. Restore tablo sayımı aynı merkezi doğrulamayı ve çift tırnaklı identifier kullanımını korur.

Yeni `20260714T200327775Z` backup'ı `complete` oldu: SQLite snapshot, 43 tablo, 3 storage dosyası, DB/storage checksum ve manifest containment kontrolleri geçti. Disposable restore 43 tabloyu okuyarak tamamlandı; temp klasörü temizlendi ve aktif DB/storage checksum özetleri değişmedi.

Path-repair rehearsal sonucu 9 toplam, 3 sağlıklı, 6 problemli/missing-file, 3 safe, 6 manual review, 0 unrepairable ve 0 uygulanabilir update oldu. Aktif DB apply çalıştırılmadı.

## 16. Faz 6B-4B Eksik Local Belge Remediation

Eksik fiziksel dosyaya sahip altı metadata kaydı yalnız izinli local upload kökü ve `20260714T200327775Z` backup storage snapshot'ı içinde arandı. Genel kullanıcı klasörü, masaüstü, OneDrive, network drive veya internet araması yapılmadı.

Plan ID `af43b810d7896d983f4a` sonucunda altı kaydın tamamı açık `PRESENTATION_DEMO_2026` işaretli `demo_stale_record` olarak sınıflandırıldı. `recoverable_exact`, `recoverable_candidate`, `business_record_missing_file`, `manual_file_required` ve `unresolved` sayıları `0` kaldı.

Disposable remediation rehearsal aynı backup üzerinden çalıştı; kopya DB'de altı demo metadata kaldırıldı, reconciliation `6 -> 0` oldu, duplicate/root escape oluşmadı ve sağlıklı üç kayıt korundu. Aktif DB/storage checksum'ları değişmedi; aktif apply hâlâ kapalıdır.

## 17. Faz 6B-4C Aktif Local Demo Cleanup Kabulü

Kullanıcı onayıyla yeni pre-apply backup `20260714T213553342Z` oluşturuldu ve `complete` olarak verify edildi. Restore rehearsal 43 tabloyu okuyarak başarıyla tamamlandı.

Aktif cleanup transaction içinde yalnız altı doğrulanmış demo metadata kaydını kaldırdı:

- Belge metadata: `9 -> 3`
- Reconciliation issue: `6 -> 0`
- Sağlıklı path: `3 -> 3`
- Fiziksel storage dosya sayısı: `3 -> 3`
- Duplicate/root escape: `0 / 0`
- Fiziksel dosya silme/taşıma/kopyalama: yapılmadı

Pre-apply DB checksum `6ba79b2cc73d1f828e47ca791be45a0d8e487a953673dc8bf996b63467f8ef8e`, post-apply DB checksum `220e794bac8f742c3ce64beda91e0518d30f55287e3a03bb924bb81b0f371e54` oldu. Storage tree checksum `0e3066e320b578b57aa354d1b8c9ee8f8e181c20bfc87973694cf8788249c543` olarak değişmeden kaldı.
