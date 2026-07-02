import * as React from "react";
import { cn } from "@/lib/utils";

export function Input({ className, ...props }: React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      className={cn(
        "h-11 w-full rounded-md border bg-white px-3 text-base focus-ring placeholder:text-muted-foreground md:h-10 md:text-sm",
        className
      )}
      {...props}
    />
  );
}
