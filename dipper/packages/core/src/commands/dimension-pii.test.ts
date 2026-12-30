// Taking a dimension's pii flag off (concept/metrics.md#changing-the-model), over made-up client
// repos with a dbt project and a fake Cube.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "bun:test";
import type { Context } from "../command.ts";
import type { Envelope } from "../calls/command.ts";
import { runCommand } from "../registry.ts";
import { repoWithMarts } from "../test/cube-repo.ts";
import { cubeReply, fakeCube } from "../test/fake-cube.ts";
import { authorIn, ORDERS, ordersIn, resetCube } from "../test/metric-repo.ts";

const fake = fakeCube(resetCube);

/** Omar, an admin, in a new repo whose orders cube has email, flagged by hand. */
async function omar(): Promise<{ repoDir: string; who: Context }> {
  const repoDir = await repoWithMarts();
  const who = authorIn(fake, "omar@acme.com", repoDir);
  return { repoDir, who };
}

const text = (envelope: Envelope): string =>
  envelope.ok ? JSON.stringify(envelope.result) : envelope.error.message;

const EMAIL = {
  cube: "orders",
  column: "customer_email",
  name: "email",
  title: "Customer email",
  type: "string",
};

it("only reads Cube wording when a dimension has aliases, preserving the order of warnings", async () => {
  const { repoDir, who } = await omar();
  await mkdir(join(repoDir, "terms"));
  await writeFile(
    join(repoDir, "terms/email.md"),
    "---\ntype: term\ntitle: Customer email\n---\n\nEmail used for customer contact.\n",
  );
  const first = await runCommand("dimension.draft", EMAIL, who);
  expect(first).toMatchObject({ ok: true, result: { retires: [{ id: "email" }] } });
  expect(fake.metaReads).toHaveLength(0);
  const second = await runCommand(
    "dimension.draft",
    { ...EMAIL, aliases: ["order count"], pii: false },
    who,
  );
  expect(second).toMatchObject({
    ok: true,
    result: {
      changes: true,
      name: "orders.email",
      visibleTo: ["everyone"],
      warnings: [
        expect.stringContaining("written in the model by hand"),
        expect.stringContaining("takes the pii flag off"),
        expect.stringContaining("also names orders.count"),
        expect.stringContaining('removes the term "Customer email"'),
      ],
    },
  });
  expect(fake.metaReads).toHaveLength(1);
});

describe("a dimension's pii flag", () => {
  it("comes off when the draft says pii false, and the draft says who will then read it", async () => {
    const { repoDir, who } = await omar();
    const drafted = await runCommand("dimension.draft", { ...EMAIL, pii: false }, who);
    expect(drafted).toMatchObject({ ok: true, result: { changes: true } });
    expect(text(drafted)).not.toContain("pii: true");
    expect(text(drafted)).toContain(
      "Publishing takes the pii flag off orders.email, so Customer email is shown to everyone who sees the dimension (everyone), not only to people with the pii scope.",
    );
    fake.members.get("everyone")?.push({ name: "orders.email", kind: "dimension" });
    fake.replies.push(cubeReply([{ "orders.email": "a@b.co" }]));
    const published = await runCommand(
      "draft.publish",
      { kind: "dimension", name: "orders.email" },
      who,
    );
    expect(published.ok).toBe(true);
    expect(await ordersIn(repoDir)).toBe(
      ORDERS.replace(
        "      - name: email\n",
        "      - name: email\n        title: Customer email\n",
      ).replace("        meta: { pii: true }\n", ""),
    );
  });

  it("stays when the draft leaves pii out", async () => {
    const { who } = await omar();
    const drafted = await runCommand("dimension.draft", EMAIL, who);
    expect(text(drafted)).toContain("pii: true");
    expect(text(drafted)).not.toContain("takes the pii flag off");
  });

  it("stays, with why, when dbt flags the column", async () => {
    const { repoDir, who } = await omar();
    const marts = join(repoDir, "transform", "models", "marts.yml");
    const flagged = (await readFile(marts, "utf8")).replace(
      "- { name: customer_email }",
      "- { name: customer_email, config: { meta: { pii: true } } }",
    );
    await writeFile(marts, flagged);
    const drafted = await runCommand("dimension.draft", { ...EMAIL, pii: false }, who);
    expect(drafted.ok).toBe(false);
    expect(text(drafted)).toBe(
      "dbt flags customer_email of fct_orders as customer details (pii: true), so orders.email stays flagged. Take the flag off with dbt.draft first.",
    );
  });

  it("is still set on a new dimension over a column another member flags, whatever the draft says", async () => {
    const { who } = await omar();
    const contact = { ...EMAIL, name: "contact", title: "Contact", pii: false };
    const drafted = await runCommand("dimension.draft", contact, who);
    expect(text(drafted)).toContain("pii: true");
  });
});
