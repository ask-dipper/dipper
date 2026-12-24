// alert.update, alert.pause and alert.resume beside each other, the scheduler, and a rename: each
// keeps a change made while it was working.
import { beforeEach, describe, expect, it } from "bun:test";
import { AlertView } from "../alerts/schema.ts";
import { memoryAlerts, type AlertStore } from "../alerts/store.ts";
import type { Context } from "../command.ts";
import { renameInStores } from "../model-uses.ts";
import { runCommand } from "../registry.ts";
import { salesCube } from "../test/drafts-repo.ts";
import { answer } from "../test/result.ts";
import { clientRepo } from "./client-repo.ts";

const fake = salesCube();
const counted = {
  annotation: {
    measures: { "orders.count": { type: "number", title: "Orders" } },
    dimensions: {},
    timeDimensions: {},
  },
  data: [{ "orders.count": "42" }],
};

describe("changes to one alert at the same time", () => {
  let store: AlertStore;
  let owner: Context;
  let id: string;
  const stateOf = async () => (await store.get(id))?.state;

  /** The store, with something else happening once, just before a write lands. */
  const interrupted = (before: () => Promise<unknown>): AlertStore => {
    let waiting = true;
    const first = async () => {
      if (waiting) {
        waiting = false;
        await before();
      }
    };
    return {
      ...store,
      update: async (...args) => {
        await first();
        return store.update(...args);
      },
      setState: async (...args) => {
        await first();
        return store.setState(...args);
      },
    };
  };

  beforeEach(async () => {
    store = memoryAlerts();
    owner = { ...fake.as("li@acme.com", await clientRepo(false)), alerts: store };
    fake.replies.push(counted);
    const made = await runCommand(
      "alert.create",
      {
        query: { measures: ["orders.count"] },
        preset: { measure: "orders.count", comparison: "below", threshold: 50 },
        schedule: "0 9 * * *",
      },
      owner,
    );
    ({ id } = answer(AlertView, made));
  });

  const pause = async () => runCommand("alert.pause", { id }, owner);
  const rename = async () => runCommand("alert.update", { id, name: "Few orders" }, owner);

  it("refuses an update when the alert was paused meanwhile, and leaves it paused", async () => {
    const context = { ...owner, alerts: interrupted(pause) };
    const reply = await runCommand("alert.update", { id, note: "Check the site" }, context);
    expect(reply).toMatchObject({ ok: false, error: { code: "conflict" } });
    expect(await stateOf()).toBe("paused");
  });

  it("pauses an alert that was renamed meanwhile, and keeps the name", async () => {
    const context = { ...owner, alerts: interrupted(rename) };
    const reply = await runCommand("alert.pause", { id }, context);
    expect(reply).toMatchObject({ ok: true, result: { state: "paused", name: "Few orders" } });
    expect(await store.get(id)).toMatchObject({ state: "paused", name: "Few orders" });
  });

  it("renames a measure in an alert that was paused meanwhile, and leaves it paused", async () => {
    const context = { ...owner, alerts: interrupted(pause) };
    const swap = (text: string) => text.replaceAll("orders.count", "orders.total");
    const change = { swap, swapSql: swap, metrics: [], files: [] };
    expect(await renameInStores(context, change)).toHaveLength(1);
    expect(await store.get(id)).toMatchObject({
      state: "paused",
      query: { measures: ["orders.total"] },
    });
  });
});
