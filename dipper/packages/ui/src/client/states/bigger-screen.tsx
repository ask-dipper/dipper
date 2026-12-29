import { Activity, Monitor, Sparkles } from "lucide-react";
import type { ReactNode } from "react";
import { Pond } from "../brand/pond.tsx";
import { usePageTitle } from "./title.ts";

export interface BiggerScreenProps {
  /** Visible title of the desktop page or app, omitted when restricted or unknown. */
  readonly title?: string | undefined;
  /** Opens phone Chat with this page or app as context. Omitted when chat is unavailable. */
  readonly onAsk?: (() => void) | undefined;
  /** Opens Pulse on the phone companion. */
  readonly onOpenPulse?: (() => void) | undefined;
}

function HandoffActions({ title, onAsk, onOpenPulse }: BiggerScreenProps): ReactNode {
  if (onAsk === undefined && onOpenPulse === undefined) {
    return null;
  }
  return (
    <div className="flex w-full max-w-xs flex-col gap-2">
      {onAsk === undefined || title === undefined ? null : (
        <button
          type="button"
          onClick={onAsk}
          className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-md bg-primary px-4 text-label font-medium text-primary-foreground hover:opacity-90"
        >
          <Sparkles className="size-4" aria-hidden="true" />
          Ask Dipper about {title}
        </button>
      )}
      {onOpenPulse === undefined ? null : (
        <button
          type="button"
          onClick={onOpenPulse}
          className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-md border border-border bg-card px-4 text-label font-medium text-foreground hover:bg-hover"
        >
          <Activity className="size-4 text-fg-2" aria-hidden="true" />
          Open Pulse
        </button>
      )}
    </div>
  );
}

export function BiggerScreen({ title, onAsk, onOpenPulse }: BiggerScreenProps = {}): ReactNode {
  usePageTitle(title ?? "Open on a computer");
  const heading =
    title === undefined
      ? "Dipper works on bigger screens!"
      : `${title} is built for bigger screens`;
  const body =
    onAsk === undefined
      ? "Open this link on a laptop or desktop to continue."
      : "Open this link on a laptop or desktop for the full view, or ask Dipper about it right here.";

  return (
    <main className="safe-top safe-bottom flex min-h-dvh flex-col items-center justify-center gap-5 bg-background p-6 text-center text-balance">
      <Pond />
      <div className="flex max-w-xs flex-col gap-2">
        <h1 className="text-title font-semibold tracking-tight text-foreground">{heading}</h1>
        <p className="text-body text-fg-2">{body}</p>
      </div>
      <HandoffActions title={title} onAsk={onAsk} onOpenPulse={onOpenPulse} />
      {onOpenPulse === undefined ? null : (
        <div className="flex items-center gap-1.5 text-caption text-fg-3">
          <Monitor className="size-3.5" aria-hidden="true" />
          <span>Link kept intact for desktop</span>
        </div>
      )}
    </main>
  );
}
