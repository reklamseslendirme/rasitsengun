# Güvenlik ve KVKK

## 1. Amaç
Platformdaki kimlik, yetki, kişisel veri, belge ve AI veri işleme risklerini tanımlamak.

## 2. Mevcut Durum
Cookie tabanlı JWT session, bcrypt password, RBAC helperları, proxy koruması, AuditLog, ConsentLog, rate limit ve sanitize yardımcıları vardır. KVKK, çerez ve kullanım şartları metinleri placeholderdır. Belge yükleme local storage kullanır ve production'da guard ile kapatılır.

## 3. Hedef Mimari
Her kullanıcı yalnızca rolüne ve ilişki sahibi olduğu kayda erişmelidir. ConsentLog açık rıza izini tutmalı, AuditLog kritik admin aksiyonlarını kaydetmeli, belge ve AI verisi KVKK saklama/imha politikasıyla yönetilmelidir.

## 4. Ana Modüller
- RBAC: SUPER_ADMIN, ADMIN, LAWYER, ASSISTANT, EDITOR, CLIENT.
- Cookie auth: httpOnly, sameSite ve production secure cookie.
- AuditLog: admin aksiyon izi.
- ConsentLog: KVKK, açık rıza, iletişim izni, hukuki disclaimer.
- Upload security: MIME, size limit, production storage guard.
- AI security: hukuki tavsiye vermeme, prompt injection önlemleri.
- Admin password security: default admin yasaklanmalı.

## 5. Veri Akışı
Form gönderimlerinde consent checkboxları doğrulanır ve ConsentLog yazılır. Admin aksiyonları role kontrolünden geçer. Belge upload işleminde dosya provider tarafından saklanır, Document metadata DB'ye yazılır. AI konuşmaları consentAccepted ve mesaj kayıtlarıyla tutulur.

## 6. Riskler
- KVKK metinleri canlıya hazır değildir.
- Belge yükleme özel nitelikli veri içerebilir.
- AI provider üçüncü taraf veri aktarımı doğurabilir.
- Action-level RBAC tam audit edilmelidir.
- Production monitoring yoktur.

## 7. Sonraki Adımlar
KVKK/çerez/kullanım metinleri hukukçu tarafından onaylanmalı, saklama/imha politikası yazılmalı, action permission matrisi çıkarılmalı, production secret ve admin credential standardı uygulanmalıdır.
