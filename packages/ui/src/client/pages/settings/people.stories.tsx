// Settings' People page at laptop size, drawn from made-up Acme people through a fake API.
import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";
import { MAYA, SAMPLE_APPS, sampleApi } from "../../../../stories/sample.ts";
import { SettingsPage } from "./settings.tsx";
import { ACCESS } from "../../../../test/client/settings/people-sample.ts";

const done = async () => Promise.resolve({});

const api = sampleApi({
  listAccess: async () => Promise.resolve(ACCESS),
  listApps: async () => Promise.resolve(SAMPLE_APPS),
  setHolding: done,
  createHolding: done,
  describeNamed: done,
  renameNamed: done,
  removeNamed: done,
});

const meta = {
  title: "Pages/Settings/People",
  component: SettingsPage,
  parameters: { layout: "fullscreen" },
  args: { section: "people", session: MAYA, api },
} satisfies Meta<typeof SettingsPage>;
export default meta;

type Story = StoryObj<typeof meta>;

/** An admin's list: herself, a viewer she can change, and Dipper's support account. */
export const People: Story = {};

/** A person's groups, open to tick. */
export const PeopleGroupsOpen: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(await canvas.findByRole("button", { name: "Groups of sam@acme.com" }));
  },
};

/** A person's role, open to pick, with Admin under the roles. */
export const PeopleRoleOpen: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(await canvas.findByRole("button", { name: "Role of sam@acme.com" }));
  },
};

/** Two people ticked, with the bar that changes them together. */
export const PeopleSelected: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(await canvas.findByRole("checkbox", { name: "Select sam@acme.com" }));
    await userEvent.click(canvas.getByRole("checkbox", { name: "Select maya@acme.com" }));
  },
};

/** Every group and scope, with who holds each. */
export const GroupsAndScopes: Story = { args: { section: "groups" } };

/** A scope nothing has yet, which is added once it is described. */
export const PeopleNewScope: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(await canvas.findByRole("button", { name: "Scopes of sam@acme.com" }));
    const page = within(canvasElement.ownerDocument.body);
    await userEvent.type(await page.findByLabelText("Find or add a scope"), "wholesale");
  },
};
