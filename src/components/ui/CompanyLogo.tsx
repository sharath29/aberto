"use client";

import { useState } from "react";
import { cn } from "@/lib/cn";

/** A company's logo, in a rounded tile. Until it loads, and if it never does or there is none, the company's first letter stands in on a brand-coloured tile. */
export function CompanyLogo({ company, src, className }: { company: string; src?: string | null; className?: string }) {
  const [failed, setFailed] = useState<string | null>(null);
  const show = !!src && failed !== src;
  return (
    <span aria-hidden="true" className={cn("relative grid shrink-0 place-items-center overflow-hidden rounded-xl font-serif", show ? "bg-surface text-fg ring-1 ring-fg/10" : "bg-brand text-white", className ?? "size-8 text-base")}>
      {company.trim().charAt(0).toUpperCase()}
      {show ? <img src={src!} alt="" loading="lazy" onError={() => setFailed(src!)} className="absolute inset-0 size-full bg-surface object-contain p-0.5" /> : null}
    </span>
  );
}
