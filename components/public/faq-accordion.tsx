import { getPublicFaqs, type PublicFaq } from "@/lib/content/public-content";

export async function FAQAccordion({ limit, items: providedItems }: { limit?: number; items?: PublicFaq[] }) {
  const source = providedItems ?? (await getPublicFaqs());
  const items = limit ? source.slice(0, limit) : source;

  return (
    <div className="divide-y rounded-lg border bg-white">
      {items.map((faq) => (
        <details key={faq.question} className="group p-5">
          <summary className="cursor-pointer list-none font-medium">
            <span>{faq.question}</span>
            <span className="float-right text-bronze-700 group-open:rotate-45">+</span>
          </summary>
          <p className="mt-3 text-sm leading-6 text-muted-foreground">{faq.answer}</p>
        </details>
      ))}
    </div>
  );
}
