// Where a routine may send on a Dipper with no email set up (concept/alerts.md#sending): what is
// asked for by email is refused, and an alert that already goes there carries on and says so.
import { beforeEach, expect, it } from "bun:test";
import type { Context } from "../command.ts";
import { memoryWork } from "../kernel/store.ts";
import { runCommand } from "../registry.ts";
import { clientRepo } from "../test/client-repo.ts";
import { salesCube } from "../test/drafts-repo.ts";
import { answer } from "../test/result.ts";
import { withRuns } from "./history.ts";
import { RoutineView } from "./schema.ts";
import { memoryRoutines } from "./store.ts";

const COUNT = "orders.count";
const fake = salesCube();
let without: Context;
let withEmail: Context;

const check = (channel?: string) => ({
  query: { measures: [COUNT] },
  preset: { measure: COUNT, comparison: "below", threshold: 50 },
  ...(channel === undefined ? {} : { channel }),
});
const alert = (channel?: string) => ({ check: check(channel), schedule: "0 9 * * *" });
const REFUSED = { ok: false, error: { code: "not_set_up" } };

beforeEach(async () => {
  without = {
    ...fake.as("li@acme.com", await clientRepo(false)),
    routines: withRuns(memoryRoutines(), memoryWork()),
  };
  withEmail = { ...without, inboxMail: async () => Promise.resolve() };
  fake.members.set("everyone", [{ name: COUNT, kind: "measure", title: "Orders" }]);
  const reply = {
    annotation: {
      measures: { [COUNT]: { type: "number", title: "Orders" } },
      dimensions: {},
      timeDimensions: {},
    },
    data: [{ [COUNT]: "42" }],
  };
  fake.replies.push(reply, reply);
});

it.each(["email", "both"])("refuses a new alert sent to %s, and takes Inbox", async (channel) => {
  expect(await runCommand("routine.create", alert(channel), without)).toMatchObject(REFUSED);
  const prompted = { name: "Trend", schedule: "0 9 * * 1", prompt: "Look", channel };
  expect(await runCommand("routine.create", prompted, without)).toMatchObject(REFUSED);
  const made = answer(RoutineView, await runCommand("routine.create", alert("inbox"), without));
  expect(made.check?.channel).toBe("inbox");
  expect(made.emailOff).toContain("Email isn't set up");
});

it("keeps an alert that goes by email, says none can come, and lets its owner change it", async () => {
  const made = answer(RoutineView, await runCommand("routine.create", alert("email"), withEmail));
  expect(made).toMatchObject({ check: { channel: "email" } });
  expect(made.emailOff).toBeUndefined();
  const { id } = made;
  const update = async (changes: object) =>
    runCommand("routine.update", { id, ...changes }, without);
  const renamed = answer(RoutineView, await update({ name: "Few orders" }));
  expect(renamed).toMatchObject({ name: "Few orders", check: { channel: "email" } });
  expect(renamed.emailOff).toContain("Email isn't set up");
  expect(await update({ channel: "both" })).toMatchObject(REFUSED);
  expect(await update({ check: { channel: "both" } })).toMatchObject(REFUSED);
  expect(await update({ channel: "inbox" })).toMatchObject({
    result: { check: { channel: "inbox" } },
  });
});

it("sends an alert to Inbox when nobody picks and there is no email, and to both otherwise", async () => {
  for (const [context, channel] of [
    [without, "inbox"],
    [withEmail, "both"],
  ] as const) {
    const made = answer(RoutineView, await runCommand("routine.create", alert(), context));
    expect(made).toMatchObject({ channel, check: { channel } });
  }
});
