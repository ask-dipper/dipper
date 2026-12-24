// The Apps page, drawn from Acme's made-up apps through a fake API (stories/sample.ts). A story of
// a filter, a search, or the archive puts it in the address first, as a link to that view does.
import type { Meta, StoryObj } from "@storybook/react-vite";
import type { ReactNode } from "react";
import { DropdownMenuItem } from "../../../vendor/shadcn/dropdown-menu.tsx";
import { ApiError, type Api } from "../../api.ts";
import { appSummary, never } from "../../../../test/client/fake-api.ts";
import { atAddress } from "../../../../stories/address.ts";
import {
  APPS_NOW,
  SAMPLE_APPS,
  SAMPLE_ARCHIVED,
  SAMPLE_PINS,
  SAMPLE_RECENT,
  sampleApi,
} from "../../../../stories/sample.ts";
import { SAMPLE_HUBS } from "../../../../stories/sample-hubs.ts";
import { AppsPage } from "./apps.tsx";

const MAYA = { email: "maya@acme.com", editor: true };
const SAM = { email: "sam@acme.com", editor: false };

/** Acme's apps, with Maya's pins and opens. Restore takes a moment, then works. */
function appsApi(commands: Partial<Api> = {}): Api {
  return sampleApi({
    listApps: async () => Promise.resolve(SAMPLE_APPS),
    listHubs: async () => Promise.resolve(SAMPLE_HUBS),
    listPins: async () => Promise.resolve(SAMPLE_PINS),
    recentApps: async () => Promise.resolve(SAMPLE_RECENT),
    listArchivedApps: async () => Promise.resolve(SAMPLE_ARCHIVED),
    restoreApp: async (id) => {
      await new Promise((resolve) => setTimeout(resolve, 600));
      const found = SAMPLE_ARCHIVED.find((one) => one.id === id);
      if (found === undefined) {
        throw new ApiError(`There is no app ${id}.`);
      }
      const { archived: _archived, ...app } = found;
      return { ...app, can: { ...app.can, edit: true, archive: true, restore: false } };
    },
    ...commands,
  });
}

const meta = {
  title: "Pages/Apps",
  component: AppsPage,
  parameters: { layout: "fullscreen" },
  args: { api: appsApi(), person: MAYA, now: APPS_NOW },
} satisfies Meta<typeof AppsPage>;
export default meta;

type Story = StoryObj<typeof meta>;

/** An editor's list: every hub and app together, A to Z, each with its icon and color. */
export const EditorList: Story = {};

const REVIEW = "Monthly business review";

/** A document copied each month, kept in one folder, and another folder with one app. */
const FOLDERED = [
  ...SAMPLE_APPS.map((app) => (app.id === "returns" ? { ...app, folder: "Operations" } : app)),
  ...["September", "October", "November"].map((month, index) =>
    appSummary(`review-${month.toLowerCase()}`, `${month} business review`, {
      icon: "file-text",
      color: "sky",
      folder: REVIEW,
      description: "What moved, why, and what we do next.",
      updatedAt: `2026-${String(9 + index).padStart(2, "0")}-04T15:00:00.000Z`,
      updatedBy: "maya@acme.com",
    }),
  ),
];
const folderedApi = appsApi({ listApps: async () => Promise.resolve(FOLDERED) });

/** Folders come first, closed. A click opens one, with its apps set in under it. */
export const Folders: Story = { args: { api: folderedApi } };

/** A search lists the apps it finds, each naming its folder. */
export const SearchInFolders: Story = {
  beforeEach: atAddress("?q=review"),
  args: { api: folderedApi },
};

/** A workspace with no hubs lists its apps alone, and its rail has no Hubs. */
export const NoHubs: Story = {
  args: { api: appsApi({ listHubs: async () => Promise.resolve([]) }) },
};

/** A viewer gets no Mine filter and no archive. */
export const ViewerList: Story = {
  args: {
    person: SAM,
    api: appsApi({
      listApps: async () =>
        Promise.resolve(SAMPLE_APPS.filter(({ visibility }) => visibility === "workspace")),
    }),
  },
};

export const Pinned: Story = { beforeEach: atAddress("?filter=pinned") };

/** The app opened last comes first. */
export const RecentlyOpened: Story = { beforeEach: atAddress("?filter=recent") };

/** The apps Maya owns. */
export const Mine: Story = { beforeEach: atAddress("?filter=mine") };

export const Search: Story = { beforeEach: atAddress("?q=margin") };

export const SearchWithNoMatch: Story = { beforeEach: atAddress("?q=cohorts") };

export const NothingPinned: Story = {
  beforeEach: atAddress("?filter=pinned"),
  args: { api: appsApi({ listPins: async () => Promise.resolve([]) }) },
};

/** Archived apps, each with Restore. */
export const Archived: Story = { beforeEach: atAddress("?show=archived") };

export const ArchiveIsEmpty: Story = {
  beforeEach: atAddress("?show=archived"),
  args: {
    api: appsApi({ listArchivedApps: async () => Promise.resolve([]) }),
  },
};

/** Restore fails where the server refuses changes, such as through the local person picker. */
export const RestoreFails: Story = {
  beforeEach: atAddress("?show=archived"),
  args: {
    api: appsApi({
      restoreApp: async () =>
        Promise.reject(new ApiError("Sign in to change apps. The picker only reads.")),
    }),
  },
};

/** Each row's "⋯" menu, with stand-in items until the top bar's menu items are wired in. */
export const WithRowMenus: Story = {
  args: {
    menu: (): ReactNode => (
      <>
        <DropdownMenuItem>Pin to Home</DropdownMenuItem>
        <DropdownMenuItem>Copy link</DropdownMenuItem>
      </>
    ),
  },
};

export const Loading: Story = { args: { api: appsApi({ listApps: never }) } };

export const Failed: Story = {
  args: {
    api: appsApi({
      listApps: async () => Promise.reject(new ApiError("Can't reach Dipper's server.")),
    }),
  },
};

/** A new workspace, before anyone publishes an app. */
export const EmptyWorkspace: Story = {
  args: {
    api: appsApi({
      listApps: async () => Promise.resolve([]),
      listPins: async () => Promise.resolve([]),
      recentApps: async () => Promise.resolve([]),
      listArchivedApps: async () => Promise.resolve([]),
    }),
  },
};
