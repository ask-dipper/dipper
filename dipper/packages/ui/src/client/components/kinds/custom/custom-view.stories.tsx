// A custom component's card in the states Dipper draws. Its code runs in a sandboxed frame, which
// here holds a still page.
import type { CustomComponent, DatasetResult } from "@dipper/core/browser";
import type { Meta, StoryObj } from "@storybook/react-vite";
import type { ReactNode } from "react";
import { fakeApi } from "../../../../../test/client/fake-api.ts";
import { TOTALS, WEEKLY_SALES } from "../../../../../stories/sample.ts";
import type { ComponentBundle } from "../../../api.ts";
import { ComponentForm } from "../../edit/form.tsx";
import { LOADING, type Load } from "../../../data/load.ts";
import { PageProvider, type Page } from "../../../page.ts";
import { CustomView } from "./custom-view.tsx";

const RING: CustomComponent = {
  id: "ring",
  type: "custom",
  title: "Share by channel",
  source: "components/channel-ring/index.tsx",
  dataset: "totals",
  options: { target: 40 },
};

const BUILT: ComponentBundle = {
  hash: "ring",
  frameUrl: "about:blank",
  options: {
    target: { type: "number", title: "Target share", default: 40, min: 0, max: 100 },
    shape: { type: "choice", title: "Shape", choices: ["Ring", "Bars"], default: "Ring" },
    labels: {
      type: "on_off",
      title: "Show labels",
      default: true,
      help: "Each channel’s share beside the ring.",
    },
    note: { type: "text", title: "Note" },
  },
};

interface CardProps {
  readonly load: Load<DatasetResult>;
  readonly bundle: () => Promise<ComponentBundle>;
  /** Shows the Edit menu's settings in place of the card. */
  readonly editing?: boolean;
}

function Card({ load, bundle, editing = false }: CardProps): ReactNode {
  const page: Page = {
    app: { ...WEEKLY_SALES, layout: [RING] },
    inputs: {},
    api: fakeApi({ bundleComponent: bundle }),
    slotMap: {},
    datasets: new Map([["totals", load]]),
    weekStart: "monday",
    timezone: "America/New_York",
  };
  return (
    <PageProvider value={page}>
      {editing ? (
        <div className="w-96 rounded-card bg-popover p-4 shadow-pop">
          <ComponentForm
            component={RING}
            shown="Share by channel"
            edit={async () => Promise.resolve()}
          />
        </div>
      ) : (
        <div className="h-64 w-96">
          <CustomView component={RING} />
        </div>
      )}
    </PageProvider>
  );
}

const built = async (): Promise<ComponentBundle> => Promise.resolve(BUILT);

const meta = {
  title: "Components/Custom component",
  component: Card,
  args: { load: { state: "loaded", value: TOTALS }, bundle: built },
} satisfies Meta<typeof Card>;
export default meta;

type Story = StoryObj<typeof meta>;

export const Loading: Story = { args: { load: LOADING } };

export const DidNotBuild: Story = {
  args: {
    bundle: async () =>
      Promise.reject(
        new Error(
          "The code failed to compile: components/channel-ring/index.tsx (12:9): Expected `}` but found `EOF`",
        ),
      ),
  },
};

export const Restricted: Story = {
  args: {
    load: { state: "failed", message: "You can’t see sales.net_revenue.", code: "restricted" },
  },
};

export const Settings: Story = { args: { editing: true } };
