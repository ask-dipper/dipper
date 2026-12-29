// Real Storybook stories for Dipper's three-tab phone companion (concept/phone.md).
import type { Dates, PulsePeriod, PulseResult, SkillSummary } from "@dipper/core/browser";
import type { Meta, StoryObj } from "@storybook/react-vite";
import type { HomeMetricAnswer, Session } from "../api.ts";
import { BiggerScreen } from "../states/bigger-screen.tsx";
import { PhoneShell, type PhoneShellProps } from "./phone-shell.tsx";

const SESSION: Session = {
  signedIn: true,
  current: "maya@acme.com",
  name: "Maya Chen",
  role: "editor",
  fluency: "plain",
  admin: true,
  picked: false,
  groups: [],
  admins: ["maya@acme.com"],
  methods: ["google"],
  people: [],
};

const span = (first: string, last: string): Dates => ({ match: "in", periods: [{ first, last }] });
const CURRENT = span("2026-12-21", "2026-12-27");
const PREVIOUS = span("2026-12-14", "2026-12-20");

const PULSE: PulseResult = {
  mode: "sync_home",
  period: "7d",
  canChoose: true,
  dates: { current: CURRENT, previous: PREVIOUS },
  metrics: [
    { name: "sales.net_revenue", title: "Net revenue", icon: "chart" },
    { name: "orders.count", title: "Orders", icon: "chart" },
  ],
};

const SKILLS: readonly SkillSummary[] = [
  { name: "weekly-review", description: "Weekly numbers", kind: "built-in" },
];

const reading = (metric: string, period: PulsePeriod): HomeMetricAnswer => {
  const value = metric === "sales.net_revenue" ? (period === "30d" ? 184_300 : 42_810) : 486;
  return {
    columns: [
      {
        name: metric,
        title: metric,
        type: "number",
        format: metric === "sales.net_revenue" ? "currency" : "integer",
        better: "higher",
      },
    ],
    current: { rows: [{ [metric]: value }], dates: CURRENT, truncated: false },
    comparison: {
      compare: "previous_period",
      rows: [{ [metric]: Math.round(value * 0.9) }],
      dates: PREVIOUS,
      truncated: false,
    },
    note: null,
    trend: {
      current: [5410, 5890, 6120, 6050, 6680, 6240, 6420],
      previous: [5100, 5320, 5490, 5610, 5780, 5590, 5540],
    },
    asOf: "2026-12-28T11:00:00Z",
  };
};

const API: PhoneShellProps["api"] = {
  calendar: async () => Promise.resolve({ timezone: "America/New_York", weekStart: "monday" }),
  inboxCount: async () => Promise.resolve(2),
  signOut: async () => Promise.resolve(),
  pulseGet: async () => Promise.resolve(PULSE),
  pulseSet: async (input) => Promise.resolve({ ...PULSE, period: input.period ?? PULSE.period }),
  runPulseMetric: async (metric, period) => Promise.resolve(reading(metric, period)),
  listSkills: async () => Promise.resolve([...SKILLS]),
};

const meta: Meta = {
  title: "Phone/Companion",
  parameters: { layout: "fullscreen" },
};

export default meta;
type Story = StoryObj;

export const Pulse: Story = {
  render: () => (
    <div className="mx-auto max-w-sm border-x border-border">
      <PhoneShell session={SESSION} api={API} pathname="/" chatAvailable />
    </div>
  ),
};

export const ChatOff: Story = {
  render: () => (
    <div className="mx-auto max-w-sm border-x border-border">
      <PhoneShell session={SESSION} api={API} pathname="/chat" chatAvailable={false} />
    </div>
  ),
};

export const DesktopHandoff: Story = {
  render: () => (
    <div className="mx-auto max-w-sm border-x border-border">
      <BiggerScreen title="Weekly sales" onAsk={() => undefined} onOpenPulse={() => undefined} />
    </div>
  ),
};
