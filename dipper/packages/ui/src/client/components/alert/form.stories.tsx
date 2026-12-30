import type { Meta, StoryObj } from "@storybook/react-vite";
import { useRef, useState } from "react";
import { DraftChat } from "../../../../stories/draft-chat.tsx";
import { fakeApi, failing } from "../../../../test/client/fake-api.ts";
import type { Api } from "../../api.ts";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { PageProvider } from "../../page.ts";
import { AlertMeDialog } from "./alert-me.tsx";

const meta = { title: "Components/Alert me" } satisfies Meta;
export default meta;

const orders = fakeApi({
  checkFromDataset: async () =>
    Promise.resolve({
      query: { measures: ["orders.count"] },
      measures: [{ name: "orders.count", title: "Orders" }],
    }),
  previewCheck: failing("This sample has no live data."),
  createAlert: failing("This sample does not create alerts."),
});

const withoutEmail = fakeApi({
  checkFromDataset: async () =>
    Promise.resolve({
      query: { measures: ["orders.count"] },
      measures: [{ name: "orders.count", title: "Orders" }],
      emailOff:
        "Email isn't set up for this Dipper, so messages can only go to Inbox. Whoever hosts Dipper can set it up.",
    }),
  previewCheck: failing("This sample has no live data."),
  createAlert: failing("This sample does not create alerts."),
});

/** The Storefront funnel's numbers, as its Conversion rate card reads them. */
const funnel = fakeApi({
  checkFromDataset: async () =>
    Promise.resolve({
      query: { measures: ["visits.sessions", "visits.orders", "visits.conversion_rate"] },
      measures: [
        { name: "visits.sessions", title: "Sessions" },
        { name: "visits.orders", title: "Orders" },
        { name: "visits.conversion_rate", title: "Conversion rate", format: "percent" },
      ],
    }),
  previewCheck: async (_query, { measure, comparison, threshold }) => {
    const percent = measure === "visits.conversion_rate";
    const value = percent ? 0.0249 : 177_011;
    const limit = typeof threshold === "number" ? threshold : 0;
    const format = percent ? { format: "percent" } : {};
    const triggered = comparison === "below" ? value < limit : value > limit;
    return Promise.resolve({
      triggered,
      columns: [
        { name: "value", title: "value", type: "number", ...format },
        { name: "threshold", title: "threshold", type: "number", ...format },
        { name: "triggered", title: "triggered", type: "boolean" },
      ],
      row: { value, threshold: limit, triggered },
    });
  },
  createAlert: failing("This sample does not create alerts."),
});

/** A forecast for each week: a threshold has no one number to watch. */
const weekly = fakeApi({
  checkFromDataset: async () =>
    Promise.resolve({
      data: {
        dataset: "forecast",
        datasets: {
          weekly: { measures: ["orders.count"] },
          forecast: { source: "derived", sql: "SELECT * FROM weekly" },
        },
      },
      measures: [],
      noPreset: "forecast has 6 rows now, and a threshold watches one number.",
    }),
  previewCheck: failing("This sample has no live data."),
  createAlert: failing("This sample does not create alerts."),
});

interface ExampleProps {
  readonly api: Api;
  readonly title: string;
  readonly shows: readonly string[];
}

function Example({ api, title, shows }: ExampleProps) {
  const [open, setOpen] = useState(true);
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <DraftChat>
      <PageProvider
        value={{
          api,
          app: { id: "store", title: "Store", layout: [] },
          inputs: {},
          datasets: new Map(),
          slotMap: {},
          weekStart: "monday",
          timezone: "America/New_York",
        }}
      >
        <Button
          ref={trigger}
          onClick={() => {
            setOpen(true);
          }}
        >
          Alert me
        </Button>
        <AlertMeDialog
          open={open}
          onOpenChange={setOpen}
          returnFocusTo={trigger}
          api={api}
          dataset="sales"
          title={title}
          shows={shows}
        />
      </PageProvider>
    </DraftChat>
  );
}

export const Custom: StoryObj = {
  render: () => <Example api={orders} title="Orders" shows={["orders.count"]} />,
};

/** Opened from a percent's card: it starts on that number, and the box takes percents. */
export const Percent: StoryObj = {
  render: () => <Example api={funnel} title="Conversion rate" shows={["visits.conversion_rate"]} />,
};

/** Without email, Email and Both can't be picked, and the form says why. */
export const EmailOff: StoryObj = {
  render: () => <Example api={withoutEmail} title="Orders" shows={["orders.count"]} />,
};

/** Several numbers and no single one to watch: chat takes the condition. */
export const NeedsCondition: StoryObj = {
  render: () => <Example api={weekly} title="Orders forecast" shows={["orders_count"]} />,
};
