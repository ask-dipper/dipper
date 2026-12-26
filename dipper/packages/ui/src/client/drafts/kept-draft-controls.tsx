// Shared metadata and publish/discard controls for kept drafts across Cubes, Models, Pipes, and
// Metrics (concept/interface.md#drafts-in-the-app). Captures the draft version when a button is
// pressed so background refreshes cannot shift what the open confirmation dialog submits.
import { useState, type ReactNode } from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import { cn } from "../../vendor/shadcn/utils.ts";
import type { Api } from "../api.ts";
import { reportWrote } from "../data/change-signal.ts";
import type { Clock } from "../data/clock.ts";
import { sinceText } from "../data/when.ts";
import type { PublishedDraft, SeenDraft } from "../stack-api.ts";
import { DiscardDraftDialog, PublishDraftDialog } from "./draft-dialogs.tsx";

export type KeptDraftActionsApi = Pick<
  Api,
  "keptDraftSummary" | "publishKeptDraft" | "discardKeptDraft"
>;

interface KeptDraftMetaProps {
  readonly by: string;
  readonly at: string;
  readonly clock: Clock | undefined;
  /** Leading wording before the author's name, such as "Last changed by". */
  readonly lead?: string;
  readonly as?: "p" | "span";
  readonly className?: string;
}

/** Who last changed a kept draft and when, once the client's clock is loaded. */
export function KeptDraftMeta({
  by,
  at,
  clock,
  lead = "Last changed by",
  as = "p",
  className,
}: KeptDraftMetaProps): ReactNode {
  const Tag = as;
  return (
    <Tag className={cn("text-caption text-fg-3", className)}>
      {lead} {by}
      {clock === undefined ? null : (
        <>
          , <time dateTime={at}>{sinceText(at, clock.now, clock.timezone)}</time>
        </>
      )}
    </Tag>
  );
}

/** The action and version/details the person chose before the confirmation opened. */
type Asking =
  | { readonly action: "discard"; readonly version: number }
  | { readonly action: "publish"; readonly snapshot: PublishAction };

interface DiscardAction {
  readonly version: number;
  readonly title: string;
  readonly onDiscarded: () => void;
  readonly variant?: "outline" | "ghost";
}

export interface PublishAction {
  readonly version: number;
  readonly title: string;
  readonly effect?: string;
  readonly pii?: PublishedDraft["pii"];
  readonly onPublished: () => void;
}

interface KeptDraftActionsProps {
  readonly kind: SeenDraft["kind"];
  readonly name: string;
  readonly api: KeptDraftActionsApi;
  readonly notify: (text: string) => void;
  readonly discard: DiscardAction;
  /**
   * Unset until the draft is ready to publish; Publish stays disabled until then. "developer" for
   * someone who can't publish the kind, who reads who does in its place.
   */
  readonly publish: PublishAction | "developer" | undefined;
  readonly size?: "sm" | "default";
  readonly className?: string;
}

const STALE_NOTICE = "The draft changed since you opened it. Here it is as it is now.";

/** Discard and Publish buttons paired with their version-locked confirmation dialogs. */
export function KeptDraftActions(props: KeptDraftActionsProps): ReactNode {
  const { discard, publish, size = "sm", className } = props;
  const [asking, setAsking] = useState<Asking>();
  return (
    <div className={cn("flex items-center gap-2", className)}>
      <Button
        type="button"
        variant={discard.variant ?? "outline"}
        size={size}
        onClick={() => {
          setAsking({ action: "discard", version: discard.version });
        }}
      >
        Discard
      </Button>
      {publish === "developer" ? (
        <p className="text-label text-fg-2">A developer publishes it from this page.</p>
      ) : (
        <Button
          type="button"
          size={size}
          disabled={publish === undefined}
          onClick={() => {
            if (publish !== undefined) {
              setAsking({ action: "publish", snapshot: publish });
            }
          }}
        >
          Publish
        </Button>
      )}
      {asking === undefined ? null : (
        <Asked
          {...props}
          asking={asking}
          onClose={() => {
            setAsking(undefined);
          }}
        />
      )}
    </div>
  );
}

function Asked(
  props: KeptDraftActionsProps & { readonly asking: Asking; readonly onClose: () => void },
): ReactNode {
  const { kind, name, api, notify, discard, asking, onClose } = props;
  const onStale = () => {
    reportWrote();
    notify(STALE_NOTICE);
  };
  if (asking.action === "publish") {
    const { snapshot } = asking;
    return (
      <PublishDraftDialog
        draft={{ kind, name, version: snapshot.version }}
        api={api}
        onClose={onClose}
        onStale={onStale}
        title={snapshot.title}
        {...(snapshot.effect === undefined ? {} : { effect: snapshot.effect })}
        {...(snapshot.pii === undefined ? {} : { pii: snapshot.pii })}
        onPublished={() => {
          reportWrote();
          snapshot.onPublished();
        }}
      />
    );
  }
  return (
    <DiscardDraftDialog
      draft={{ kind, name, version: asking.version }}
      api={api}
      onClose={onClose}
      onStale={onStale}
      title={discard.title}
      onDiscarded={() => {
        reportWrote();
        discard.onDiscarded();
      }}
    />
  );
}
