// What the app's "⋯" menu works with: the commands it runs, the facts it needs about an app, and
// what it tells the page after a change.
import {
  folderOf,
  lookOf,
  type App,
  type AppSummary,
  type DraftView,
  type PinnedApp,
  type SavedDeck,
} from "@dipper/core/browser";
import type { RefObject } from "react";
import type { Api } from "../api.ts";
import { errorMessage } from "../data/load.ts";

/** The commands the menu runs. Tests pass their own. */
export type MenuApi = Pick<
  Api,
  | "calendar"
  | "pinApp"
  | "unpinApp"
  | "getAccess"
  | "appHistory"
  | "restoreVersion"
  | "getDraft"
  | "getApp"
  | "draftInstructions"
  | "setSpreadsheetInstructions"
  | "setAppDetails"
  | "setAppFolder"
  | "listApps"
  | "setAppVisibility"
  | "setAppOwner"
  | "lockApp"
  | "unlockApp"
  | "archiveApp"
  | "restoreApp"
  | "discardDraft"
>;

/** What the menu needs to know about an app: a row of app.list has it all. */
export type MenuApp = Pick<
  AppSummary,
  | "id"
  | "title"
  | "description"
  | "icon"
  | "color"
  | "folder"
  | "visibility"
  | "groups"
  | "people"
  | "owner"
  | "locked"
  | "archived"
  | "workbookRevision"
  | "can"
  | "draft"
> & { readonly kind?: AppSummary["kind"] };

/** Whether each change to the app is saved for everyone at once, as a slide deck's is. */
export const savesLive = ({ kind, draft }: MenuApp): boolean =>
  kind === "slides" && draft === undefined;

/**
 * An app as the menu reads it. A row of app.list says who sees it itself. One that app.get
 * returned says so under `access`, and leaves out what its file does.
 */
interface MenuSource extends Pick<
  MenuApp,
  "id" | "title" | "description" | "icon" | "color" | "folder" | "owner" | "can"
> {
  readonly access?: Partial<Pick<MenuApp, "visibility" | "groups" | "people">> | undefined;
  readonly visibility?: MenuApp["visibility"];
  readonly groups?: MenuApp["groups"];
  readonly people?: MenuApp["people"];
  readonly locked?: boolean | undefined;
  readonly archived?: MenuApp["archived"];
  readonly workbookRevision?: MenuApp["workbookRevision"];
  readonly workbook?: App["workbook"];
  readonly kind?: AppSummary["kind"] | undefined;
  readonly slides?: App["slides"];
  readonly draft?: unknown;
}

function spreadsheet(item: MenuSource) {
  const workbookRevision = item.workbook?.revision ?? item.workbookRevision;
  return workbookRevision === undefined ? {} : { workbookRevision };
}

/** A deck with a draft from before decks saved live still goes through that draft. */
function deckKind({ slides, kind, draft }: MenuSource): Pick<MenuApp, "kind"> {
  const deck = slides !== undefined || kind === "slides";
  return deck && draft === undefined ? { kind: "slides" } : {};
}

/** The menu's facts about an app. */
export function menuOf(item: MenuSource): MenuApp {
  const { visibility = "restricted", groups = [], people } = item.access ?? item;
  return {
    id: item.id,
    title: item.title,
    ...(item.description === undefined ? {} : { description: item.description }),
    visibility,
    groups,
    ...(people === undefined ? {} : { people }),
    locked: item.locked ?? false,
    can: item.can,
    ...spreadsheet(item),
    ...deckKind(item),
    ...lookOf(item),
    ...folderOf(item),
    ...(item.owner === undefined ? {} : { owner: item.owner }),
    ...(item.archived === undefined ? {} : { archived: item.archived }),
  };
}

/** A change to an app, whether the page holds the menu's facts about it or its whole row. */
export type MenuPatch = <T extends MenuApp>(app: T) => T;

/** What the page hears back after a change. */
export interface MenuCallbacks {
  /** Shows new details or a folder at once, and saves it. Rejects when the save is refused. */
  readonly onSet: (patch: MenuPatch, save: () => Promise<MenuApp>) => Promise<void>;
  /** A setting changed, or the app was restored: the app as it is now. */
  readonly onChanged: (app: MenuApp) => void;
  readonly onPinned: (pins: PinnedApp[]) => void;
  /** The app was archived. The page can show its archived page. */
  readonly onArchived: (app: MenuApp) => void;
  /** An earlier version was restored into the app's draft. The app's page shows the draft. */
  readonly onDraft?: (draft: DraftView | SavedDeck) => void;
}

/** Closes the dialog on the change, which shows at once. A refusal takes it back and says why. */
export const setAhead = (
  { callbacks, notify }: Pick<DialogProps, "callbacks" | "notify">,
  ...change: Parameters<MenuCallbacks["onSet"]>
): void => {
  callbacks.onSet(...change).catch((error: unknown) => {
    notify(errorMessage(error));
  });
};

/** What each dialog is given: the app, the commands, and what to tell the page. */
export interface DialogProps {
  readonly app: MenuApp;
  readonly api: MenuApi;
  readonly callbacks: MenuCallbacks;
  /** Shows a short line at the foot of the screen once the dialog has closed. */
  readonly notify: (text: string) => void;
  readonly onClose: () => void;
  /** Where keyboard focus returns once the dialog closes: the button that opened its menu. */
  readonly returnFocusTo: RefObject<HTMLElement | null>;
}
