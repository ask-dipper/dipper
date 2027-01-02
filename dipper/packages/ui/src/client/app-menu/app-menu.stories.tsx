// The "⋯" menu for one app, open, as each kind of person sees it. Rows on the Apps page show the
// same items.
import type { AppCan } from "@dipper/core/browser";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { EllipsisIcon } from "lucide-react";
import type { ReactNode } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "../../vendor/shadcn/dropdown-menu.tsx";
import { appSummary } from "../../../test/client/fake-api.ts";
import { MENU } from "../components/more-menu.tsx";
import { sampleApi } from "../../../stories/sample.ts";
import { AppMenuProvider } from "./context.tsx";
import { AppMenuItems } from "./items.tsx";
import type { MenuApp } from "./types.ts";

const NOTHING: AppCan = {
  edit: false,
  comment: true,
  settings: false,
  setVisibility: false,
  setOwner: false,
  lock: false,
  archive: false,
  restore: false,
};
const EDITOR: AppCan = {
  ...NOTHING,
  edit: true,
  comment: true,
  settings: true,
  setVisibility: true,
  archive: true,
};

const SALES: MenuApp = appSummary("weekly-sales", "Weekly sales", {
  visibility: "restricted",
  groups: ["finance"],
  owner: "li@acme.com",
});

const ignore = (): void => undefined;

/** The items in an open menu, below a "⋯" button like the top bar's. */
function OpenMenu({ app, pinned }: { app: MenuApp; pinned: boolean | undefined }): ReactNode {
  return (
    <AppMenuProvider api={sampleApi()}>
      <div className="flex h-96 items-start gap-1 p-4">
        <span className="px-1 text-lead font-semibold tracking-tight">{app.title}</span>
        <DropdownMenu defaultOpen>
          <DropdownMenuTrigger
            aria-label={`Settings for ${app.title}`}
            className="flex size-8 items-center justify-center rounded-control text-fg-3 hover:bg-hover data-[state=open]:bg-hover data-[state=open]:text-foreground"
          >
            <EllipsisIcon className="size-[18px]" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" sideOffset={6} className={MENU}>
            <AppMenuItems
              app={app}
              pinned={pinned}
              onSet={async () => Promise.resolve()}
              onChanged={ignore}
              onPinned={ignore}
              onArchived={ignore}
            />
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </AppMenuProvider>
  );
}

const meta = {
  title: "Shell/App menu",
  component: OpenMenu,
  args: { app: SALES, pinned: false },
} satisfies Meta<typeof OpenMenu>;
export default meta;

type Story = StoryObj<typeof meta>;

/** A viewer pins the app or copies its link, and nothing else. */
export const Viewer: Story = {};

/** With no storage a viewer can still copy the link. */
export const WithoutDatabase: Story = { args: { pinned: undefined } };

/** A pinned app offers Unpin. */
export const Pinned: Story = { args: { pinned: true } };

/** An editor also renames, shares, and archives. History waits for drafts. */
export const Editor: Story = { args: { app: { ...SALES, can: EDITOR } } };

/** The owner also locks the app. */
export const Owner: Story = { args: { app: { ...SALES, can: { ...EDITOR, lock: true } } } };

/** An admin also hands the app to another owner. This app is locked. */
export const Admin: Story = {
  args: {
    app: { ...SALES, locked: true, can: { ...EDITOR, lock: true, setOwner: true } },
  },
};

/** An app that was never published has only a draft, which an editor can delete. */
export const NeverPublished: Story = {
  args: {
    app: {
      ...SALES,
      can: EDITOR,
      draft: { version: 3, changes: 2, updatedAt: "2026-11-03T15:04:05Z", published: false },
    },
  },
};

/** An archived app's row, for an editor: Restore brings it back. */
export const Archived: Story = {
  args: {
    app: {
      ...SALES,
      archived: { by: "maya@acme.com", at: "2026-11-03T15:04:05Z" },
      can: { ...NOTHING, restore: true },
    },
  },
};
