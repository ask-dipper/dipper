// Each dialog the app's "⋯" menu opens, open, with made-up groups and people.
import type { AppCan } from "@dipper/core/browser";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";
import { ApiError } from "../api.ts";
import { appSummary, draftView, never } from "../../../test/client/fake-api.ts";
import { sampleApi, WEEKLY_SALES } from "../../../stories/sample.ts";
import { MenuDialog, type DialogKind } from "./dialogs.tsx";
import type { MenuApp } from "./types.ts";

const ADMIN: AppCan = {
  edit: true,
  comment: true,
  settings: true,
  setVisibility: true,
  setOwner: true,
  lock: true,
  archive: true,
  restore: false,
};

const SALES: MenuApp = appSummary("weekly-sales", "Weekly sales", {
  visibility: "restricted",
  groups: ["finance"],
  owner: "li@acme.com",
  can: ADMIN,
});

const ACCESS = {
  groups: [
    { name: "pii", description: "Customer names and emails" },
    { name: "warehouse", description: "Every warehouse table, with SQL" },
    { name: "finance", description: "Margins, COGS, and the planner" },
    { name: "marketing", description: "Ad spend and email" },
  ],
  people: ["maya@acme.com", "sam@acme.com", "li@acme.com"],
};

const VERSIONS = [
  {
    commit: "c3",
    at: "2026-11-09T15:00:00.000Z",
    by: "maya@acme.com",
    message: "Add returns by reason",
  },
  {
    commit: "c2",
    at: "2026-11-03T15:00:00.000Z",
    by: "li@acme.com",
    message: "Resize Revenue trend",
  },
  { commit: "c1", at: "2026-10-28T15:00:00.000Z", by: "li@acme.com", message: "Add Weekly sales" },
];

const api = sampleApi({
  getAccess: async () => Promise.resolve(ACCESS),
  appHistory: async () => Promise.resolve(VERSIONS),
});
const ignore = (): void => undefined;
const callbacks = {
  onSet: async () => Promise.resolve(),
  onChanged: ignore,
  onPinned: ignore,
  onArchived: ignore,
};

const meta = {
  title: "Shell/App menu/Dialogs",
  component: MenuDialog,
  args: {
    dialog: { kind: "details", app: SALES, callbacks },
    api,
    notify: ignore,
    onClose: ignore,
    returnFocusTo: { current: null },
  },
} satisfies Meta<typeof MenuDialog>;
export default meta;

type Story = StoryObj<typeof meta>;

const open = (kind: DialogKind, app: MenuApp = SALES) => ({
  args: { dialog: { kind, app, callbacks } },
});

export const EditDetails: Story = open("details", {
  ...SALES,
  description: "Orders and revenue by week.",
  icon: "shopping-cart",
  color: "teal",
});

/** The folder the app is in, to change for another one, a new one, or none. */
export const Folder: Story = {
  args: {
    ...open("folder", { ...SALES, folder: "Weekly reports" }).args,
    api: sampleApi({
      listApps: async () =>
        Promise.resolve([
          appSummary("october", "October review", { folder: "Monthly business review" }),
        ]),
    }),
  },
};

/** A restricted app, with the groups from access.yaml and what each is for. */
export const Visibility: Story = open("visibility");

/** A workspace app names no groups. */
export const VisibilityWorkspace: Story = open("visibility", {
  ...SALES,
  visibility: "workspace",
  groups: [],
});

/** The groups are still loading. */
export const VisibilityLoading: Story = {
  args: { ...open("visibility").args, api: sampleApi({ getAccess: never }) },
};

/** The change failed: the web server takes changes only from someone signed in. */
export const VisibilityRefused: Story = {
  args: {
    ...open("visibility").args,
    api: sampleApi({
      getAccess: async () => Promise.resolve(ACCESS),
      setAppVisibility: async () =>
        Promise.reject(new ApiError("Sign in to Dipper to change anything.")),
    }),
  },
};

export const Owner: Story = open("owner");

export const Lock: Story = open("lock");

export const Unlock: Story = open("unlock", { ...SALES, locked: true });

export const Archive: Story = open("archive");

/** Each published version. Restore puts one into the app's draft. */
export const History: Story = open("history");

/** Restoring over a draft asks first. */
export const HistoryOverDraft: Story = {
  args: {
    ...History.args,
    api: {
      ...api,
      getDraft: async () =>
        Promise.resolve(
          draftView(WEEKLY_SALES, {
            changes: [
              {
                id: "c1",
                by: "li@acme.com",
                at: "2026-11-10T15:00:00.000Z",
                summary: "Add input channel",
              },
            ],
          }),
        ),
      restoreVersion: async () =>
        Promise.reject(new ApiError("The app already has a draft.", { code: "conflict" })),
    },
  },
  play: async ({ canvasElement }) => {
    const dialog = within(canvasElement.ownerDocument.body);
    await userEvent.click(await dialog.findByRole("button", { name: "Restore: Add Weekly sales" }));
    await dialog.findByRole("button", { name: "Discard them and restore" });
  },
};
