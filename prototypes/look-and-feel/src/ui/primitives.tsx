import { cva, type VariantProps } from "class-variance-authority";
import type { ComponentProps, CSSProperties, ReactNode } from "react";
import { cn } from "@/lib/utils";

export const buttonStyles = cva(
  "inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap font-medium transition-colors disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-4",
  {
    variants: {
      variant: {
        /** White with a hairline border: secondary actions, toolbar buttons. */
        outline: "border border-line bg-card text-fg hover:bg-hover",
        /** No chrome until hover: icon buttons, quiet links. */
        ghost: "text-fg-2 hover:bg-hover hover:text-fg",
        /** Dark: the one main action in a dialog. */
        primary: "bg-primary text-primary-foreground hover:opacity-90",
        /** Coral: only the chat send button. */
        brand: "bg-brand text-brand-foreground hover:brightness-95",
        /** Text-only link in a footer row. */
        link: "text-fg-3 hover:text-fg",
      },
      size: {
        sm: "h-8 rounded-control px-3 text-[13px]",
        md: "h-9 rounded-control px-3.5 text-sm",
        icon: "size-9 rounded-control",
        iconSm: "size-8 rounded-control",
        round: "size-10 rounded-full",
        bare: "h-auto p-0 text-[13px]",
      },
    },
    defaultVariants: { variant: "outline", size: "md" },
  },
);

export function Button({
  className,
  variant,
  size,
  ...props
}: ComponentProps<"button"> & VariantProps<typeof buttonStyles>) {
  return <button type="button" className={cn(buttonStyles({ variant, size }), className)} {...props} />;
}

/** The soft card every tile, chart, and panel sits on. */
export function Card({ className, ...props }: ComponentProps<"section">) {
  return <section className={cn("rounded-card bg-card text-card-foreground shadow-card", className)} {...props} />;
}

export function CardTitle({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  return (
    <header className="flex items-center justify-between gap-3">
      <h3 className="text-[15px] font-semibold tracking-tight text-fg">{children}</h3>
      {aside}
    </header>
  );
}

/** Filter and tab pills. `selected` uses the pale blue pill from layout C. */
export function Pill({
  className,
  selected,
  ...props
}: ComponentProps<"button"> & { selected?: boolean }) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      className={cn(
        "inline-flex h-8 items-center gap-1.5 rounded-full px-3.5 text-[13px] font-medium whitespace-nowrap transition-colors [&_svg]:size-3.5",
        selected
          ? "bg-selected font-semibold text-fg"
          : "border border-line bg-card text-fg-2 hover:bg-hover hover:text-fg",
        className,
      )}
      {...props}
    />
  );
}

export function Kbd({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <kbd
      className={cn(
        "inline-flex h-5 min-w-5 items-center justify-center rounded-md border border-line bg-card px-1.5 font-sans text-[11px] font-medium text-fg-3",
        className,
      )}
    >
      {children}
    </kbd>
  );
}

export function Avatar({ initials, size = 36 }: { initials: string; size?: number }) {
  return (
    <span
      className="inline-flex items-center justify-center rounded-full bg-[color-mix(in_srgb,var(--series-4)_22%,var(--card))] font-semibold text-fg"
      style={{ width: size, height: size, fontSize: size * 0.36 }}
    >
      {initials}
    </span>
  );
}

export function Skeleton({ className, style }: { className?: string; style?: CSSProperties }) {
  return <div className={cn("animate-pulse rounded-md bg-hover", className)} style={style} />;
}
