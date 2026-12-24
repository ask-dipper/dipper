// home.metric.run gives a tile's change as its pill shows it.
import { expect, it } from "bun:test";
import { draftsRepo, salesCube } from "../test/drafts-repo.ts";

const fake = salesCube();

/** Seven days at `each` orders a day, or their total when the query doesn't ask for days. */
const reply = (query: unknown) => {
  const asked = JSON.stringify(query);
  const current = asked.includes("2026-11-17");
  const byDay = asked.includes("granularity");
  return {
    annotation: {
      measures: { "orders.count": { title: "Orders", type: "number", meta: { better: "higher" } } },
      dimensions: {},
      timeDimensions: byDay
        ? { "orders.placed.day": { title: "Placed", type: "time", granularity: "day" } }
        : {},
    },
    data: byDay ? [] : [{ "orders.count": current ? 80 : 100 }],
  };
};

it("says how much a metric fell, and that it is bad", async () => {
  fake.members.set("everyone", [
    { name: "orders.count", kind: "measure", type: "number", meta: { better: "higher" } },
    { name: "orders.placed", kind: "dimension", type: "time" },
  ]);
  fake.cubeMeta.set("orders", { date: "placed" });
  fake.replies.push(reply, reply, reply, reply);
  const { run } = await draftsRepo(fake.cube);
  expect(await run("sam@acme.com", "home.metric.run", { metric: "orders.count" })).toMatchObject({
    ok: true,
    result: { change: { text: "20%", direction: "down", verdict: "bad", previous: 100 } },
  });
});
