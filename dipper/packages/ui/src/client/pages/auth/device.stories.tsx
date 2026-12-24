import { deviceScope } from "@dipper/core/browser";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { DevicePage } from "./device.tsx";

const asking = (scope: "read" | "write") => ({
  deviceRequest: async () =>
    Promise.resolve({ status: "pending", scope: deviceScope({ scope, machine: "sams-laptop" }) }),
  answerDevice: async () => Promise.resolve(),
});

const meta = {
  title: "Sign-in/Sign in the CLI",
  component: DevicePage,
  parameters: { layout: "fullscreen" },
  args: { api: asking("write"), email: "sam@acme.com", search: "?user_code=ABCDEFGH" },
} satisfies Meta<typeof DevicePage>;
export default meta;

type Story = StoryObj<typeof meta>;

export const ReadingAndChanges: Story = {};

export const ReadingOnly: Story = { args: { api: asking("read") } };

export const NoCodeYet: Story = { args: { search: "" } };

export const Expired: Story = {
  args: {
    api: {
      ...asking("write"),
      deviceRequest: async () => Promise.reject(new Error("Expired example")),
    },
  },
};
