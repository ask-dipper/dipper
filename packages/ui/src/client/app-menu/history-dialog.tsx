// History (concept/edit-lifecycle.md#history-and-restore): every published version of the app,
// newest first, with who published it and when. Restore puts a version into the app's draft, to
// review and publish like any other change. A draft that already has changes is asked about first.
import { Problem } from "../components/problem.tsx";
import type { PublishedVersion } from "@dipper/core/browser";
import { useCallback, useState, type ReactNode } from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "../../vendor/shadcn/dialog.tsx";
import { Loaded } from "../states/loaded.tsx";
import { dayOf } from "../data/when.ts";
import { useClock, type Clock } from "../data/clock.ts";
import { errorMessage, hasCode, useLoad } from "../data/load.ts";
import type { DialogProps } from "./types.ts";

interface VersionsProps {
  readonly clock: Clock | undefined;
  readonly versions: readonly PublishedVersion[];
  readonly busy: boolean;
  readonly onRestore: (commit: string) => void;
}

function Versions({ versions, busy, onRestore, clock }: VersionsProps): ReactNode {
  if (versions.length === 0) {
    return <p className="text-[13px] text-fg-3">This app hasn’t been published yet.</p>;
  }
  return (
    <ol className="flex max-h-[55vh] flex-col divide-y overflow-y-auto">
      {versions.map(({ commit, at, by, message }, index) => (
        <li key={commit} className="flex items-center gap-3 py-2">
          <div className="min-w-0 flex-1">
            <p className="text-[13px] text-foreground">{message}</p>
            <p className="text-[12px] text-fg-3">
              {by} · <time dateTime={at}>{clock && dayOf(at, clock.now, clock.timezone)}</time>
            </p>
          </div>
          {index === 0 ? <span className="text-[12px] text-fg-3">Published now</span> : null}
          {index === 0 ? null : (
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

/** Restoring a version: the restore itself, and the question a draft with changes raises first. */
function useRestore({ app, api, callbacks, notify, onClose }: DialogProps) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  /** The version whose restore would drop the draft's changes, waiting for a yes. */
  const [replacing, setReplacing] = useState<string>();
  const restore = (commit: string, replace: boolean): void => {
    setBusy(true);
    setProblem(undefined);
    api
      .restoreVersion(app.id, commit, replace)
      .then((draft) => {
        callbacks.onDraft?.(draft);
        notify("Restored into the draft. Review and publish it to make it live.");
        onClose();
      })
      .catch((error: unknown) => {
        setBusy(false);
        // What app.restore_version answers when the draft has changes it would drop.
        if (hasCode(error, "conflict") && !replace) {
          setReplacing(commit);
          return;
        }
        setProblem(errorMessage(error));
      });
  };
  return { busy, problem, replacing, setReplacing, restore };
}

interface ReplaceProps {
  readonly busy: boolean;
  readonly onReplace: () => void;
  readonly onKeep: () => void;
}

/** Asks before a restore drops the draft's changes. */
function Replace({ busy, onReplace, onKeep }: ReplaceProps): ReactNode {
  return (
    <div role="alert" className="flex flex-col gap-2 rounded-card bg-warning-bg p-3">
      <p className="text-[13px]">
        The draft already has changes. Restoring this version discards them.
      </p>
      <div className="flex gap-2">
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

export function HistoryDialog(props: DialogProps): ReactNode {
  const { app, api, onClose } = props;
  const clock = useClock(api);
  const load = useLoad(useCallback(async () => api.appHistory(app.id), [api, app.id]));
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
      <DialogContent className="rounded-card shadow-pop sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>History of {app.title}</DialogTitle>
          <DialogDescription>
            Each time the app was published. Restoring a version puts it into the draft, and nothing
            changes for viewers until you publish.
          </DialogDescription>
        </DialogHeader>
        <Loaded load={load}>
          {(versions) => (
            <Versions
              versions={versions}
              clock={clock}
              busy={busy}
              onRestore={(commit) => {
                restore(commit, false);
              }}
            />
          )}
        </Loaded>
        {replacing === undefined ? null : (
          <Replace
            busy={busy}
            onReplace={() => {
              restore(replacing, true);
            }}
            onKeep={() => {
              setReplacing(undefined);
            }}
          />
        )}
        <Problem text={problem} className="text-sm text-destructive" />
      </DialogContent>
    </Dialog>
  );
}
