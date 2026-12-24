// Publish and Discard of a draft of the model, each asked first (concept/interface.md#drafts-in-the-app).
// Publish says what it changes in Dipper's own words, from draft.summary, as the chat's question
// does. Both send the version the page showed: a draft that changed since closes the dialog and
// shows again, so nobody publishes what they haven't seen.
import { useCallback, type ReactNode } from "react";
import type { Api } from "../api.ts";
import { hasCode, useLoad } from "../data/load.ts";
import type { PublishedDraft, SeenDraft } from "../stack-api.ts";
import { ActionDialog } from "../components/action-dialog.tsx";

interface DraftDialogProps {
  /** What the draft is called, such as the metric's title. */
  readonly title: string;
  readonly draft: SeenDraft;
  /** The draft changed since the page showed it. */
  readonly onStale: () => void;
  readonly onClose: () => void;
}

/** Runs the write, or tells the page the draft changed since it showed it. */
async function atVersion(write: () => Promise<void>, onStale: () => void): Promise<void> {
  try {
    await write();
  } catch (error) {
    if (!hasCode(error, "conflict")) {
      throw error;
    }
    onStale();
  }
}

/** Says when a published metric's change shows. A kind that takes longer says its own. */
const AT_ONCE = "Takes effect straight away.";

/** What publishing changes, in Dipper's words, or a plain line while they load or when there are none. */
function useSummary(api: Pick<Api, "keptDraftSummary">, draft: SeenDraft, effect: string): string {
  const { kind, name, version } = draft;
  const summary = useLoad(
    useCallback(
      async () => api.keptDraftSummary({ kind, name, version }),
      [api, kind, name, version],
    ),
    { followWrites: false },
  );
  if (summary.state === "loading") {
    return "Reading what it changes…";
  }
  const said = summary.state === "loaded" ? summary.value : null;
  return `${said === null ? "" : `${said} `}${effect}`;
}

export function PublishDraftDialog(
  props: DraftDialogProps & {
    readonly api: Pick<Api, "keptDraftSummary" | "publishKeptDraft">;
    readonly onPublished: () => void;
    /** When the change shows, after what publishing changes. */
    readonly effect?: string;
    /** A pipe's decisions on which columns hold personal data, which its publish needs. */
    readonly pii?: PublishedDraft["pii"];
  },
): ReactNode {
  const { title, draft, api, onStale, onClose, effect = AT_ONCE, pii } = props;
  return (
    <ActionDialog
      title={`Publish ${title}?`}
      description={useSummary(api, draft, effect)}
      submit={{ label: "Publish", busy: "Publishing…" }}
      onSubmit={async () =>
        atVersion(async () => {
          await api.publishKeptDraft(pii === undefined ? draft : { ...draft, pii });
          props.onPublished();
        }, onStale)
      }
      onClose={onClose}
    />
  );
}

export function DiscardDraftDialog(
  props: DraftDialogProps & {
    readonly api: Pick<Api, "discardKeptDraft">;
    readonly onDiscarded: () => void;
  },
): ReactNode {
  const { title, draft, api, onStale, onClose } = props;
  return (
    <ActionDialog
      title={`Discard the draft of ${title}?`}
      description="It’s removed for everyone who shares it. Nothing published changes."
      submit={{ label: "Discard", busy: "Discarding…" }}
      destructive
      onSubmit={async () =>
        atVersion(async () => {
          await api.discardKeptDraft(draft);
          props.onDiscarded();
        }, onStale)
      }
      onClose={onClose}
    />
  );
}
