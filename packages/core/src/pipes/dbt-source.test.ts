// The dbt source publishing writes for a pipe's raw tables.
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { sourceFile, sourceText } from "./dbt-source.ts";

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
