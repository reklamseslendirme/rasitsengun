# Observability Event Sozlesmesi

## Ortak Alanlar

Eventler su guvenli alanlari tasiyabilir: `eventId`, `eventType`, `category`, `severity`, `timestamp`, `environment`, `release`, `requestId`, `route`, `method`, `statusCode`, `durationMs`, `actorRole`, `entityType`, `operation`, `outcome`, `errorCode`, `provider`, `deduplicationKey`, `metadata`.

## Kategoriler

`application`, `security`, `authentication`, `authorization`, `database`, `storage`, `mail`, `ai`, `backup`, `restore`, `audit`, `workflow`, `health`, `release`.

## Severity

`debug`, `info`, `warning`, `error`, `critical`. Production'da debug eventler varsayilan olarak disarida tutulmalidir.

## Yazilmamasi Gerekenler

Password, JWT, cookie, authorization header, DB URL, SMTP password, S3/R2 secret, OpenAI key, TC kimlik, tam telefon, tam e-posta, adres, belge icerigi, binary veri, tam belge adi, absolute path, Prisma query parametreleri, raw form body, AI mesajinin tam metni ve hukuki belge metni eventlere yazilmaz.

## Redaction Pipeline

Recursive redaction object, array, error, URL, header map ve nested metadata uzerinde calisir. Secret alanlari `[REDACTED]`, e-posta `[masked-email]`, telefon `[masked-phone]`, identity `[masked-identity]`, absolute path `[redacted-path]` olur. Circular object `[Circular]` olarak isaretlenir. Uzun text truncate edilir.

## Provider Sozlesmesi

Provider interface: `captureEvent`, `captureException`, `captureMetric`, `flush`. Provider hatasi ana is akisini bozamaz. Bu fazda aktif adapterlar: `noop`, development icin `console`, test icin `memory`.

## Noise Control

Basarili health requestleri event uretmez. Critical/error eventler sampling ile kaybolmaz. Tekrarlayan info/warning eventler deduplication key ile sinirlanabilir. In-memory deduplication serverless ortamda kalici garanti degildir.

## Alert Rules

Alarm kurallari threshold, zaman penceresi, severity, event type, aksiyon ve runbook referansi tasir. Dry-run evaluator gercek bildirim gondermez.

## Rate Limit Event Metadata

Rate-limit eventleri `policyId`, route pattern, environment, provider, actor role, retry-after ve outcome taşıyabilir. Ham IP, e-posta, telefon, belge ID'si, session token, rate-limit key veya form içeriği metadata'ya yazılmaz.

## Storage Event Metadata

Storage eventleri provider türü, operation, outcome, request ID, safe object category, size bucket, error category ve environment taşıyabilir. Ham object key, endpoint, bucket URL, access key, secret, orijinal dosya adı veya belge içeriği metadata'ya yazılmaz.
## Mail Event Metadata

Mail eventleri provider turu, operasyon kategorisi, outcome, retry count ve error category gibi guvenli metadata tasiyabilir. Tam recipient, sender, subject, body, SMTP host, username, password veya message content event metadata icinde bulunmaz.

Kullanilan eventler: `mail.send_succeeded`, `mail.send_failed`, `mail.recipient_blocked`, `mail.provider_unavailable`, `mail.timeout`, `mail.rejected`, `mail.retry_scheduled`, `mail.retry_exhausted`, `mail.invalid_header`, `mail.duplicate_suppressed`.
