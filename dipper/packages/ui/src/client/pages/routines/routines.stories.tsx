// The Routines page and an alert's own page (concept/routines.md#interface-and-commands), with
// made-up Acme data.
import type { RoutineView } from "@dipper/core/browser";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { CALENDAR, fakeApi } from "../../../../test/client/fake-api.ts";
import { KEEPER } from "../../../../test/client/chat/sample-keeper.ts";
import type { Api } from "../../api.ts";
import { LevelProvider } from "../../wording/level.tsx";
import { RoutinePage } from "./routine-page.tsx";
import { RoutinesPage } from "./routines.tsx";

const meta = { title: "Pages/Routines" } satisfies Meta;
export default meta;

const ALERT: RoutineView = {
  id: "r-conversion",
  owner: KEEPER.email,
  name: "Conversion rate falls below 2%",
  kind: "recurring",
  schedule: "0 9 * * *",
  runAt: null,
  delivery: "always",
  channel: "both",
  state: "active",
  pausedReason: null,
  createdAt: "2026-11-01T14:00:00.000Z",
  updatedAt: "2026-11-05T14:00:00.000Z",
  lastRun: { at: "2026-12-05T14:00:00.000Z", outcome: "ran" },
  spendUsd: 0,
  scheduleInWords: "Daily at 9:00 AM",
  nextRunAt: "2026-12-07T14:00:00.000Z",
  conversation: null,
  prompt: null,
  skill: null,
  skillInputs: {},
  grants: [],
  checkInWords: "Conversion rate falls below 2%",
  check: {
    query: { measures: ["visits.conversion_rate"] },
    sql: "SELECT visits_conversion_rate AS value,\n  0.02 AS threshold,\n  coalesce(visits_conversion_rate < 0.02, false) AS triggered\nFROM result",
    channel: "both",
    note: null,
    options: {},
    app: "storefront-funnel",
  },
};

const { check: _check, checkInWords: _words, ...PLAIN } = ALERT;
const BRIEFING: RoutineView = {
  ...PLAIN,
  id: "r-briefing",
  name: "Monday sales briefing",
  channel: "inbox",
  schedule: "0 9 * * 1",
  scheduleInWords: "Mondays at 9:00 AM",
  prompt: "Sum up last week’s sales.",
  lastRun: null,
  waiting:
    "Its AI work waits until chat is on. An admin turned AI chat off. An admin can turn it on again in Settings, under AI and API keys.",
};

const PERCENTS = [
  { name: "value", title: "value", type: "number" as const, format: "percent" },
  { name: "threshold", title: "threshold", type: "number" as const, format: "percent" },
];

const commands: Partial<Api> = {
  calendar: async () => Promise.resolve(CALENDAR),
  whoami: async () => Promise.resolve(KEEPER),
  listRoutines: async () => Promise.resolve([ALERT, BRIEFING]),
  getRoutine: async () => Promise.resolve(ALERT),
  routineRuns: async () =>
    Promise.resolve([
      {
        ...{ at: "2026-12-05T14:00:00.000Z", outcome: "ran" as const },
        ...{ summary: null, error: null, conversation: null, costUsd: null },
        check: {
          triggered: true,
          row: { value: 0.0186, threshold: 0.02, triggered: true },
          columns: PERCENTS,
          asOf: null,
          sent: true,
        },
      },
    ]),
};
const api = fakeApi(commands);

const withoutEmail = fakeApi({
  ...commands,
  getRoutine: async () =>
    Promise.resolve({
      ...ALERT,
      emailOff:
        "Email isn't set up for this Dipper, so messages can only go to Inbox. Whoever hosts Dipper can set it up.",
    }),
});

/** The list while chat is off: what needs AI says it waits, and nothing points to the chat. */
export const ChatOff: StoryObj = {
  render: () => <RoutinesPage api={api} now={new Date("2026-12-06T15:00:00.000Z")} />,
};

export const Alert: StoryObj = {
  render: () => <RoutinePage api={api} id={ALERT.id} me={KEEPER.email} />,
};

/** The same page for someone who reads technical words. */
export const AlertTechnical: StoryObj = {
  render: () => (
    <LevelProvider value="technical">
      <RoutinePage api={api} id={ALERT.id} me={KEEPER.email} />
    </LevelProvider>
  ),
};

/** An alert made to send both, on a Dipper with no email: only Inbox can be picked. */
export const AlertEmailOff: StoryObj = {
  render: () => <RoutinePage api={withoutEmail} id={ALERT.id} me={KEEPER.email} />,
};
