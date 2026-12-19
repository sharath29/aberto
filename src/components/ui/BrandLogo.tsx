import { useId } from "react";
import { BRAND_COLORS as C, BRAND_NAME } from "@/lib/brand";

/** The star the wand points to. */
const STAR = "M91 18c1.6 8.6 4.5 11.5 13 13-8.5 1.6-11.4 4.5-13 13-1.6-8.5-4.5-11.4-13-13 8.5-1.5 11.4-4.4 13-13z";

/**
 * The compass mark: a dial in the brand gradient, a wand for the needle, pointing at a star.
 * The gradient runs left to right, close to the 92° of the source, so it reads the same at any size.
 */
export function BrandMark({ className }: { className?: string }) {
  const id = `brand-dial-${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  return (
    <svg viewBox="0 0 120 120" className={className} aria-hidden="true">
      <defs>
        <linearGradient id={id} x1="0" y1="0.48" x2="1" y2="0.52">
          <stop offset="0" stopColor={C.primary} />
          <stop offset="1" stopColor={C.light} />
        </linearGradient>
      </defs>
      <circle cx="60" cy="60" r="50" fill={`url(#${id})`} stroke={C.night} strokeWidth="4" />
      <path d="M34 86L84 36" stroke={C.white} strokeWidth="8" strokeLinecap="round" />
      <circle cx="60" cy="60" r="5" fill={C.night} />
      <path d={STAR} fill={C.night} />
    </svg>
  );
}

/** The logo as it is shown: the mark beside the name, set in Cinzel. */
export function BrandLockup({ size = "md" }: { size?: "md" | "lg" }) {
  return (
    <span role="img" aria-label={BRAND_NAME} className="inline-flex items-center gap-2">
      <BrandMark className={size === "lg" ? "size-9" : "size-7"} />
      <span aria-hidden="true" className={`font-brand font-bold uppercase leading-none tracking-[0.14em] ${size === "lg" ? "text-xl" : "text-base"}`} style={{ color: C.night }}>
        {BRAND_NAME}
      </span>
    </span>
  );
}
