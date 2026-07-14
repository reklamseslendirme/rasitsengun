# Eksik Local Belgeler Remediation Plani

## 1. Kapsam

Bu belge Faz 6B-4B kapsaminda yalniz local SQLite ve local `public/uploads` storage icin hazirlanmistir. Aktif local DB, aktif storage, production DB, Supabase, S3/R2, OpenAI, SMTP, deploy, push veya 3010 portu uzerinde islem yapilmaz.

Analiz yalniz su guvenli kokleri kullanir:

- Mevcut local upload kokleri
- Dogrulanmis backup `20260714T200327775Z` icindeki storage snapshot'i

Genel `C:\Users`, masaustu, belgeler, OneDrive, network drive veya baska proje taramasi yapilmaz.

## 2. Plan Sonucu

Plan ID: `af43b810d7896d983f4a`

| Olcum | Sonuc |
| --- | ---: |
| Toplam belge metadata | 9 |
| Eksik fiziksel dosya kaydi | 6 |
| recoverable_exact | 0 |
| recoverable_candidate | 0 |
| demo_stale_record | 6 |
| business_record_missing_file | 0 |
| orphan_metadata | 0 |
| manual_file_required | 0 |
| unresolved | 0 |
| Kullanici onayiyla uygulanabilir demo cleanup | 6 |
| Otomatik uygulanabilir dosya kurtarma | 0 |
| Aktif apply | Yapilmadi |

Alti eksik kaydin tamami acik `PRESENTATION_DEMO_2026` isaretleri ve demo iliskileriyle presentation/demo metadata olarak siniflandirildi. Guvenli arama koklerinde eslesen fiziksel dosya adayi bulunmadi. Bu nedenle yapay PDF uretilmez, baska dosya baglanmaz ve production kaydi gibi ele alinmaz.

## 3. Kayit Bazli Guvenli Siniflandirma

| Guvenli kayit ID | Sinif | Aksiyon | Guven | Fiziksel dosya gerekir mi? | Metadata degisikligi gerekir mi? | Aktif apply uygun mu? |
| --- | --- | --- | --- | --- | --- | --- |
| `303d2d63b209` | demo_stale_record | remove_demo_metadata | high | Hayir | Evet | Hayir |
| `70e997700cdf` | demo_stale_record | remove_demo_metadata | high | Hayir | Evet | Hayir |
| `82be9f309dfa` | demo_stale_record | remove_demo_metadata | high | Hayir | Evet | Hayir |
| `98fcca9a7cbb` | demo_stale_record | remove_demo_metadata | high | Hayir | Evet | Hayir |
| `efe5d78008dc` | demo_stale_record | remove_demo_metadata | high | Hayir | Evet | Hayir |
| `f66b9465e55c` | demo_stale_record | remove_demo_metadata | high | Hayir | Evet | Hayir |

Bu tablo belge adi, mutlak path, muvekkil adi, belge icerigi, kimlik veya iletisim bilgisi icermez.

## 4. Disposable Rehearsal Sonucu

Backup: `20260714T200327775Z`

| Olcum | Once | Sonra |
| --- | ---: | ---: |
| Eksik belge problemi | 6 | 0 |
| Reconciliation issue | 6 | 0 |
| Demo metadata cleanup | 0 | 6 |
| Dosya restore | 0 | 0 |
| Metadata path update | 0 | 0 |
| Duplicate storage key | 0 | 0 |
| Unsafe/root escape | 0 | 0 |

Prova yalniz disposable restore kopyasinda calisti. Temp alan temizlendi, saglikli uc kayit korundu, aktif DB checksum ve aktif storage checksum degismedi. Aktif apply calistirilmadi.

## 5. Gelecekteki Apply Sozlesmesi

Bu fazda aktif apply komutu yoktur. Gelecekte uygulanacaksa yeni ve acik kullanici onayi gerekir.

Otomatik apply uygun kayit sayisi: `0`

Kullanici onayiyla uygulanabilecek kategori:

- Yalniz acik demo/presentation metadata
- Gercek is kaydi olmayan
- Rehearsal basarili olan
- Backup dogrulanmis olan
- Geri alma plani bulunan

Otomatik uygulanamaz kategoriler:

- Gercek is kaydi ihtimali
- Fiziksel dosya bulunamayan business metadata
- Birden fazla aday dosya
- Dusuk/orta guven
- Geri alma yolu belirsiz kayitlar

## 6. Geri Alma Plani

Aktif apply gelecekte acilirsa on kosullar:

1. Yeni complete backup olusturulur.
2. Backup verify ve restore rehearsal gecer.
3. Ayni remediation plan ID'si yeniden uretilir.
4. Yalniz onayli demo kayitlari transaction icinde islenir.
5. Reconciliation tekrar calisir.
6. Sorun olursa dogrulanmis backup uzerinden geri donus runbook'u kullanilir.

## 7. Kullanici Dosya Temini Gerektiren Durum

Bu fazdaki alti kayit icin kullanicidan fiziksel dosya istenmez; kayitlar demo metadata olarak siniflandirilmistir.

Gelecekte business_record_missing_file veya manual_file_required cikarsa kullanicidan dosya istenirken dosya adi tahmini yapilmaz. Dosya kaynagi, boyut, MIME, checksum ve iliski sinyalleri disposable alanda dogrulanmadan metadata baglanmaz.

## 8. Komutlar

```bash
npm run ops:storage:missing-documents:plan
npm run ops:storage:missing-documents:rehearse
npm run test:storage:missing-documents
```

Komutlar active DB/storage uzerinde silme, tasima, kopyalama veya metadata guncelleme yapmaz. Terminal ciktilari yalniz hash'li kayit referansi ve toplu metrikler icerir.

## 9. Faz 6B-4C Apply Sonucu

Kullanici acik onayi sonrasi guarded apply yolu calistirildi:

```bash
npx tsx scripts/local-missing-documents-remediation.ts apply --backup=20260714T213553342Z --apply --i-approve-demo-cleanup
```

Sonuc:

- Pre-apply backup ID: `20260714T213553342Z`
- Apply plan ID: `af43b810d7896d983f4a`
- Aktif DB'den kaldirilan demo metadata: 6
- Belge metadata toplam: `9 -> 3`
- Eksik belge problemi: `6 -> 0`
- Reconciliation issue: `6 -> 0`
- Fiziksel dosya silme/tasima/kopyalama: yapilmadi
- Storage checksum: degismedi
- Audit: guvenli toplu cleanup kaydi olustu

Bu apply yalniz onayli demo metadata kayitlari icindir. Gercek is kaydi olabilecek metadata icin genel silme kurali degildir.
