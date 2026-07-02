import { BadgeCheck, ClipboardList, FileSearch, MessagesSquare } from "lucide-react";

const steps = [
  {
    title: "Ön talep alınır",
    description: "Kategori, olay tarihi, belge ve süre riski bilgileri düzenli şekilde kaydedilir.",
    icon: ClipboardList
  },
  {
    title: "Belgeler incelenir",
    description: "Paylaşılan belgeler yalnızca gerekli kapsamda değerlendirme hazırlığı için kullanılır.",
    icon: FileSearch
  },
  {
    title: "Avukat değerlendirmesi yapılır",
    description: "Somut dosya koşullarına göre hukuki yol haritası avukat tarafından belirlenir.",
    icon: MessagesSquare
  },
  {
    title: "Süreç takip edilir",
    description: "Randevu, belge ve dosya adımları panel üzerinden izlenebilir hale getirilir.",
    icon: BadgeCheck
  }
];

export function ProcessTimeline() {
  return (
    <div className="grid gap-4 md:grid-cols-4">
      {steps.map((step, index) => {
        const Icon = step.icon;
        return (
          <div key={step.title} className="rounded-lg border bg-white p-5">
            <div className="mb-4 flex items-center justify-between">
              <span className="text-sm font-semibold text-bronze-700">0{index + 1}</span>
              <Icon className="h-5 w-5 text-sage-600" aria-hidden />
            </div>
            <h3 className="font-semibold">{step.title}</h3>
            <p className="mt-2 text-sm leading-6 text-muted-foreground">{step.description}</p>
          </div>
        );
      })}
    </div>
  );
}
