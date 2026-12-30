// Getting a Shopify key step by step, with a made-up store. The test of the key answers after a moment.
import type { KeyChecked } from "@dipper/core/browser";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";
import { SHOPIFY_FORM } from "../../../../stories/sample-setup.ts";
import { sampleAi } from "../../../../stories/sample-ai.ts";
import { MAYA, sampleApi } from "../../../../stories/sample.ts";
import type { Api } from "../../api.ts";
import { ConnectToolPage } from "./connect.tsx";

const PASSED = { state: "passed", fix: "", step: "" } as const;
const SIGNED_IN = { ...PASSED, label: "Signed in to your store" };

const answering = (checks: NonNullable<KeyChecked["checks"]>): Api =>
  sampleApi({
    ...sampleAi(),
    getSourceKeyForm: async () => Promise.resolve(SHOPIFY_FORM),
    checkSourceKey: async (source) =>
      Promise.resolve({ source, run: { id: "check-1", status: "succeeded" }, checks }),
  });

const meta = {
  title: "Pages/Connect a tool",
  component: ConnectToolPage,
  parameters: { layout: "fullscreen" },
  args: {
    source: "shopify_customers",
    session: { ...MAYA, role: "developer" },
    api: answering([
      SIGNED_IN,
      { ...PASSED, label: "Has every permission it needs" },
      { ...PASSED, label: "Can read customer data" },
    ]),
  },
} satisfies Meta<typeof ConnectToolPage>;
export default meta;

type Story = StoryObj<typeof meta>;
interface At {
  readonly canvasElement: HTMLElement;
}

const press = async ({ canvasElement }: At, name: string | RegExp): Promise<void> => {
  await userEvent.click(await within(canvasElement).findByRole("button", { name }));
};
const pickOrders = async (at: At): Promise<void> => {
  await userEvent.click(
    await within(at.canvasElement).findByRole("checkbox", { name: /^Orders/u }),
  );
  await press(at, "Continue");
};
const connect = async (at: At): Promise<void> => {
  await pickOrders(at);
  await press(at, /Connect and test$/u);
  const canvas = within(at.canvasElement);
  await userEvent.type(await canvas.findByLabelText("Store domain"), "acme-dogs");
  await userEvent.type(await canvas.findByLabelText("Client ID"), "made-up-id");
  await userEvent.type(await canvas.findByLabelText("Client secret"), "made-up-secret");
  await press(at, "Test connection");
};

/** The first step: what to load, which decides the steps after it. */
export const ChooseData: Story = {};

/** What to do in Shopify, with the permissions to paste. */
export const CreateTheApp: Story = { play: pickOrders };

/** The key works, so the first load starts from here. */
export const Connected: Story = { play: connect };

/** The app lacks a permission. The test says which, and which step adds it. */
export const PermissionMissing: Story = {
  args: {
    api: answering([
      SIGNED_IN,
      {
        label: "Missing permissions: read_all_orders",
        state: "failed",
        fix: "Release a new version of the app with the full list, then approve the change in your Shopify admin.",
        step: "version",
      },
    ]),
  },
  play: connect,
};
