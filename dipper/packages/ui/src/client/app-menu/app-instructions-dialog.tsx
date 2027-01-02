// How one app must be changed (concept/apps.md#instructions). A spreadsheet saves them at once, as
// it does its cells. Every other app's change goes into its draft, to be reviewed and published.
import { useCallback, type ReactNode } from "react";
import { ApiError } from "../api.ts";
import { InstructionsDialog, type SavedInstructions } from "../components/instructions-dialog.tsx";
import { reportWrote } from "../data/change-signal.ts";
import { useLoad } from "../data/load.ts";
import type { DialogProps, MenuApi } from "./types.ts";

interface AppInstructions extends SavedInstructions {
  readonly custom: boolean;
  /** The draft's version, or 0 when the app has none. */
  readonly version: number;
}

/** What the draft says, or the published app when it has no draft. */
async function readInstructions(
  api: MenuApi,
  id: string,
  spreadsheet: boolean,
): Promise<AppInstructions> {
  const draft = spreadsheet
    ? undefined
    : await api.getDraft(id).catch((error: unknown) => {
        if (error instanceof ApiError && error.code === "not_found") {
          return undefined;
        }
        throw error;
      });
  if (draft !== undefined) {
    const { app, version } = draft;
    if (app === null) {
      throw new Error("Fix the problems in this app’s draft first. Review lists them.");
    }
    return { text: app.instructions, custom: app.custom !== undefined, version };
  }
  const app = await api.getApp(id);
  if ("archived" in app) {
    throw new Error("This app is archived. Restore it first.");
  }
  return { text: app.instructions, custom: app.custom !== undefined, version: 0 };
}

export function AppInstructionsDialog({
  app,
  api,
  callbacks,
  notify,
  onClose,
  returnFocusTo,
}: DialogProps): ReactNode {
  const spreadsheet = app.workbookRevision !== undefined;
  const load = useLoad(
    useCallback(async () => readInstructions(api, app.id, spreadsheet), [api, app.id, spreadsheet]),
    // Reading again under what was typed would save it over a newer version unseen.
    { followWrites: false },
  );
  return (
    <InstructionsDialog
      title={`Instructions for ${app.title}`}
      description="Dipper reads these before it changes this app. They win over the workspace’s instructions where the two disagree. Everyone who can open the app can read them."
      load={load}
      save={async (text, { custom, version }) => {
        if (spreadsheet) {
          callbacks.onChanged(await api.setSpreadsheetInstructions(app.id, text));
          notify("Saved.");
        } else {
          const saved = await api.draftInstructions(app.id, text, { custom, version });
          callbacks.onDraft?.(saved);
          notify(
            "live" in saved ? "Saved." : "Saved in the draft. Publish it for Dipper to follow it.",
          );
        }
        reportWrote();
      }}
      onClose={onClose}
      returnFocusTo={returnFocusTo}
    />
  );
}
