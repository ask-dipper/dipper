// An outside API's key form in the chat: before a key is entered, in place of a saved one, and once
// one is saved. Made-up tools.
import type { ConnectionKeyForm } from "@dipper/core/browser";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { ConnectionFormCard } from "./key-form.tsx";

const FORM: ConnectionKeyForm = {
  id: "webshop",
  title: "Webshop",
  url: "https://api.webshop.example",
  header: "Authorization: Bearer {key}",
  headers: { "Api-Version": "2026-10-15" },
  reads: [],
  changes: false,
  help: "In Webshop, open Settings > Advanced > Developer API keys. Make a key and allow Read only for orders and products.",
  try: { path: "/v2/products" },
  key: { set: false },
};

const meta = {
  title: "Chat/Key form",
  component: ConnectionFormCard,
  parameters: { layout: "padded" },
  decorators: [
    (Story) => (
      <div className="max-w-md">
        <Story />
      </div>
    ),
  ],
  args: {
    form: FORM,
    api: {
      saveConnection: async () => Promise.resolve(),
      tryConnection: async () => Promise.resolve({ status: 200, headers: {}, text: "" }),
    },
    onSay: () => undefined,
  },
} satisfies Meta<typeof ConnectionFormCard>;
export default meta;

type Story = StoryObj<typeof meta>;

export const New: Story = {};

export const ReplacesOne: Story = {
  args: { form: { ...FORM, changes: true, replaces: "https://webshop.example/api" } },
};

export const Saved: Story = {
  args: { form: { ...FORM, key: { set: true, setBy: "maya@acme.com" } } },
};
