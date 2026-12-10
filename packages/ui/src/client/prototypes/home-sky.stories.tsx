// Try Home's shipped sky at different times. Use Storybook's Mode switch for the moonlit sky.
import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { sampleApi } from "../../../stories/sample.ts";
import { SAMPLE_HOME_METRICS } from "../../../stories/sample-home-metrics.ts";
import { useRefreshedAt } from "../data/refresh.ts";
import { PageChatProvider } from "../page-chat.ts";
import { HomePage } from "../pages/home/home.tsx";

const hours = { Morning: 8, Noon: 12, Dusk: 18, Night: 22 };
type Scene = keyof typeof hours | "Local";
const scenes: readonly Scene[] = ["Local", "Morning", "Noon", "Dusk", "Night"];
const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const api = sampleApi({
  calendar: async () => Promise.resolve({ weekStart: "monday", timezone: zone }),
  listHomeMetrics: async () => Promise.resolve({ ...SAMPLE_HOME_METRICS, metrics: [] }),
  listApps: async () => Promise.resolve([]),
  listHubs: async () => Promise.resolve([]),
  listPins: async () => Promise.resolve([]),
  recentApps: async () => Promise.resolve([]),
});
const chat = { conversations: [], ask: () => undefined, open: () => undefined };

function SkyPreview({ initial }: { readonly initial: Scene }) {
  const [scene, setScene] = useState(initial);
  const now = new Date(useRefreshedAt(scene === "Local" ? 60_000 : undefined));
  if (scene !== "Local") {
    now.setHours(hours[scene], 0, 0, 0);
  }
  return (
    <div className="flex min-h-screen flex-col text-foreground">
      <PageChatProvider value={chat}>
        <HomePage api={api} name="Isaac" now={now} />
      </PageChatProvider>
      <aside
        aria-label="Time of day preview"
        className="fixed inset-x-0 bottom-4 mx-auto w-fit max-w-[96%] rounded-xl border border-border bg-background px-3 py-2 text-xs shadow-pop"
      >
        <p className="mb-1 text-fg-2">{zone} · Use Mode to see the moonlit sky.</p>
        <div className="flex flex-wrap items-center gap-1">
          {scenes.map((item) => (
            <button
              key={item}
              type="button"
              aria-pressed={scene === item}
              className="rounded px-2 py-1 aria-pressed:bg-band"
              onClick={() =>{  setScene(item); }}
            >
              {item}
            </button>
          ))}
        </div>
      </aside>
    </div>
  );
}

const meta = {
  title: "Prototypes/Home sky",
  component: SkyPreview,
  parameters: { layout: "fullscreen" },
  args: { initial: "Local" },
} satisfies Meta<typeof SkyPreview>;
export default meta;
type Story = StoryObj<typeof meta>;
export const LocalTime: Story = {};
export const Morning: Story = { args: { initial: "Morning" } };
export const Noon: Story = { args: { initial: "Noon" } };
export const Dusk: Story = { args: { initial: "Dusk" } };
export const Night: Story = { args: { initial: "Night" } };
