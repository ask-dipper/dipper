// What keeps a pipe published (concept/connectors.md#a-published-pipe).
import { expect, it } from "bun:test";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { readClientYaml } from "../loads/current.ts";
import { clientRepo, contextIn } from "../test/client-repo.ts";
import { removePipe } from "./turn-off.ts";

const CUBE = { apiUrl: "http://127.0.0.1:1", secret: "test" };
const LISTED = "pipes:\n  helpdesk: {}\n";
const PUBLISHED = {
  "client.yaml": LISTED,
  "pipes/helpdesk.yaml": "description: Tickets\n",
  "transform/dbt_project.yml": "name: acme\n",
  "transform/models/staging/helpdesk/_helpdesk__sources.yml":
    "sources:\n  - name: helpdesk\n    schema: raw_helpdesk\n    tables:\n      - name: tickets\n",
};

async function published(more: Readonly<Record<string, string>>) {
  const repoDir = await clientRepo(true);
  for (const [file, text] of Object.entries({ ...PUBLISHED, ...more })) {
    await mkdir(dirname(join(repoDir, file)), { recursive: true });
    await writeFile(join(repoDir, file), text);
  }
  return contextIn(repoDir, "omar@acme.com", CUBE);
}

it.each([
  [
    "transform/snapshots/ticket_history.yml",
    "snapshots:\n  - name: ticket_history\n    relation: source('helpdesk', 'tickets')\n",
    "These dbt snapshots watch it: ticket_history.",
  ],
  [
    "transform/snapshots/tickets.sql",
    "{% snapshot tickets %}select * from {{ source('helpdesk', 'tickets') }}{% endsnapshot %}",
    "Legacy SQL snapshots read these tables in transform/snapshots/tickets.sql.",
  ],
])("keeps a pipe published while %s watches its raw table", async (file, text, why) => {
  const context = await published({ [file]: text });
  const refusal = await rejectionOf(removePipe(context, "helpdesk"));
  expect(refusal).toMatchObject({ code: "conflict" });
  expect(refusal.message).toContain(why);
  expect(await readClientYaml(context)).toBe(LISTED);
});
