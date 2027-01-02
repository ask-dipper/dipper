// An app's History (concept/edit-lifecycle.md#history-and-restore): its published versions, and
// restoring one into its draft, or for a slide deck, saving it as its newest version.
import { useCallback, type ReactNode } from "react";
import { focusBack } from "../components/action-dialog.tsx";
import { counted } from "../data/format.ts";
import { VersionsDialog } from "../versions/versions-dialog.tsx";
import { savesLive, type DialogProps } from "./types.ts";

export function HistoryDialog({
  app,
  api,
  callbacks,
  notify,
  onClose,
  returnFocusTo,
}: DialogProps): ReactNode {
  const live = savesLive(app);
  return (
    <VersionsDialog
      api={api}
      title={`History of ${app.title}`}
      description={
        live
          ? "Each saved change. Restoring a version saves it again as the newest one, for everyone who can open the deck. You can go back the same way."
          : "Each time the app was published. Restoring a version puts it into the draft, and nothing changes for viewers until you publish."
      }
      none="This app hasn’t been published yet."
      read={useCallback(async () => api.appHistory(app.id), [api, app.id])}
      restore={async (commit, over) => {
        const draft = await api.restoreVersion(app.id, commit, over);
        callbacks.onDraft?.(draft);
        notify(
          "live" in draft
            ? "Restored for everyone who can open the deck."
            : "Restored into the draft. Review and publish it to make it live.",
        );
      }}
      openDraft={async () => {
        const { version, changes } = await api.getDraft(app.id);
        const has = `The draft already has ${counted(changes.length, "change")}.`;
        return { version, says: `${has} Restoring this version discards them.` };
      }}
      onClose={onClose}
      onCloseAutoFocus={focusBack(returnFocusTo)}
    />
  );
}
