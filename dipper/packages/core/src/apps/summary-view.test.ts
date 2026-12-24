import { expect, it } from "bun:test";
import { clientRepo, contextIn } from "../commands/client-repo.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { summaryView } from "./summary-view.ts";

const cube = fakeCube((fake) => {
  fake.members.set("finance", [
    { name: "orders.count", kind: "measure", type: "number" },
    { name: "geo.metro_code", kind: "dimension", type: "string" },
    { name: "geo_states.state_code", kind: "dimension", type: "string" },
  ]);
});

const mapApp = (states: string) => `id: sales
title: Sales by place
owner: li@acme.com
access: { visibility: restricted, groups: [finance] }
inputs:
  channel: { type: select, options: [web, store], default: web }
datasets:
  metros: { measures: [orders.count], dimensions: [geo.metro_code] }
  states: { measures: [orders.count], dimensions: [geo_states.state_code], ${states} }
layout:
  - { id: places, type: map, dataset: metros, metro: geo.metro_code, value: orders.count, states: { dataset: states, code: geo_states.state_code }, at: { x: 0, y: 0, w: 12, h: 8 } }
  - { id: brief, type: dynamic_summary, prompt: Lead with orders., context: [places], refresh: { kind: manual }, at: { x: 0, y: 8, w: 12, h: 8 } }
`;

async function viewOf(states: string) {
  const repoDir = await clientRepo(false, mapApp(states));
  return summaryView(contextIn(repoDir, "li@acme.com", cube.cube), {
    app: "sales",
    component: "brief",
  });
}

it("writes a map's summary again when one of its layers reads something else", async () => {
  const byChannel = "filters: [{ member: orders.count, operator: gt, values: [$channel] }]";
  const [all, filtered] = await Promise.all([viewOf("compare: false"), viewOf(byChannel)]);
  expect(filtered.key).not.toBe(all.key);
  expect(filtered.members).toContain("geo_states.state_code");
  expect(filtered.inputs).toEqual({ channel: "web" });
});
