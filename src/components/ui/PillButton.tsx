import { cn } from "@/lib/cn";

type Variant = "primary" | "quiet" | "danger";

const VARIANTS: Record<Variant, string> = {
  primary: "bg-brand text-white hover:bg-brand-deep",
  quiet: "bg-surface text-fg ring-1 ring-fg/15 hover:bg-fg/[0.04]",
  danger: "bg-blocker/15 text-blocker ring-1 ring-blocker/30 hover:bg-blocker/25",
};

/** Full pill. A trailing icon sits in its own round well that nudges on hover. */
export function PillButton({
  variant = "primary",
  icon,
  className,
  children,
  ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; icon?: React.ReactNode }) {
  return (
    <button
      {...rest}
      className={cn(
        "group inline-flex items-center gap-3 rounded-full px-5 py-2.5 text-sm font-medium",
        "transition-[transform,background-color,opacity] duration-300 ease-loki active:scale-[0.98]",
        "disabled:cursor-not-allowed disabled:opacity-40 disabled:active:scale-100",
        VARIANTS[variant],
        icon ? "pr-2" : "",
        className,
      )}
    >
      {children}
      {icon ? (
        <span className="grid size-7 place-items-center rounded-full bg-fg/10 transition-transform duration-300 ease-loki group-hover:translate-x-0.5 group-hover:-translate-y-px group-disabled:translate-x-0 group-disabled:translate-y-0">
          {icon}
        </span>
      ) : null}
    </button>
  );
}
