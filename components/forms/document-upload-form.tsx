import { uploadDocumentAction } from "@/app/actions/document-actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { ConsentCheckbox } from "@/components/forms/consent-checkbox";
import { Field } from "@/components/forms/field";
import { LegalDisclaimer } from "@/components/legal-disclaimer";

export function DocumentUploadForm() {
  return (
    <form action={uploadDocumentAction} className="space-y-6 rounded-lg border bg-white p-5">
      <LegalDisclaimer>
        Belge yükleme yalnızca ön hazırlık içindir. Gereksiz kişisel veri veya özel nitelikli veri içeren belge paylaşmayınız.
      </LegalDisclaimer>
      <div className="grid gap-4 md:grid-cols-2">
        <Field label="Belge türü" name="documentType">
          <Select id="documentType" name="documentType" required defaultValue="">
            <option value="" disabled>
              Seçiniz
            </option>
            <option value="tebligat">Tebligat</option>
            <option value="dava-evraki">Dava evrakı</option>
            <option value="icra-evraki">İcra evrakı</option>
            <option value="sozlesme">Sözleşme</option>
            <option value="diger">Diğer</option>
          </Select>
        </Field>
        <Field label="Dosya" name="file" hint="PDF, JPG, PNG, DOC veya DOCX. Varsayılan limit .env içinde ayarlanır.">
          <Input id="file" name="file" type="file" required />
        </Field>
      </div>
      <ConsentCheckbox name="kvkkConsent">
        KVKK aydınlatma metnini okudum; belge yükleme için kişisel verilerimin işlenmesini kabul ediyorum.
      </ConsentCheckbox>
      <ConsentCheckbox name="specialCategoryConsent">
        Belgenin özel nitelikli veri içerebileceği konusunda bilgilendirildim ve yalnızca gerekli belgeyi yüklediğimi kabul ediyorum.
      </ConsentCheckbox>
      <Button type="submit">Belgeyi yükle</Button>
    </form>
  );
}
