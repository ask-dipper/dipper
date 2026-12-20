// app.check carries the layout's advice (apps/layout-review.ts) beside each component.
import { beforeEach, expect, it } from "bun:test";
import Type from "typebox";
import { Value } from "typebox/value";
import { draftsRepo, salesCube, type DraftsRepo } from "../test/drafts-repo.ts";

const fake = salesCube();
let repo: DraftsRepo;

beforeEach(async () => {
  repo = await draftsRepo(fake.cube);
});

const Checked = Type.Object({
  components: Type.Array(
    Type.Object({ id: Type.String(), warnings: Type.Optional(Type.Array(Type.String())) }),
  ),
});

const bar = (id: string) => ({
  op: "component.add",
  component: { id, type: "bar", dataset: "by_status", x: "orders.status", y: ["orders.count"] },
});

it("tells whoever stacked three full-width charts to pair the later ones", async () => {
  const dataset = { measures: ["orders.count"], dimensions: ["orders.status"] };
  const ops = [
    { op: "dataset.add", name: "by_status", dataset },
    bar("revenue"),
    bar("spend"),
    bar("mix"),
  ];
  const edited = await repo.run("li@acme.com", "app.edit", { app: "sales", ops });
  expect(edited).toMatchObject({ ok: true });
  const reply = await repo.run("li@acme.com", "app.check", { app: "sales", draft: true });
  const { components } = Value.Parse(Checked, reply.ok ? reply.result : undefined);
  const advised = components.filter(({ warnings = [] }) =>
    warnings.some((warning) => warning.includes("full-width charts")),
  );
  expect(advised.map(({ id }) => id)).toEqual(["spend", "mix"]);
});
