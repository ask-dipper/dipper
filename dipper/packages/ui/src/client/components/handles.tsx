import type { ReactNode } from "react";
import { HANDLES } from "@dipper/core/browser";
import { Fragment } from "react";

/** Use the same handle boundaries in chat bubbles, Inbox, and the invitation check. */
export function Handles({ text }: { readonly text: string }): ReactNode {
  return text.split(HANDLES).map((part, i) =>
    i % 2 === 0 ? (
      <Fragment key={String(i)}>{part}</Fragment>
    ) : (
      <span
        key={String(i)}
        className="rounded-sm bg-brand-tint px-0.5 font-medium text-brand-strong"
      >
        {part}
      </span>
    ),
  );
}
