// Opening an app with its draft (concept/edit-lifecycle.md#app-drafts). app.get says
// whether a published app has one. An app that was never published exists only as its draft,
// which app.get doesn't know and its editors read with app.draft.get.
import type { DraftView, OpenedApp } from "@dipper/core/browser";
import type { Api } from "../api.ts";
import { hasCode, orNone } from "../data/load.ts";

export interface Opened {
  /** The published app, or undefined for one that was never published. */
  readonly app: OpenedApp | undefined;
  readonly draft: DraftView | undefined;
}

/** The draft is undefined where it can't be read: gone since app.get, or locked to the person. */
export async function openWithDraft(
  api: Pick<Api, "getApp" | "getDraft">,
  id: string,
): Promise<Opened> {
  let app: OpenedApp;
  try {
    app = await api.getApp(id);
  } catch (error) {
    if (!hasCode(error, "not_found")) {
      throw error;
    }
    const draft = await orNone(api.getDraft(id));
    if (draft === undefined) {
      throw error;
    }
    return { app: undefined, draft };
  }
  if (!("layout" in app) || app.draft === undefined) {
    return { app, draft: undefined };
  }
  return { app, draft: await orNone(api.getDraft(id)) };
}
