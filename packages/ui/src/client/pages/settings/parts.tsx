// The pieces every settings page is made of: a heading with one plain line on what the page is
// for, and titled cards of label-and-value rows. Tags for a role or a group are components/tag.tsx.
import type { ReactNode, Ref } from "react";

/** A quiet link or a button that reads as one, inside or beside a sentence. */
export const LINK =
  "rounded-sm text-fg-2 underline decoration-line-strong underline-offset-4 outline-none transition-colors hover:text-foreground hover:decoration-current focus-visible:ring-[3px] focus-visible:ring-ring";

/** A settings page: its heading, one plain line on what it is for, and its cards. */
export function SettingsPanel({
  title,
  intro,
  action,
  children,
}: {
  readonly title: string;
  readonly intro: ReactNode;
  /** What stands on the heading's right. */
  readonly action?: ReactNode;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start justify-between gap-6">
        <div className="flex flex-col gap-1">
          <h2 className="text-[20px] font-bold tracking-tight text-foreground">{title}</h2>
          <p className="max-w-[560px] text-[13.5px] text-fg-2">{intro}</p>
        </div>
        {action}
      </header>
      {children}
    </div>
  );
}

/** A titled card. Rows inside it are split by a line. With a `ref`, it can be given the focus. */
export function Section({
  ref,
  title,
  aside,
  children,
}: {
  readonly ref?: Ref<HTMLElement>;
  readonly title: string;
  readonly aside?: ReactNode;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <section
      ref={ref}
      tabIndex={ref === undefined ? undefined : -1}
      aria-label={title}
      className="flex flex-col rounded-card bg-card shadow-card outline-none"
    >
      <header className="flex min-h-12 items-center justify-between gap-4 border-b px-5 py-3">
        <h3 className="text-[14px] font-semibold text-foreground">{title}</h3>
        {aside}
      </header>
      {children}
    </section>
  );
}

/** The rows of a Section, as a list of terms and their values. */
export function Rows({ children }: { readonly children: ReactNode }): ReactNode {
  return <dl className="divide-y">{children}</dl>;
}

/** A label, with an optional hint under it, and its value. */
export function Row({
  label,
  hint,
  children,
}: {
  readonly label: string;
  readonly hint?: string | undefined;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <div data-row className="flex flex-wrap items-center gap-x-6 gap-y-2 px-5 py-3.5">
      <dt className="flex w-[220px] flex-col gap-0.5">
        <span className="text-[13.5px] font-medium text-foreground">{label}</span>
        {hint === undefined ? null : <span className="text-[12px] text-fg-3">{hint}</span>}
      </dt>
      <dd className="flex min-w-0 grow basis-48 flex-wrap items-center gap-2 text-[13.5px] text-fg-2">
        {children}
      </dd>
    </div>
  );
}
