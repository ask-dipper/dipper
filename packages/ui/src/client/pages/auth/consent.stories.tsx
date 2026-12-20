import type { Meta, StoryObj } from "@storybook/react-vite";
import { ConsentPage } from "./consent.tsx";

const client = "https://claude.ai/example-client.json";

/** A local request only. Answering it shows the recovery step for an expired connection. */
const meta = {
  title: "Sign-in/Connect an app",
  component: ConsentPage,
  parameters: { layout: "fullscreen" },
  args: {
    api: {
      mcpClient: async (client_id) => Promise.resolve({ client_id, client_name: "Claude" }),
      answerApp: async () => Promise.reject(new Error("Expired example")),
    },
    search: `?ba_param=client_id&ba_param=scope&client_id=${client}&scope=read+write+offline_access`,
  },
} satisfies Meta<typeof ConsentPage>;
export default meta;

type Story = StoryObj<typeof meta>;

export const ReadingAndChanges: Story = {};

export const DeveloperAccess: Story = {
  args: {
    canUseDeveloper: true,
    search: `?ba_param=client_id&ba_param=scope&client_id=${client}&scope=read+write+developer+offline_access`,
  },
};

export const ReadingOnly: Story = {
  args: { search: `?ba_param=client_id&ba_param=scope&client_id=${client}&scope=read` },
};
