import * as React from "react";
import { cn } from "@/lib/utils";

export function Select({ className, ...props }: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      className={cn("h-11 w-full rounded-md border bg-white px-3 text-base focus-ring md:h-10 md:text-sm", className)}
      {...props}
    />
  );
}
