import { createContactMessageAction } from "@/app/actions/contact-actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { ConsentCheckbox } from "@/components/forms/consent-checkbox";
import { Field } from "@/components/forms/field";

export function ContactForm() {
  return (
    <form action={createContactMessageAction} className="space-y-5 rounded-lg border bg-white p-4 sm:p-5">
      <div className="grid gap-4 md:grid-cols-2">
        <Field label="Ad soyad" name="fullName">
          <Input id="fullName" name="fullName" required />
        </Field>
        <Field label="E-posta" name="email">
          <Input id="email" name="email" type="email" />
        </Field>
        <Field label="Telefon" name="phone">
          <Input id="phone" name="phone" type="tel" inputMode="tel" autoComplete="tel" />
        </Field>
        <Field label="Konu" name="subject">
          <Input id="subject" name="subject" required />
        </Field>
      </div>
      <Field label="Mesaj" name="message">
        <Textarea id="message" name="message" required />
      </Field>
      <ConsentCheckbox name="kvkkConsent">
        KVKK aydınlatma metnini okudum; iletişim talebim için verilerimin işlenmesini kabul ediyorum.
      </ConsentCheckbox>
      <Button type="submit" className="w-full sm:w-auto">Mesaj gönder</Button>
    </form>
  );
}
