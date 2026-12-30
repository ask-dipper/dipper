// Whether a metric draft, which only its author and developers see (concept/metrics.md#adding-a-metric),
// goes to whoever gets its author's address next.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "bun:test";
import { findPerson } from "../access/access.ts";
import { runCommand } from "../registry.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { authorIn, BIG, repoWithModel, resetCube, reviewed } from "../test/metric-repo.ts";

const fake = fakeCube(resetCube);
const LI = "li@acme.com";

it("doesn't give a reused address the last person's metric draft", async () => {
  const repoDir = await repoWithModel();
  await reviewed(repoDir, "orders", [{ name: "order_value", type: "number", pii: false }]);
  /** Runs the command as the person access.yaml lists now. */
  const run = async (email: string, name: string, input: unknown) => {
    const person = findPerson(await readFile(join(repoDir, "access.yaml"), "utf8"), email);
    return runCommand(name, input, { ...authorIn(fake, email, repoDir), person });
  };
  const works = async (...asked: Parameters<typeof run>) => {
    expect(await run(...asked)).toMatchObject({ ok: true });
  };
  const edit = async (op: object) => works("maya@acme.com", "access.edit", { ops: [op] });
  await edit({ op: "scope.give", scope: "warehouse", people: [LI] });
  await works(LI, "metric.draft", BIG);
  await edit({ op: "person.remove", email: LI });
  await edit({ op: "person.add", email: LI, role: "editor", scopes: ["warehouse"] });

  expect(await run(LI, "draft.list", { kind: "metric" })).toMatchObject({ ok: true, result: [] });
});
