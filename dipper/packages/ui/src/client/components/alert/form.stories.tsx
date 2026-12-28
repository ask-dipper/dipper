import type { Meta, StoryObj } from "@storybook/react-vite";
import { useRef, useState } from "react";
import { DraftChat } from "../../../../stories/draft-chat.tsx";
import { fakeApi, failing } from "../../../../test/client/fake-api.ts";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { PageProvider } from "../../page.ts";
import { AlertMeDialog } from "./alert-me.tsx";

const meta = { title: "Components/Alert me" } satisfies Meta;
export default meta;

const api = fakeApi({
  checkFromDataset: async () =>
    Promise.resolve({
      query: { measures: ["orders.count"] },
      measures: [{ name: "orders.count", title: "Orders" }],
    }),
  previewCheck: failing("This sample has no live data."),
  createAlert: failing("This sample does not create alerts."),
});

export const Custom: StoryObj = {
  render: function Example() {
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
            title="Orders"
          />
        </PageProvider>
      </DraftChat>
    );
  },
};
