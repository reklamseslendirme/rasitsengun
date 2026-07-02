import { Badge } from "@/components/ui/badge";

export function StatusBadge({ status }: { status: string }) {
  const normalized = status.toLowerCase();
  const variant = normalized.includes("pending") || normalized.includes("new") ? "secondary" : "outline";

  return <Badge variant={variant}>{status}</Badge>;
}
