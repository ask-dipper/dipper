import type { Meta, StoryObj } from "@storybook/react-vite";
import {
  CRM_APP,
  CRM_BUNDLE,
  CRM_DRAFT,
  CRM_PACKAGE,
  CRM_REVIEW,
  SETTING,
} from "../../../stories/sample-custom-app.ts";
import { fakeApi, liveApp } from "../../../test/client/fake-api.ts";
import { OpenedApp, type PageApi } from "../pages/app/opened-app.tsx";

const api: PageApi = fakeApi({
  listPins: async () => Promise.resolve([]),
  getCustomApp: async () => Promise.resolve(CRM_PACKAGE),
  bundleCustomApp: async () => Promise.resolve(CRM_BUNDLE),
});

const meta = {
  title: "Apps/Custom app shell",
  component: OpenedApp,
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof OpenedApp>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Published: Story = {
  args: {
    id: "retention-crm",
    opened: { app: liveApp(CRM_APP, { edit: true }), draft: undefined },
    api,
    reopen: () => undefined,
    setting: SETTING,
  },
};

export const WithDraft: Story = {
  args: {
    id: "retention-crm",
    opened: {
      app: liveApp(CRM_APP, { edit: true }),
      draft: CRM_DRAFT,
    },
    api,
    reopen: () => undefined,
    setting: SETTING,
  },
};

/** A first publish of a draft that holds records. Review asks whether they go live. */
export const FirstPublishWithRecords: Story = {
  args: {
    ...WithDraft.args,
    opened: {
      app: liveApp(CRM_APP, { edit: true }),
      draft: {
        ...CRM_DRAFT,
        published: false,
        customReview: {
          ...CRM_REVIEW,
          records: {
            firstPublish: true,
            tables: [{ table: "notes", count: 16 }],
            says: "This draft has 16 records in notes. Publishing copies them to the live app unless you choose to leave them out. Dipper keeps records you leave out for 30 days, so they can be restored.",
          },
        },
      },
    },
  },
};
