// cube.view.get, cube.view.edit, and their kind of the draft.* commands
// (concept/metrics.md#managing-cube-views), over a made-up client repo and a fake Cube.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { changesWhoSees } from "../auto-allow.ts";
import type { Context, Envelope } from "../command.ts";
import { git } from "../repo/git.ts";
import { commands, runCommand } from "../registry.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { authorIn, repoWithModel, resetCube } from "../test/metric-repo.ts";
import { logOf } from "./client-repo.ts";

const fake = fakeCube(resetCube);
const SETUP = ["-c", "user.name=Setup", "-c", "user.email=setup@acme.com"];
const FILE = "model/views/orders_overview.yml";
const KIND = { kind: "cube.view.edit", name: "orders_overview" };
const NAMED = { view: "orders_overview" };

/** A view a person wrote: a comment, a wildcard, and no mark of Dipper's. */
const VIEW = `# Written by hand, for the finance team.
views:
  - name: orders_overview
    title: Orders overview
    cubes:
      - join_path: orders
        includes: "*"
        excludes: [email]
    access_policy:
      - group: finance
        member_level: { includes: "*" }
`;

interface Member {
  name: string;
  kind: "measure" | "dimension";
}
const COUNT: Member = { name: "orders_overview.count", kind: "measure" };
const COGS: Member = { name: "orders_overview.cogs", kind: "measure" };
const EMAIL: Member = { name: "orders_overview.email", kind: "dimension" };

/** Omar, a developer, in a repo that holds these files, with the view's fields shown to finance. */
async function omar(files: Readonly<Record<string, string>> = { [FILE]: VIEW }) {
  const repoDir = await repoWithModel();
  for (const [file, text] of Object.entries(files)) {
    await mkdir(join(repoDir, file, ".."), { recursive: true });
    await writeFile(join(repoDir, file), text);
  }
  await git(repoDir, ["add", "."]);
  await git(repoDir, [...SETUP, "commit", "--quiet", "--message=Set up"]);
  fake.members.set("finance", [COUNT, COGS]);
  return { repoDir, who: authorIn(fake, "omar@acme.com", repoDir) };
}

/** What each group sees of the view in the model as drafted. */
function drafted(groups: Readonly<Record<string, Member[]>>): void {
  for (const [group, members] of Object.entries(groups)) {
    fake.draftMembers.set(group, members);
  }
}

type Edits = readonly (readonly [old: string, next: string])[];

const edit = async (who: Context, edits: Edits, version?: number): Promise<Envelope> =>
  runCommand(
    "cube.view.edit",
    {
      ...NAMED,
      edits: edits.map(([old, next]) => ({ old, new: next })),
      ...(version === undefined ? {} : { version }),
    },
    who,
  );

const text = (envelope: Envelope): string =>
  envelope.ok
    ? JSON.stringify(envelope.result)
    : `${envelope.error.code}: ${envelope.error.message}`;

const RETITLE: Edits = [["title: Orders overview\n", "title: Orders at a glance\n"]];

/** Cube answers each of the next queries with one row. */
function cubeAnswers(count: number): void {
  for (let index = 0; index < count; index += 1) {
    fake.replies.push({
      annotation: { measures: {}, dimensions: {}, timeDimensions: {} },
      data: [{}],
    });
  }
}

