import { cn } from "@/lib/cn";

/** Machined-tray surface: a hairline outer shell around an inner core with its own highlight. */
export function Bezel({
  children,
  className,
  innerClassName,
}: {
  children: React.ReactNode;
  className?: string;
  innerClassName?: string;
}) {
  return (
    <div className={cn("rounded-[2rem] bg-fg/[0.03] p-1.5 ring-1 ring-fg/10", className)}>
      <div className={cn("rounded-[calc(2rem-0.375rem)] bg-surface shadow-card", innerClassName)}>{children}</div>
    </div>
  );
}
