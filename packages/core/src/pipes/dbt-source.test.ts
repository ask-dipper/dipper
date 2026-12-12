// The dbt source publishing writes for a pipe's raw tables.
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "bun:test";
import { parse } from "yaml";
import { CommandError } from "../errors.ts";
import {
  selectDeclaredTables,
  sourceFile,
  sourceText,
  upsertDeclaredText,
  type DeclaredSource,
  type DeclaredTable,
} from "./dbt-source.ts";

const DRAFT = { pipe: "helpdesk", description: "Support tickets from the helpdesk." };
const TABLES = [
  {
    name: "tickets",
    rows: 250,
    columns: { id: "bigint", requester_email: "text", opened_at: "timestamp", extra: "complex" },
    sample: [],
  },
  { name: "tickets__tags", rows: 3, columns: { value: "text" }, sample: [] },
];
const PII = { tickets: ["requester_email"], tickets__tags: [] };

const refusal = (pii: Record<string, string[]>): string => {
  try {
    sourceText(DRAFT, TABLES, pii);
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  return "";
};

describe("sourceText", () => {
  it("declares each table the check loaded, each column with a type and a pii decision", () => {
    expect(parse(sourceText(DRAFT, TABLES, PII))).toEqual({
      version: 2,
      sources: [
        {
          name: "helpdesk",
          description: "Support tickets from the helpdesk.",
          schema: "raw_helpdesk",
          tables: [
            {
              name: "tickets",
              description: "The tickets table the pipe loads.",
              columns: [
                { name: "id", data_type: "bigint", config: { meta: { pii: false } } },
                { name: "requester_email", data_type: "varchar", config: { meta: { pii: true } } },
                {
                  name: "opened_at",
                  data_type: "timestamp with time zone",
                  config: { meta: { pii: false } },
                },
                { name: "extra", data_type: "varchar", config: { meta: { pii: false } } },
              ],
            },
            {
              name: "tickets__tags",
              description: "The tickets__tags table the pipe loads.",
              columns: [{ name: "value", data_type: "varchar", config: { meta: { pii: false } } }],
            },
          ],
        },
      ],
    });
  });

  it("refuses decisions that skip a table", () => {
    expect(refusal({ tickets: [] })).toContain("tickets__tags too");
  });

  it("refuses a table or a column the check didn't load", () => {
    expect(refusal({ ...PII, users: [] })).toContain("no table named users");
    expect(refusal({ ...PII, tickets: ["email"] })).toContain("tickets has no column named email");
  });
});

describe("sourceFile", () => {
  it("is in the staging folder of the client's dbt project", async () => {
    const repoDir = await mkdtemp(join(tmpdir(), "dipper-pipe-source-"));
    await mkdir(join(repoDir, "transform"));
    await writeFile(join(repoDir, "transform/dbt_project.yml"), "name: acme\n");
    expect(await sourceFile(repoDir, "helpdesk")).toBe(
      "transform/models/staging/helpdesk/_helpdesk__sources.yml",
    );
  });

  it("is nothing for a client repo with no dbt project", async () => {
    expect(await sourceFile(await mkdtemp(join(tmpdir(), "dipper-pipe-source-")), "x")).toBe(
      undefined,
    );
  });
});

const AVAILABLE: readonly DeclaredTable[] = [
  { name: "catalog_items", columns: { sku: "varchar", contact_email: "varchar" } },
  { name: "daily_targets", columns: { day: "date", target_revenue: "double" } },
  { name: "promo_dates", columns: { day: "date", promo_name: "varchar" } },
];

const SOURCE: DeclaredSource = {
  name: "planning",
  description: "The raw tables in raw_planning.",
  schema: "raw_planning",
  by: { subject: "dataset", verb: "holds" },
  loads: "load writes",
  comment: " The raw tables in raw_planning, written by Dipper's source.declare.",
};

describe("selectDeclaredTables", () => {
  it("returns only the requested tables in available order", () => {
    const selected = selectDeclaredTables(SOURCE.by, AVAILABLE, {
      promo_dates: [],
      catalog_items: ["contact_email"],
    });
    expect(selected.map((table) => table.name)).toEqual(["catalog_items", "promo_dates"]);
  });

  it("refuses empty pii, unknown tables, and unknown columns", () => {
    const failureOf = (pii: Record<string, string[]>): string => {
      try {
        selectDeclaredTables(SOURCE.by, AVAILABLE, pii);
      } catch (error) {
        return error instanceof CommandError ? error.message : "";
      }
      return "";
    };
    const expectError = (pii: Record<string, string[]>, expected: string) => {
      expect(() => selectDeclaredTables(SOURCE.by, AVAILABLE, pii)).toThrow(CommandError);
      expect(failureOf(pii)).toBe(expected);
    };
    expectError(
      {},
      "Name at least one table in pii, with an empty list where no column holds personal data. The dataset holds catalog_items, daily_targets, promo_dates.",
    );
    expectError(
      { ghost: [] },
      "The dataset holds no table named ghost. It holds catalog_items, daily_targets, promo_dates.",
    );
    expectError(
      { catalog_items: ["phone"] },
      "catalog_items has no column named phone. Its columns are sku, contact_email.",
    );
  });
});

describe("upsertDeclaredText", () => {
  const file = "transform/models/staging/planning/_planning__sources.yml";
  const keepAll = () => true;
  const [CATALOG, TARGETS, PROMO] = AVAILABLE;
  if (CATALOG === undefined || TARGETS === undefined || PROMO === undefined) {
    throw new Error("Missing test fixture table");
  }

  it("writes a fresh sources file with only the selected tables when before is undefined", () => {
    const written = upsertDeclaredText(undefined, SOURCE, [CATALOG], {
      pii: { catalog_items: ["contact_email"] },
      keep: keepAll,
      file,
    });
    expect(written).toContain(
      "# The raw tables in raw_planning, written by Dipper's source.declare.",
    );
    expect(parse(written)).toEqual({
      version: 2,
      sources: [
        {
          name: "planning",
          description: "The raw tables in raw_planning.",
          schema: "raw_planning",
          tables: [
            {
              name: "catalog_items",
              description: "The catalog_items table the load writes.",
              columns: [
                { name: "sku", data_type: "varchar", config: { meta: { pii: false } } },
                { name: "contact_email", data_type: "varchar", config: { meta: { pii: true } } },
              ],
            },
          ],
        },
      ],
    });
  });

  it("preserves untouched tables, replaces updated tables in place, appends new ones, and drops unlisted ones", () => {
    const before = [
      "# Hand-kept note",
      "version: 2",
      "sources:",
      "  - name: planning",
      "    description: Existing description.",
      "    schema: raw_planning",
      "    tables:",
      "      # Keep this comment",
      "      - name: catalog_items",
      "        description: Custom catalog description.",
      "        columns:",
      "          - name: sku",
      "            data_type: varchar",
      "            config:",
      "              meta:",
      "                pii: false",
      "          - name: contact_email",
      "            data_type: varchar",
      "            config:",
      "              meta:",
      "                pii: true",
      "      - name: daily_targets",
      "        description: Old targets.",
      "        columns:",
      "          - name: day",
      "            data_type: date",
      "            config:",
      "              meta:",
      "                pii: false",
      "      - name: retired_tab",
      "        description: Removed from client.yaml.",
      "        columns:",
      "          - name: code",
      "            data_type: varchar",
      "            config:",
      "              meta:",
      "                pii: false",
      "",
    ].join("\n");

    const updatedTargets: DeclaredTable = {
      name: "Daily_Targets",
      columns: { day: "date", target_revenue: "double", notes: "varchar" },
    };
    const merged = upsertDeclaredText(before, SOURCE, [updatedTargets, PROMO], {
      pii: { Daily_Targets: ["notes"], promo_dates: [] },
      keep: (name) => name !== "retired_tab",
      file,
    });

    expect(merged).toContain("# Hand-kept note");
    expect(merged).toContain("# Keep this comment");
    expect(merged).toContain("description: Custom catalog description.");
    expect(parse(merged)).toEqual({
      version: 2,
      sources: [
        {
          name: "planning",
          description: "Existing description.",
          schema: "raw_planning",
          tables: [
            {
              name: "catalog_items",
              description: "Custom catalog description.",
              columns: [
                { name: "sku", data_type: "varchar", config: { meta: { pii: false } } },
                { name: "contact_email", data_type: "varchar", config: { meta: { pii: true } } },
              ],
            },
            {
              name: "Daily_Targets",
              description: "The Daily_Targets table the load writes.",
              columns: [
                { name: "day", data_type: "date", config: { meta: { pii: false } } },
                { name: "target_revenue", data_type: "double", config: { meta: { pii: false } } },
                { name: "notes", data_type: "varchar", config: { meta: { pii: true } } },
              ],
            },
            {
              name: "promo_dates",
              description: "The promo_dates table the load writes.",
              columns: [
                { name: "day", data_type: "date", config: { meta: { pii: false } } },
                { name: "promo_name", data_type: "varchar", config: { meta: { pii: false } } },
              ],
            },
          ],
        },
      ],
    });
  });

  it("refuses malformed YAML, missing sources list, or non-sequence tables entry", () => {
    const expectInvalid = (before: string) => {
      expect(() =>
        upsertDeclaredText(before, SOURCE, [TARGETS], {
          pii: { daily_targets: [] },
          keep: keepAll,
          file,
        }),
      ).toThrow(CommandError);
    };
    expectInvalid("version: 2\nsources: [\n");
    expectInvalid("version: 2\n");
    expectInvalid(
      "version: 2\nsources:\n  - name: planning\n    schema: raw_planning\n    tables: nope\n",
    );
  });
});
