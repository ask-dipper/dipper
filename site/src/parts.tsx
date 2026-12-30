// Shared pieces of the askdipper.com page: the one column every section lines up to, the
// scene layout, the buttons, the chat bubble, and the row of things to try.
import { createContext, use, useId, type ReactNode } from "react";
import { cn } from "./cn.ts";

export const GITHUB = "https://github.com/ask-dipper/dipper";

/** The page's one column. Every section lines up to it. */
export const WRAP = "mx-auto w-full max-w-[1120px] px-6 sm:px-10";

/** Space above and below every section, so the rhythm stays the same down the page. */
export const SPACE = "py-16 sm:py-24";

export const CARD = "rounded-card border border-line-faint bg-card shadow-card";

export const H2 =
  "text-[clamp(32px,3.6vw,44px)] leading-[1.06] font-extrabold tracking-[-0.03em] text-balance";

export const LEDE = "text-[18px] leading-[1.6] text-pretty text-fg-2";

const AnchorBase = createContext("page-");

/** Gives the places links jump to their own ids in each copy of the page. */
export function AnchorScope({ children }: { readonly children: ReactNode }): ReactNode {
  const base = useId();
  return <AnchorBase value={base}>{children}</AnchorBase>;
}

/** The id of a named place on the page, such as the section a link jumps to. */
export function useAnchors(): (name: string) => string {
  const base = use(AnchorBase);
  return (name) => `${base}${name}`;
}

export const FOCUS =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

/** The one filled button of a view (DESIGN.md: at most one Ink button per view). */
export const INK = cn(
  "inline-flex h-11 items-center gap-2 rounded-full bg-foreground px-6 text-[14px] font-bold text-background transition-transform duration-150 motion-safe:hover:-translate-y-px motion-safe:active:translate-y-0",
  FOCUS,
);

export function InkLink({
  children,
  href,
}: {
  readonly children: ReactNode;
  readonly href: string;
}): ReactNode {
  return (
    <a href={href} className={INK}>
      {children}
    </a>
  );
}

export function QuietButton({
  children,
  href,
}: {
  readonly children: ReactNode;
  readonly href: string;
}): ReactNode {
  return (
    <a
      href={href}
      className={cn(
        "inline-flex h-11 items-center gap-2 rounded-full px-5 text-[14px] font-semibold text-foreground transition-colors duration-150 hover:bg-hover",
        FOCUS,
      )}
    >
      {children}
    </a>
  );
}

/** One part of the Monday: a section the team's links jump to, laid out by the scene itself. */
export function Scene({
  id,
  titleId,
  children,
}: {
  readonly id: string;
  readonly titleId: string;
  readonly children: ReactNode;
}): ReactNode {
  const anchor = useAnchors();
  return (
    <section id={anchor(id)} aria-labelledby={titleId} className={cn(WRAP, SPACE, "scroll-mt-4")}>
      {children}
    </section>
  );
}

/** A scene's lede, one paragraph per idea. */
export function Ledes({
  text,
  className,
}: {
  readonly text: string | readonly string[];
  readonly className?: string;
}): ReactNode {
  const paragraphs = typeof text === "string" ? [text] : text;
  return (
    <div className={cn("flex max-w-[46ch] flex-col gap-4", className)}>
      {paragraphs.map((each) => (
        <p key={each} className={LEDE}>
          {each}
        </p>
      ))}
    </div>
  );
}

/** Something a person typed into chat. */
export function Asked({
  children,
  who,
}: {
  readonly children: ReactNode;
  readonly who?: string;
}): ReactNode {
  return (
    <div className="flex flex-col items-end gap-1">
      {who === undefined ? null : <span className="text-[12.5px] text-fg-3">{who}</span>}
      <p className="max-w-[34ch] rounded-[18px] rounded-br-[6px] bg-bubble px-4 py-2.5 text-[14px] leading-snug">
        {children}
      </p>
    </div>
  );
}

export function Figure({ children }: { readonly children: ReactNode }): ReactNode {
  return <strong className="font-bold whitespace-nowrap tabular-nums">{children}</strong>;
}

/**
 * The row of things to try at the foot of a demo card, such as questions to ask. The chosen one
 * stays pressed. The visible label names the group.
 */
export function Suggestions<Id extends string>({
  label,
  options,
  chosen,
  onChoose,
  className,
}: {
  readonly label: string;
  readonly options: readonly { readonly id: Id; readonly text: string }[];
  readonly chosen: Id;
  readonly onChoose: (id: Id) => void;
  /** Padding that matches the card above the row. */
  readonly className?: string;
}): ReactNode {
  const labelId = useId();
  return (
    <div
      role="group"
      aria-labelledby={labelId}
      className={cn(
        "flex flex-wrap items-center gap-2 border-t border-line-faint px-6 py-4 sm:px-8",
        className,
      )}
    >
      <span id={labelId} className="mr-2 text-[13px] text-fg-3">
        {label}
      </span>
      {options.map((option) => (
        <button
          key={option.id}
          type="button"
          aria-pressed={option.id === chosen}
          onClick={() => {
            onChoose(option.id);
          }}
          className={cn(
            "rounded-full border px-3.5 py-2 text-[13px] font-medium transition-colors duration-150",
            FOCUS,
            option.id === chosen
              ? "border-line-strong bg-selected text-foreground"
              : "border-line-faint text-fg-2 hover:bg-hover hover:text-foreground",
          )}
        >
          {option.text}
        </button>
      ))}
    </div>
  );
}
