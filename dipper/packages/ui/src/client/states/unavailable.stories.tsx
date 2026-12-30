// The page a link opens when there is no such app, or the person can't see it.
import type { Meta, StoryObj } from "@storybook/react-vite";
import { AdminHelpProvider } from "../data/admin-help.ts";
import { UnavailablePage } from "./unavailable.tsx";

const meta = {
  title: "States/Unavailable",
  component: UnavailablePage,
  parameters: { layout: "fullscreen" },
  render: () => (
    <AdminHelpProvider value={{ admin: false, admins: ["maya@acme.com"] }}>
      <div className="flex min-h-screen flex-col bg-background">
        <UnavailablePage />
      </div>
    </AdminHelpProvider>
  ),
} satisfies Meta<typeof UnavailablePage>;
export default meta;

/** The same words for every link, so they don't say whether the app exists. */
export const NamesAnAdmin: StoryObj<typeof meta> = {};
