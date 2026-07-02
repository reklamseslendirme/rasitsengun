import * as React from "react";
import { cn } from "@/lib/utils";

export function Textarea({ className, ...props }: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <textarea
      className={cn(
        "min-h-36 w-full rounded-md border bg-white px-3 py-3 text-base focus-ring placeholder:text-muted-foreground md:min-h-32 md:py-2 md:text-sm",
        className
      )}
      {...props}
    />
  );
}