describe("cube.view.get and cube.view.edit", () => {
  it("are for developers and never Claude or ChatGPT", async () => {
    const { repoDir } = await omar();
    const li = authorIn(fake, "li@acme.com", repoDir);
    for (const [name, input] of [
      ["cube.view.get", NAMED],
      ["cube.view.edit", { ...NAMED, edits: [{ old: "a", new: "b" }] }],
      ["draft.preview", KIND],
    ] as const) {
      expect(await runCommand(name, input, li)).toMatchObject({
        ok: false,
        error: { code: "forbidden" },
      });
    }
    const made = commands.filter(({ name }) => /^cube\.view\.(get|edit)$/.test(name));
    // Only an MCP connection on the developer profile is offered them.
    expect(made.map(({ mcp }) => mcp)).toEqual(["developer", "developer"]);
  });

  it("read a view written by hand, which cube.view.draft sends here", async () => {
    const { who } = await omar();
    expect(await runCommand("cube.view.get", NAMED, who)).toEqual({
      ok: true,
      result: { view: "orders_overview", file: FILE, text: VIEW, managed: false },
    });
    const replaced = await runCommand(
      "cube.view.draft",
      {
        name: "orders_overview",
        title: "Orders",
        description: "Orders.",
        groups: ["finance"],
        paths: [{ path: "orders", fields: [{ name: "count" }] }],
      },
      who,
    );
    expect(text(replaced)).toContain("conflict");
    expect(text(replaced)).toContain("cube.view.edit");
    expect(text(await runCommand("cube.view.get", { view: "nothing" }, who))).toContain(
      "not_found: No YAML file in model defines a view named nothing. The views are: orders_overview.",
    );
  });

  it("draft, preview, and publish a change, and keep the rest of the file", async () => {
    const { repoDir, who } = await omar();
    expect(await edit(who, RETITLE)).toEqual({
      ok: true,
      result: {
        name: "orders_overview",
        file: FILE,
        changes: ["Changes the view's own title."],
        uses: [],
        warnings: [],
        version: 1,
      },
    });
    expect(await readFile(join(repoDir, FILE), "utf8")).toBe(VIEW);
    expect(await runCommand("cube.view.get", NAMED, who)).toMatchObject({
      result: { draft: { version: 1, text: VIEW.replace(...(RETITLE[0] ?? ["", ""])) } },
    });
    expect(text(await edit(who, RETITLE))).toContain(
      "conflict: The draft of orders_overview is at",
    );
    cubeAnswers(2);
    expect(await runCommand("draft.preview", KIND, who)).toMatchObject({
      ok: true,
      result: { changes: ["Changes the view's own title."], version: 1 },
    });
    // Each measure of the changed view was run alone.
    expect(fake.queries).toMatchObject([
      { measures: [COUNT.name], limit: 1 },
      { measures: [COGS.name], limit: 1 },
    ]);
    cubeAnswers(2);
    expect(await runCommand("draft.publish", { ...KIND, version: 1 }, who)).toMatchObject({
      ok: true,
      result: { file: FILE },
    });
    const written = await readFile(join(repoDir, FILE), "utf8");
    expect(written).toBe(VIEW.replace("Orders overview", "Orders at a glance"));
    expect((await logOf(repoDir))[0]).toBe('omar@acme.com: Edit Cube view "orders_overview"');
    expect(text(await runCommand("draft.get", KIND, who))).toContain("not_found");
  });

  it("say which fields the view gains and which groups would see more", async () => {
    const { who } = await omar();
    drafted({ finance: [COUNT, COGS, EMAIL], marketing: [COUNT] });
    const saved = await edit(who, [["        excludes: [email]\n", ""]]);
    expect(saved).toMatchObject({
      ok: true,
      result: {
        changes: ["Adds the field email.", "Changes the view's own cubes."],
        warnings: [
          expect.stringMatching(
            /^Changes who can see orders_overview: finance gains email; marketing gains count\. A view doesn't take its source cubes' restrictions/,
          ),
        ],
      },
    });
    cubeAnswers(3);
    await runCommand("draft.preview", KIND, who);
    // A dimension is run with a measure, so Cube crosses the join that reaches it.
    expect(fake.queries.at(-1)).toMatchObject({
      measures: [COUNT.name],
      dimensions: [EMAIL.name],
      limit: 1,
    });
  });

  it("refuse to drop a field something uses, and leave the draft as it was", async () => {
    const app = `id: costs\ntitle: Costs\nowner: li@acme.com\naccess: { visibility: restricted, groups: [finance] }\ndatasets:\n  totals: { measures: [orders_overview.cogs] }\nlayout: []\n`;
    const { who } = await omar({ [FILE]: VIEW, "apps/costs/app.yaml": app });
    await edit(who, RETITLE);
    drafted({ finance: [COUNT] });
    const refused = await edit(who, [["excludes: [email]", "excludes: [email, cogs]"]], 1);
    expect(text(refused)).toContain(
      "conflict: orders_overview.cogs can't be removed: it is used by the app costs.",
    );
    expect(await runCommand("draft.get", KIND, who)).toMatchObject({
      result: { version: 1 },
    });
  });

  it("refuse a draft of a file that changed, a cube's change, Jinja, and no change", async () => {
    const mixed = `${VIEW}cubes:\n  - name: extra\n    sql_table: lake.marts.extra\n`;
    const { repoDir, who } = await omar({ [FILE]: mixed });
    expect(text(await edit(who, [["lake.marts.extra", "lake.marts.other"]]))).toContain(
      "invalid_input: The draft changes a cube in model/views/orders_overview.yml. Change a cube with cube.edit",
    );
    expect(text(await edit(who, [["Orders overview", "{{ title }}"]]))).toContain("uses Jinja");
    expect(text(await edit(who, [["Orders overview", "Orders overview"]]))).toContain(
      "changes nothing",
    );
    await edit(who, RETITLE);
    await writeFile(join(repoDir, FILE), mixed.replace("finance team", "whole team"));
    expect(text(await runCommand("draft.preview", KIND, who))).toContain(
      "conflict: model/views/orders_overview.yml changed after the draft of orders_overview started",
    );
  });

  it("always ask the person before a publish, since it can change who sees a field", () => {
    expect(changesWhoSees("draft.publish", KIND)).toBe(true);
  });
});

describe("cube.view.remove", () => {
  it("removes a view written by hand that has its file to itself", async () => {
    const { repoDir, who } = await omar();
    fake.members.set("finance", []);
    expect(await runCommand("cube.view.remove", NAMED, who)).toEqual({
      ok: true,
      result: { name: "orders_overview", file: FILE },
    });
    expect(await rejectionOf(readFile(join(repoDir, FILE), "utf8"))).toBeInstanceOf(Error);
    expect((await logOf(repoDir))[0]).toBe('omar@acme.com: Remove Cube view "Orders overview"');
  });

  it("sends a view that shares its file to cube.view.edit", async () => {
    const second =
      "  - name: other\n    cubes:\n      - join_path: orders\n        includes: [count]\n";
    const { who } = await omar({ [FILE]: `${VIEW}${second}` });
    expect(text(await runCommand("cube.view.remove", NAMED, who))).toContain(
      "conflict: model/views/orders_overview.yml holds more than the view orders_overview",
    );
  });
});
