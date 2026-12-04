import type { Meta, StoryObj } from "@storybook/react-vite";
import { SettingsPage } from "./SettingsPage";

/** Settings at laptop size: Your account for everyone, Workspace for admins. Click the left list to move around. */
const meta: Meta<typeof SettingsPage> = {
  title: "Screens/Settings",
  component: SettingsPage,
};
export default meta;
type Story = StoryObj<typeof SettingsPage>;

export const Profile: Story = { name: "Profile (admin)" };

export const ProfileViewer: Story = { name: "Profile (not an admin)", args: { admin: false } };

export const People: Story = { args: { section: "people" } };

export const Appearance: Story = { name: "Workspace appearance", args: { section: "appearance" } };

export const Approvals: Story = { args: { section: "approvals" } };

export const NotDesigned: Story = { name: "A page not designed yet", args: { section: "usage" } };
