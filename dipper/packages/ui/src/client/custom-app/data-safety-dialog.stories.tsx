import { LEVELS, type Level } from "@dipper/wording";
import type { Meta, StoryObj } from "@storybook/react-vite";
import type { ReactNode } from "react";
import { CRM_APP, CRM_PACKAGE } from "../../../stories/sample-custom-app.ts";
import { LevelProvider } from "../wording/level.tsx";
import { DataSafetyDialog, type DataSafetyDialogProps } from "./data-safety-dialog.tsx";

/** The dialog as someone at `level` first sees it. */
function AtLevel({
  level,
  ...props
}: DataSafetyDialogProps & { readonly level: Level }): ReactNode {
  return (
    <LevelProvider value={level}>
      <DataSafetyDialog {...props} />
    </LevelProvider>
  );
}

const USES_EVERYTHING = CRM_APP.custom;
if (USES_EVERYTHING === undefined) {
  throw new TypeError("The sample app must be a custom app.");
}

const meta = {
  title: "Apps/Data & safety",
  component: AtLevel,
  parameters: { layout: "fullscreen" },
  argTypes: { level: { control: "inline-radio", options: LEVELS.map(({ id }) => id) } },
  args: {
    level: "plain",
    open: true,
    onClose: () => undefined,
    title: CRM_APP.title,
    custom: USES_EVERYTHING,
    tables: CRM_PACKAGE.tables,
  },
} satisfies Meta<typeof AtLevel>;

export default meta;
type Story = StoryObj<typeof meta>;

export const NotTechnical: Story = {};
export const GoodWithData: Story = { args: { level: "data" } };
export const Technical: Story = { args: { level: "technical" } };
export const DataEngineer: Story = { args: { level: "engineer" } };

/** An app that only saves what people enter, such as an idea board. */
const SAVES_ONLY = {
  title: "Idea board",
  custom: { ...USES_EVERYTHING, capabilities: { tables: ["cards", "comments"] } },
  tables: [
    {
      name: "cards",
      description: "Questions, decisions and ideas, one per card",
      write: "viewers" as const,
      columns: [{ name: "title", type: "text" as const }],
    },
    {
      name: "comments",
      description: "Notes and answers people leave on a card",
      write: "viewers" as const,
      columns: [{ name: "body", type: "text" as const }],
    },
  ],
};
export const SavesOnly: Story = { args: SAVES_ONLY };
export const SavesOnlyTechnical: Story = { args: { ...SAVES_ONLY, level: "engineer" } };
