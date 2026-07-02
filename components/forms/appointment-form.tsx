import { createAppointmentAction } from "@/app/actions/appointment-actions";
import { getPublicServiceAreas } from "@/lib/content/public-content";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { ConsentCheckbox } from "@/components/forms/consent-checkbox";
import { Field } from "@/components/forms/field";
import { LegalDisclaimer } from "@/components/legal-disclaimer";

export async function AppointmentForm({
  sourcePath,
  calculatorSlug,
  calculationResultId
}: {
  sourcePath?: string;
  calculatorSlug?: string;
  calculationResultId?: string;
}) {
  const serviceAreas = await getPublicServiceAreas(30);

  return (
    <form action={createAppointmentAction} className="space-y-5 rounded-lg border bg-white p-4 sm:space-y-6 sm:p-5">
      <input type="hidden" name="sourcePath" value={sourcePath ?? ""} />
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
        <Field label="Randevu türü" name="appointmentType">
          <Select id="appointmentType" name="appointmentType" required defaultValue="PHONE">
            <option value="PHONE">Telefon</option>
            <option value="ONLINE">Online</option>
            <option value="OFFICE">Ofis</option>
          </Select>
        </Field>
        <Field label="Tercih edilen tarih" name="preferredDate">
          <Input id="preferredDate" name="preferredDate" type="date" required />
        </Field>
        <Field label="Tercih edilen saat" name="preferredTime">
          <Input id="preferredTime" name="preferredTime" type="time" required />
        </Field>
        <Field label="Hukuki kategori" name="legalCategory">
          <Select id="legalCategory" name="legalCategory" required defaultValue="">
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
      </div>
      <Field label="Not" name="note">
        <Textarea id="note" name="note" placeholder="Randevu talebinizle ilgili kısa not..." />
      </Field>
      <LegalDisclaimer />
      <ConsentCheckbox name="kvkkConsent">
        KVKK aydınlatma metnini okudum; randevu talebi için verilerimin işlenmesini kabul ediyorum.
      </ConsentCheckbox>
      <ConsentCheckbox name="legalDisclaimerConsent">
        Bu talebin hukuki tavsiye oluşturmadığını ve avukat incelemesi gerektiğini kabul ediyorum.
      </ConsentCheckbox>
      <Button type="submit" className="w-full sm:w-auto">Randevu talebi gönder</Button>
    </form>
  );
}
