import type { Meta, StoryObj } from "@storybook/react-vite";
import {
  CRM_APP,
  CRM_BUNDLE,
  CRM_DRAFT,
  CRM_PACKAGE,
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
