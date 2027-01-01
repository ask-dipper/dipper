// The personal-data mark Dipper Connectors publishes on each staging column, in source.tables and in a
// snapshot that watches a staging table (concept/data-stack.md#snapshots).
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { describe, expect, it } from "bun:test";
import type { Context } from "../command.ts";
import { memoryDrafts } from "../drafts/store.ts";
import { runCommand } from "../registry.ts";
import { NO_SOURCES, setUp } from "../test/sources.ts";
import { matching } from "../test/matching.ts";
import { openDraftStores } from "./draft.ts";

const TABLE = "stg_shopify_customers__customers";

const column = (name: string, pii?: boolean) => ({
  name,
  type: "varchar",
  ...(pii === undefined ? {} : { pii }),
});

const MARKED = [column("customer_id", false), column("email", true), column("state", false)];
const UNMARKED = [column("customer_id"), column("email"), column("state")];

/** A developer of a client whose toolkit publishes the table with these columns. */
async function publishing(columns: readonly object[]): Promise<Context> {
  const { context, repoDir } = await setUp();
  const { sources } = context;
  if (sources === undefined) {
    throw new Error("setUp gives sources.");
  }
  const staging = {
    schema: "acme_staging",
    by_source: { shopify_customers: { [TABLE]: columns } },
  };
  await writeFile(sources.contract, JSON.stringify({ ...NO_SOURCES, staging }));
  await write(repoDir, "transform/dbt_project.yml", "name: acme\n");
  return { ...context, draftStores: openDraftStores(() => memoryDrafts()) };
}

async function write(repoDir: string, file: string, text: string): Promise<void> {
  await mkdir(dirname(join(repoDir, file)), { recursive: true });
  await writeFile(join(repoDir, file), text);
}

const described = (name: string, pii?: boolean) => ({
  name,
  description: `The ${name}.`,
  ...(pii === undefined ? {} : { pii }),
});

const drafting = async (context: Context, columns: readonly object[], watches?: object) =>
  runCommand(
    "dbt.draft",
    {
      kind: "dbt.snapshot",
      name: "customers_history",
      description: "Each version of a customer.",
      watches: watches ?? { ref: TABLE },
      key: "customer_id",
      checkCols: ["state"],
      columns,
    },
    context,
  );

/** What a drafted snapshot's YAML says of each named column's personal data. */
const marks = (pairs: Readonly<Record<string, boolean>>) => ({
  ok: true,
  result: {
    changes: false,
    files: [
      {
        text: matching(
          new RegExp(
            Object.entries(pairs)
              .map(([name, pii]) => `- name: ${name}\\n(?:(?!- name)[^])*pii: ${String(pii)}`)
              .join("[^]*"),
            "u",
          ),
        ),
      },
    ],
  },
});

const refused = (message: RegExp) => ({
  ok: false,
  error: { code: "invalid_input", message: matching(message) },
});

describe("source.tables", () => {
  const input = { source: "shopify_customers" };

  it("gives each column's published mark", async () => {
    expect(await runCommand("source.tables", input, await publishing(MARKED))).toMatchObject({
      ok: true,
      result: { sources: [{ tables: [{ columns: MARKED }] }] },
    });
  });

  it("says nothing of personal data where the toolkit doesn't", async () => {
    const answer = await runCommand("source.tables", input, await publishing(UNMARKED));
    expect(answer).toMatchObject({ ok: true });
    expect(JSON.stringify(answer)).not.toContain("pii");
  });
});

describe("a snapshot that watches a staging table", () => {
  it("takes the published marks, and lets the draft mark more", async () => {
    const context = await publishing(MARKED);
    expect(
      await drafting(context, [
        described("customer_id", true),
        described("email"),
        described("state"),
      ]),
    ).toMatchObject(marks({ customer_id: true, email: true, state: false }));
  });

  it("refuses a draft that unmarks a personal column, or leaves one out", async () => {
    const context = await publishing(MARKED);
    const others = [described("customer_id", false), described("state", false)];
    expect(await drafting(context, [...others, described("email", false)])).toMatchObject(
      refused(/marks these columns of ref\('stg_.+'\) as personal data: email\./u),
    );
    expect(await drafting(context, others)).toMatchObject(refused(/no description.+: email\./u));
  });

  it("keeps a published mark over the client's own source YAML", async () => {
    const context = await publishing(MARKED);
    const columns = ["customer_id", "email", "state"].map(
      (name) =>
        `          - { name: ${name}, description: A., config: { meta: { pii: false } } }\n`,
    );
    await write(
      context.repoDir,
      "transform/models/_staging.yml",
      `sources:\n  - name: staging\n    tables:\n      - name: ${TABLE}\n        columns:\n${columns.join("")}`,
    );
    const watches = { source: "staging", table: TABLE };
    expect(await drafting(context, [], watches)).toMatchObject(
      marks({ customer_id: false, email: true, state: false }),
    );
  });

  it("keeps the marks of a source declared under another name", async () => {
    const context = await publishing(MARKED);
    await write(
      context.repoDir,
      "transform/models/_staging.yml",
      `sources:\n  - name: staging\n    tables:\n      - name: customers\n        identifier: ${TABLE.toUpperCase()}\n`,
    );
    const others = [described("customer_id"), described("state")];
    const watches = { source: "staging", table: "customers" };
    expect(await drafting(context, [...others, described("email", false)], watches)).toMatchObject(
      refused(/as personal data: email\./u),
    );
    expect(await drafting(context, [...others, described("email")], watches)).toMatchObject(
      marks({ customer_id: false, state: false, email: true }),
    );
  });

  it("keeps a column the published snapshot marks as personal, unless the draft says otherwise", async () => {
    const context = await publishing(MARKED);
    const published = `snapshots:
  - name: customers_history
    relation: ref('${TABLE}')
    config: { unique_key: customer_id, strategy: check }
    columns:
      - { name: state, config: { meta: { pii: true } } }
`;
    await write(context.repoDir, "transform/snapshots/customers_history.yml", published);
    const others = [described("customer_id"), described("email")];
    const changed = (state: boolean) => {
      const { result } = marks({ customer_id: false, email: true, state });
      return { ok: true, result: { ...result, changes: true } };
    };
    expect(await drafting(context, [...others, described("state")])).toMatchObject(changed(true));
    expect(await drafting(context, [...others, described("state", false)])).toMatchObject(
      changed(false),
    );
  });

  it("asks for every decision where the toolkit publishes no mark", async () => {
    const context = await publishing(UNMARKED);
    const others = [described("customer_id", false), described("state", false)];
    expect(await drafting(context, [...others, described("email")])).toMatchObject(
      refused(/no pii decision: email\./u),
    );
    expect(await drafting(context, [...others, described("email", false)])).toMatchObject(
      marks({ customer_id: false, state: false, email: false }),
    );
  });

  it("asks for every decision where Dipper can't read the toolkit's contract", async () => {
    const context = await publishing(MARKED);
    const contract = context.sources?.contract ?? "";
    const published: unknown = JSON.parse(await readFile(contract, "utf8"));
    await writeFile(contract, JSON.stringify(Object.assign({}, published, { format: 2 })));
    const others = [described("customer_id", false), described("state", false)];
    expect(await drafting(context, [...others, described("email", false)])).toMatchObject(
      marks({ customer_id: false, state: false, email: false }),
    );
  });
});
