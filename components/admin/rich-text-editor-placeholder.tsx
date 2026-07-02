import { Textarea } from "@/components/ui/textarea";

export function RichTextEditorPlaceholder({ name = "content" }: { name?: string }) {
  return (
    <Textarea
      name={name}
      placeholder="Rich text editor adapter alanı. TipTap, Lexical veya başka bir editor burada aynı form sözleşmesiyle bağlanabilir."
    />
  );
}
