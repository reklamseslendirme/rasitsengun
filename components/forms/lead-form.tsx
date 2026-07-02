import { createLeadAction } from "@/app/actions/lead-actions";
import { getPublicServiceAreas } from "@/lib/content/public-content";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { ConsentCheckbox } from "@/components/forms/consent-checkbox";
import { Field } from "@/components/forms/field";
import { LegalDisclaimer } from "@/components/legal-disclaimer";

export async function LeadForm({
  defaultCategory,
  sourcePath,
  citySlug,
  serviceSlug,
  calculatorSlug,
  calculationResultId
}: {
  defaultCategory?: string;
  sourcePath?: string;
  citySlug?: string;
  serviceSlug?: string;
  calculatorSlug?: string;
  calculationResultId?: string;
}) {
  const serviceAreas = await getPublicServiceAreas(30);

  return (
    <form action={createLeadAction} className="space-y-5 rounded-lg border bg-white p-4 sm:space-y-6 sm:p-5">
      <input type="hidden" name="sourcePath" value={sourcePath ?? ""} />
      <input type="hidden" name="citySlug" value={citySlug ?? ""} />
      <input type="hidden" name="serviceSlug" value={serviceSlug ?? ""} />
      <input type="hidden" name="calculatorSlug" value={calculatorSlug ?? ""} />
      <input type="hidden" name="calculationResultId" value={calculationResultId ?? ""} />
      <div className="grid gap-4 md:grid-cols-2">
        <Field label="Ad soyad" name="fullName">
          <Input id="fullName" name="fullName" required autoComplete="name" />
        </Field>
        <Field label="Telefon" name="phone">
          <Input id="phone" name="phone" type="tel" required autoComplete="tel" inputMode="tel" />
        </Field>
        <Field label="E-posta" name="email">
          <Input id="email" name="email" type="email" autoComplete="email" />
        </Field>
        <Field label="Şehir" name="city">
          <Input id="city" name="city" required defaultValue="İstanbul" />
        </Field>
        <Field label="İlçe" name="district">
          <Input id="district" name="district" defaultValue="Üsküdar" />
        </Field>
        <Field label="Konu kategorisi" name="category">
          <Select id="category" name="category" required defaultValue={defaultCategory ?? ""}>
            <option value="" disabled>
              Seçiniz
            </option>
            {serviceAreas.slice(0, 30).map((service) => (
              <option key={service.slug} value={service.title}>
                {service.title}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Olay tarihi" name="eventDate">
          <Input id="eventDate" name="eventDate" type="date" />
        </Field>
        <Field label="Aciliyet" name="urgency">
          <Select id="urgency" name="urgency" defaultValue="MEDIUM">
            <option value="LOW">Düşük</option>
            <option value="MEDIUM">Orta</option>
            <option value="HIGH">Yüksek</option>
            <option value="CRITICAL">Kritik süre riski olabilir</option>
          </Select>
        </Field>
      </div>
      <Field label="Olay özeti" name="summary" hint="Kronolojik ve kısa anlatım yeterlidir; gereksiz kişisel veri paylaşmayınız.">
        <Textarea id="summary" name="summary" required />
      </Field>
      <div className="grid gap-3 md:grid-cols-3">
        <ConsentCheckbox name="hasCaseOrEnforcement" required={false}>
          Dava, tebligat veya icra dosyası var.
        </ConsentCheckbox>
        <ConsentCheckbox name="wantsDocumentUpload" required={false}>
          Belge yüklemek istiyorum.
        </ConsentCheckbox>
        <Field label="Karşı taraf türü" name="opposingPartyType">
          <Input id="opposingPartyType" name="opposingPartyType" placeholder="Kişi, şirket, kurum..." />
        </Field>
      </div>
      <LegalDisclaimer />
      <div className="space-y-3">
        <ConsentCheckbox name="kvkkConsent">
          KVKK aydınlatma metnini okudum; kişisel verilerimin ön görüşme talebi için işlenmesini kabul ediyorum.
        </ConsentCheckbox>
        <ConsentCheckbox name="legalDisclaimerConsent">
          Bu formun hukuki tavsiye oluşturmadığını ve avukat incelemesi gerektiğini kabul ediyorum.
        </ConsentCheckbox>
        <ConsentCheckbox name="contactConsent" required={false}>
          Randevu ve bilgilendirme amacıyla benimle iletişime geçilmesine izin veriyorum.
        </ConsentCheckbox>
      </div>
      <Button type="submit" className="w-full sm:w-auto">Ön görüşme talebi gönder</Button>
    </form>
  );
}
