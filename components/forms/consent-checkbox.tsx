import { Label } from "@/components/ui/label";

export function ConsentCheckbox({
  name,
  children,
  required = true
}: {
  name: string;
  children: React.ReactNode;
  required?: boolean;
}) {
  return (
    <Label className="flex min-h-14 cursor-pointer items-start gap-3 rounded-md border bg-white p-4 text-sm leading-6 transition-colors hover:bg-secondary/60">
      <input name={name} required={required} type="checkbox" className="mt-0.5 h-5 w-5 accent-primary" />
      <span>{children}</span>
    </Label>
  );
}
