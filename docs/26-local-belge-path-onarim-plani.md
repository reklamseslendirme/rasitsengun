# Local Belge Path Onarım Planı

## 1. Amaç ve Sınır

Bu plan yalnız local SQLite ve `public/uploads` için hazırlanmıştır. Aktif metadata güncellemesi, dosya taşıma/silme, production DB, Supabase veya S3/R2 işlemi içermez.

## 2. Güvenli Normalizasyon Sözleşmesi

- Çıktı POSIX tarzı relative storage key'dir.
- Backslash `/` karakterine çevrilir; tekrar slash ve `.` segmentleri temizlenir.
- Başlangıç slash'ı ve kontrollü `/uploads/` öneki kaldırılabilir.
- `..`, drive path, UNC, URL, null byte, kontrol karakteri ve 500 karakteri aşan değerler reddedilir.
- Fiziksel dosya containment ve regular-file kontrolü geçmeden kayıt `safe` kabul edilmez.
- Plan raporu yalnız hash'lenmiş record ID, kategori ve maskelenmiş segment/uzantı özeti gösterir.

`Document.fileUrl` mevcut uygulama sözleşmesi gereği `/uploads/<relative-key>` biçiminde kalır. Relative key, filesystem ve provider eşleştirmesi için türetilir.

## 3. Tespit Sonucu

| Ölçüm | Sonuç |
| --- | ---: |
| Toplam metadata | 9 |
| Sağlıklı path | 3 |
| Problemli path | 6 |
| Fiziksel dosyası mevcut | 3 |
| Fiziksel dosyası eksik | 6 |
| Safe | 3 |
| Manual review | 6 |
| Unrepairable | 0 |
| Duplicate storage key | 0 |
| Root kaçış riski | 0 |
| Aktif apply'e uygun update | 0 |

Plan ID: `2b358cbfadbc55783a33`.

Üç sağlıklı kayıt mevcut `/uploads/<key>` sözleşmesini kullanır ve fiziksel dosyası checksum kapsamındadır. Altı kayıt leading-slash relative biçimindedir ancak karşılık gelen fiziksel dosya bulunmadığı için `missing_file/manual_review` kalır. Dosya adı veya kullanıcı bilgisi üzerinden tahmin yapılmaz.

## 4. Backup ve Restore Kabulü

İlk backup `20260714T195416456Z`, `_prisma_migrations` tablosunun eski identifier regex'i tarafından reddedilmesi nedeniyle `incomplete` kaldı. Restore seçimi bu kaydı reddeder ve retention planı incomplete olarak sınıflandırır.

Regex ilk karakter için ASCII harf veya `_`, devamı için ASCII harf/rakam/`_` kabul edecek şekilde merkezileştirildi. Yeni `20260714T200327775Z` backup'ı complete oldu; DB checksum, storage checksum, manifest path ve SQLite integrity kontrolleri geçti.

Disposable restore 43 tabloyu açtı, temp alanını temizledi ve aktif DB/storage checksum özetlerini değiştirmedi.

## 5. Disposable Repair Rehearsal

- Önceki problemli kayıt: 6
- Sonraki problemli kayıt: 6
- Disposable DB'de güncellenen: 0
- Manual review: 6
- Missing file: 6
- Duplicate: 0
- Root kaçış riski: 0
- Yeni hata: 0
- Aktif DB apply: yapılmadı

## 6. Eksik Dosya Manuel Prosedürü

1. Kaynak sistem veya güvenilir offline backup belirlenir.
2. Dosya müvekkil adıyla değil, kayıt referansı ve doğrulanabilir kaynak metadata ile eşleştirilir.
3. MIME, boyut ve SHA-256 checksum alınır.
4. Dosya karantina/disposable alanda doğrulanır.
5. Hedef relative storage key çakışma ve containment kontrolünden geçirilir.
6. Yeni backup ve restore rehearsal tamamlanır.
7. Yalnız insan onayı verilen kesin eşleşmeler için yeni repair planı üretilir.

## 7. Gelecekteki Aktif Apply Guard'ları

Aktif apply varsayılan olarak kapalı kalmalıdır. Açılması için açık `--apply`, plan ID, complete backup ID, başarılı restore rehearsal, temiz worktree, local SQLite, ikinci snapshot, transaction, maksimum kayıt limiti, yalnız `safe` kayıtlar, reconciliation ve rollback zorunludur. Uygulanabilir kayıt sayısı `0` ise işlem no-op/reject olmalıdır.

Production storage migration sırasında aynı normalizasyon sözleşmesi kullanılmalı; S3/R2 object existence ve checksum doğrulanmadan eski metadata güncellenmemelidir.

Kullanıcı onayı sonrasında önce yeniden çalıştırılacak komutlar:

```bash
npm run ops:storage:path-repair:plan
npm run ops:storage:path-repair:rehearse
```

Gerçek aktif apply komutu bu fazda mevcut değildir.

## 8. Faz 6B-4B Eksik Dosya Remediation Sonucu

Altı missing-file kaydı için ikinci analiz `ops:storage:missing-documents:plan` ile yapıldı. Arama yalnız mevcut `public/uploads` kökü ve doğrulanmış `20260714T200327775Z` backup storage snapshot'ı ile sınırlandı.

Sonuç:

- `recoverable_exact`: 0
- `recoverable_candidate`: 0
- `demo_stale_record`: 6
- `business_record_missing_file`: 0
- `manual_file_required`: 0
- `unresolved`: 0

Disposable prova, yalnız demo olduğu yüksek güvenle doğrulanan metadata kayıtlarını kopya DB'de kaldırdı. Problem sayısı `6 -> 0` oldu; aktif DB/storage değişmedi. Aktif apply için ayrı kullanıcı onayı ve yeni guarded faz gerekir.

## 9. Faz 6B-4C Sonrası Path Durumu

Kullanıcı onayı sonrası aktif local SQLite DB'den yalnız altı demo metadata kaydı kaldırıldı. Son path planı:

- Toplam metadata: 3
- Sağlıklı path: 3
- Problemli path: 0
- Fiziksel dosyası mevcut: 3
- Fiziksel dosyası eksik: 0
- Manual review: 0
- Duplicate/root escape: 0

Kalan üç kayıt `/uploads/<relative-key>` sözleşmesiyle fiziksel local storage dosyalarına bağlıdır. Fiziksel dosya operasyonu yapılmamıştır.
