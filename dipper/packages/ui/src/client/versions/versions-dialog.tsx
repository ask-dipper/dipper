// History (concept/edit-lifecycle.md#history-and-restore): every published version of an app or a
// metric, newest first, with who published it and when. Restore puts a version into the draft, to
// review and publish like any other change. A draft it would drop is asked about first.
import type { PublishedVersion } from "@dipper/core/browser";
import { useState, type ReactNode } from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "../../vendor/shadcn/dialog.tsx";
import { ApiError, type Api } from "../api.ts";
import { useAction } from "../data/action.ts";
import { useClock, type Clock } from "../data/clock.ts";
import { hasCode, useLoad } from "../data/load.ts";
import { dayOf } from "../data/when.ts";
import { Loaded } from "../states/loaded.tsx";
import { Problem } from "../states/problem.tsx";

/** The draft a restore would drop, as the person is asked about it. */
interface OpenDraft {
  readonly version: number;
  /** What it holds, as a sentence before the one that says restoring discards it. */
  readonly says: string;
}

interface VersionsDialogProps {
  readonly api: Pick<Api, "calendar">;
  readonly title: string;
  /** What a version is, and what restoring one does. */
  readonly description: string;
  /** Said in place of the list when there are no versions. */
  readonly none: string;
  /** Reads the versions, newest first. The same function until what it reads changes. */
  readonly read: () => Promise<readonly PublishedVersion[]>;
  /** Restores the version. `over` is the version of the draft the person agreed to drop. */
  readonly restore: (commit: string, over?: number) => Promise<void>;
  /** The draft that made a restore a conflict, or undefined when there is none to drop. */
  readonly openDraft: () => Promise<OpenDraft | undefined>;
  readonly onClose: () => void;
  readonly onCloseAutoFocus?: ((event: Event) => void) | undefined;
}

interface VersionsProps extends Pick<VersionsDialogProps, "none"> {
  readonly clock: Clock | undefined;
  readonly versions: readonly PublishedVersion[];
  readonly busy: boolean;
  readonly onRestore: (commit: string) => void;
}

function Versions({ versions, none, busy, onRestore, clock }: VersionsProps): ReactNode {
  if (versions.length === 0) {
    return <p className="text-label text-fg-3">{none}</p>;
  }
  return (
    <ol className="flex max-h-[55vh] flex-col divide-y overflow-y-auto pr-1">
      {versions.map(({ commit, at, by, message }, index) => (
        <li key={commit} className="flex items-center gap-3 py-2">
          <div className="min-w-0 flex-1">
            <p className="text-label text-foreground">{message}</p>
            <p className="text-caption text-fg-3">
              {by} · <time dateTime={at}>{clock && dayOf(at, clock.now, clock.timezone)}</time>
            </p>
          </div>
          {index === 0 ? (
            <span className="text-caption text-fg-3">Published now</span>
          ) : (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy}
              aria-label={`Restore: ${message}`}
              onClick={() => {
                onRestore(commit);
              }}
            >
              Restore
            </Button>
          )}
        </li>
      ))}
    </ol>
  );
}

/** A version to restore, and the draft the person is asked about dropping for it. */
interface Replacing extends OpenDraft {
  readonly commit: string;
}

/** Restoring a version: the restore itself, and the question a draft it would drop raises first. */
function useRestore({
  restore: send,
  openDraft,
  onClose,
}: Pick<VersionsDialogProps, "restore" | "openDraft" | "onClose">) {
  const { busy, problem, run } = useAction({ again: true });
  /** The restore that would drop the draft, waiting for a yes. */
  const [replacing, setReplacing] = useState<Replacing>();
  const restore = (commit: string, over?: Replacing): void => {
    run(async () => {
      try {
        await send(commit, over?.version);
        onClose();
      } catch (error) {
        // What a restore answers when it would drop a draft, or the draft changed since the person
        // was asked. Either way they are asked about the draft as it is now.
        const draft = hasCode(error, "conflict") ? await openDraft() : undefined;
        if (draft === undefined) {
          throw error;
        }
        setReplacing({ commit, ...draft });
        if (over !== undefined) {
          throw new ApiError("The draft changed since you looked.");
        }
      }
    });
  };
  return { busy, problem, replacing, setReplacing, restore };
}

interface ReplaceProps {
  readonly busy: boolean;
  readonly says: string;
  readonly onReplace: () => void;
  readonly onKeep: () => void;
}

/** Asks before a restore drops the draft. */
function Replace({ busy, says, onReplace, onKeep }: ReplaceProps): ReactNode {
  return (
    <div role="alert" className="flex flex-col gap-2 rounded-card bg-warning-bg p-3">
      <p className="text-label">{says}</p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" variant="destructive" disabled={busy} onClick={onReplace}>
          Discard them and restore
        </Button>
        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={onKeep}>
          Keep the draft
        </Button>
      </div>
    </div>
  );
}

export function VersionsDialog(props: VersionsDialogProps): ReactNode {
  const { api, title, description, none, read, onClose, onCloseAutoFocus } = props;
  const clock = useClock(api);
  const load = useLoad(read);
  const { busy, problem, replacing, setReplacing, restore } = useRestore(props);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) {
          onClose();
        }
      }}
    >
      <DialogContent
        className="rounded-card shadow-pop sm:max-w-lg"
        onCloseAutoFocus={onCloseAutoFocus}
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <Loaded load={load}>
          {(versions) => (
            <Versions
              versions={versions}
              none={none}
              clock={clock}
              busy={busy}
              onRestore={(commit) => {
                restore(commit);
              }}
            />
          )}
        </Loaded>
        {replacing === undefined ? null : (
          <Replace
            busy={busy}
            says={replacing.says}
            onReplace={() => {
              restore(replacing.commit, replacing);
            }}
            onKeep={() => {
              setReplacing(undefined);
            }}
          />
        )}
        <Problem text={problem} className="text-body text-destructive" />
      </DialogContent>
    </Dialog>
  );
}
