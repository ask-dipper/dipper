// What Dipper says uses a metric, to someone who can't open all of it, and what a rename reaches
// outside the repo (concept/metrics.md#changing-or-removing-one, #renaming-one).
import { beforeEach, describe, expect, it } from "bun:test";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { withAlertRuns } from "./alerts/history.ts";
import { memoryAlerts } from "./alerts/store.ts";
import type { Alert } from "./alerts/schema.ts";
import { memoryAppDrafts } from "./apps/drafts/draft.ts";
import type { Context } from "./command.ts";
import type { Envelope } from "./calls/command.ts";
import { changeLibrary } from "./library/db.ts";
import { onlyMe } from "./library/share-schema.ts";
import { memoryBrandContext } from "./brand-context.ts";
import { modelUses, refuseUsedJoin, renameInStores } from "./model-uses.ts";
import { readModel } from "./model/model.ts";
import { runCommand } from "./registry.ts";
import { withRuns } from "./routines/history.ts";
import type { StoredRoutine } from "./routines/schema.ts";
import { memoryRoutines, type RoutineStore } from "./routines/store.ts";
import { memoryWork } from "./kernel/store.ts";
import type { PersonalSkill } from "./skills/personal-schema.ts";
import { personalSkills } from "./skills/personal.ts";
import { commitAll, SALES } from "./test/client-repo.ts";
import { cubeReply, fakeCube } from "./test/fake-cube.ts";
import { authorIn, repoWithModel, resetCube } from "./test/metric-repo.ts";

const fake = fakeCube(resetCube);

const MAYA = "maya@acme.com";
const MADE = "2026-11-10T09:00:00.000Z";

/** An app only its owner and admins see. */
const HIDDEN_APP = SALES.replace("id: sales", "id: hidden-app")
  .replace("li@acme.com", MAYA)
  .replace("[finance]", "[owners]");

const ALERT: Alert = {
  id: "low",
  owner: MAYA,
  name: "Secret low orders",
  query: { measures: ["orders.count"] },
  sql: "SELECT count < 1 AS triggered FROM data",
  note: null,
  schedule: "0 9 * * *",
  channel: "inbox",
  options: {},
  app: null,
  state: "active",
  pausedReason: null,
  createdAt: MADE,
  updatedAt: MADE,
  lastRun: null,
};

const ROUTINE: StoredRoutine = {
  id: "watch",
  owner: MAYA,
  name: "Secret watch",
  kind: "recurring",
  schedule: "0 9 * * *",
  runAt: null,
  prompt: "Say why orders.count moved, not orders.count_2.",
  skill: null,
  skillInputs: { metric: "orders.count" },
  delivery: "always",
  conversation: null,
  grants: [],
  state: "active",
  pausedReason: null,
  createdAt: MADE,
  updatedAt: MADE,
};

const SKILL: PersonalSkill = {
  id: "skill:secret-1",
  name: "secret-1",
  title: "Secret method",
  description: "Looks at orders.count.",
  instructions: "Read orders.count.",
  intendedAudience: "Me",
  owner: MAYA,
  audience: onlyMe(),
  inputs: [],
  enabled: false,
  version: 1,
};

let repoDir: string;
let omar: Context;
let routines: RoutineStore;

beforeEach(async () => {
  repoDir = await repoWithModel();
  const files = {
    "apps/hidden-app/app.yaml": HIDDEN_APP,
    "apps/hidden-app/functions/a.py": '"""orders.count"""\n',
    "apps/broken/app.yaml": "title: [orders.count\n",
    "hubs/hidden-hub.yaml": "id: hidden-hub\ntitle: orders.count\napps: [hidden-app]\n",
    "skills/hidden-skill/SKILL.md":
      "---\nname: hidden-skill\ndescription: Orders.\naccess: { groups: [owners] }\n---\n\n1. Read orders.count.\n",
  };
  // Omar holds none of these groups.
  for (const [file, text] of Object.entries(files)) {
    await mkdir(dirname(join(repoDir, file)), { recursive: true });
    await writeFile(join(repoDir, file), text);
  }
  await commitAll(repoDir, "Add hidden things");
  routines = withRuns(memoryRoutines(), memoryWork());
  omar = {
    ...authorIn(fake, "omar@acme.com", repoDir),
    drafts: memoryAppDrafts(),
    alerts: withAlertRuns(memoryAlerts(), memoryWork()),
    routines,
    libraryDir: await mkdtemp(join(tmpdir(), "library-")),
  };
  await omar.alerts?.create(ALERT);
  await omar.alerts?.create({ ...ALERT, id: "low-2" });
  await routines.create(ROUTINE);
  await routines.create({ ...ROUTINE, id: "over", state: "completed" });
  changeLibrary(omar, (db) => {
    personalSkills.put(db, SKILL.id, SKILL);
  });
});

const HIDDEN = [
  "one app you can't open",
  "one hub you can't open",
  "one skill you can't open",
  "2 alerts you can't open",
  "one routine you can't open",
];

const uses = async (context: Context, name = "orders.count"): Promise<string[]> =>
  modelUses(context, await readModel(repoDir)).member(name);

async function rename(): Promise<Envelope> {
  fake.draftMembers.set("everyone", [{ name: "orders.placed_count", kind: "measure" }]);
  fake.replies.push(cubeReply([{ "orders.placed_count": 5 }]));
  return runCommand(
    "model.rename",
    { kind: "metric", name: "orders.count", to: "placed_count" },
    omar,
  );
}

describe("what uses a metric", () => {
  it("counts what the person can't open, and names an app whose file has problems", async () => {
    const found = await uses(omar);
    expect(found).toContain("the app broken");
    expect(found.filter((each) => each.includes("you can't open"))).toEqual(HIDDEN);
    expect(JSON.stringify(found)).not.toMatch(/hidden|secret|maya/i);
  });

  it("checks removed and changed members against one set of uses per edit", async () => {
    let reads = 0;
    const who = {
      ...omar,
      routines: {
        ...routines,
        list: async () => {
          reads += 1;
          return routines.list();
        },
      },
    };
    const edits = [
      { old: "name: email", new: "name: address" },
      { old: "title: Orders", new: "title: Placed" },
      { old: "sql: cost", new: "sql: cost * 2" },
    ];
    const edited = await runCommand("cube.edit", { cube: "orders", edits }, who);
    expect(edited).toMatchObject({ ok: true, result: { version: 1 } });
    expect(JSON.stringify(edited)).toContain("one routine you can't open");
    expect(JSON.stringify(edited)).not.toMatch(/hidden-|secret|maya/i);
    expect(reads).toBe(1);

    await routines.create({ ...ROUTINE, id: "new", prompt: "Look at orders.email." });
    const again = await runCommand(
      "cube.edit",
      {
        cube: "orders",
        version: 1,
        edits: [{ old: "title: Placed", new: "title: Placed orders" }],
      },
      who,
    );
    expect(again).toMatchObject({ ok: false, error: { code: "conflict" } });
    expect(JSON.stringify(again)).toContain("orders.email");
    expect(JSON.stringify(again)).toContain("one routine you can't open");
    expect(reads).toBe(2);
  });

  it("names it all to an admin", async () => {
    const { email, role, groups } = omar.person;
    const person = { email, role, groups, support: false, admin: true } as const;
    const found = await uses({ ...omar, person });
    expect(found).toContain("the app hidden-app");
    expect(found).toContain(`${MAYA}'s routine "Secret watch"`);
    expect(found.filter((each) => each.includes("Secret low orders"))).toHaveLength(2);
  });

  it("finds a routine by the personal skill it runs, and never the skill itself", async () => {
    await routines.create({
      ...ROUTINE,
      id: "by-skill",
      prompt: null,
      skillInputs: {},
      skill: SKILL.name,
    });
    const found = await uses(omar);
    expect(found).toContain("2 routines you can't open");
    expect(JSON.stringify(found)).not.toContain("personal skill");
  });

  it("finds and renames it in a routine's task", async () => {
    const task = {
      name: "function:builtins.stats.trend",
      input: { tables: { data: { query: { measures: ["orders.count"] } } } },
    };
    await routines.create({ ...ROUTINE, id: "plain", prompt: null, skillInputs: {}, task });
    expect(await uses(omar)).toContain("2 routines you can't open");
    await rename();
    expect(await uses(omar)).toEqual([]);
    expect((await routines.get("plain"))?.task).toEqual({
      ...task,
      input: { tables: { data: { query: { measures: ["orders.placed_count"] } } } },
    });
  });

  it("still refuses a removal for something hidden", async () => {
    expect(
      await runCommand("draft.publish", { kind: "metric", name: "orders.count" }, omar),
    ).toMatchObject({ ok: false });
    const removed = await runCommand("cube.remove", { cube: "orders" }, omar);
    expect(removed).toMatchObject({ ok: false });
    expect(JSON.stringify(removed)).toContain("2 alerts you can't open");
    expect(JSON.stringify(removed)).not.toMatch(/hidden-|secret|maya/i);
  });
});

it("counts a hidden alert that groups by time and filters on the other side of a join", async () => {
  await omar.alerts?.create({
    ...ALERT,
    id: "days",
    query: {
      timeDimensions: [{ dimension: "orders.ordered_at", granularity: "day" }],
      filters: [{ member: "customers.country", operator: "equals", values: ["CA"] }],
    },
  });
  const refusal = await refuseUsedJoin(omar, [], "orders", "customers").catch(
    (error: unknown) => error,
  );
  expect(refusal).toHaveProperty("code", "conflict");
  expect(refusal).toHaveProperty("message", expect.stringContaining("one alert you can't open"));
});

describe("a rename", () => {
  it("reaches what is hidden, and only counts it", async () => {
    const renamed = await rename();
    expect(renamed).toMatchObject({ ok: true });
    expect(JSON.stringify(renamed)).not.toMatch(/hidden-|secret|maya/i);
    expect(JSON.stringify(renamed)).toContain("one personal skill you can't open");
    expect(await uses(omar)).toEqual([]);
    expect(await routines.get("watch")).toMatchObject({
      prompt: "Say why orders.placed_count moved, not orders.count_2.",
      skillInputs: { metric: "orders.placed_count" },
    });
    expect(personalSkills.find(omar, SKILL.id)).toMatchObject({
      version: 2,
      description: "Looks at orders.placed_count.",
      instructions: "Read orders.placed_count.",
    });
  });

  it("reaches the brand context", async () => {
    omar = { ...omar, brandContext: memoryBrandContext("Growth means orders.count.") };
    expect(await uses(omar)).toContain("the brand context");
    expect(JSON.stringify(await rename())).toContain("the brand context");
    expect(await omar.brandContext?.latest()).toMatchObject({
      version: 2,
      text: "Growth means orders.placed_count.",
      by: "omar@acme.com",
    });
  });

  it("leaves a run due before it to start, for a routine and an alert", async () => {
    await rename();
    expect(await routines.get("watch")).toMatchObject({ updatedAt: MADE });
    expect(await omar.alerts?.get("low")).toMatchObject({
      updatedAt: MADE,
      query: { measures: ["orders.placed_count"] },
    });
  });

  it("renames text an owner saved meanwhile, and says when it couldn't", async () => {
    let edits = 1;
    const busy = (times: number): RoutineStore => ({
      ...routines,
      setText: async (id, text, previous) => {
        if (edits <= times) {
          const prompt = `Edit ${String(edits)} of orders.count.`;
          edits += 1;
          await routines.setText(id, { ...previous, prompt }, previous);
        }
        return routines.setText(id, text, previous);
      },
    });
    omar = { ...omar, routines: busy(1) };
    await rename();
    expect(await routines.get("watch")).toMatchObject({ prompt: "Edit 1 of orders.placed_count." });
    omar = { ...omar, routines: { ...routines, setText: async () => Promise.resolve(false) } };
    const swap = (text: string): string => text.replaceAll("orders.placed_count", "orders.n");
    expect(
      await renameInStores(omar, { swap, swapSql: (sql) => sql, metrics: [], files: [] }),
    ).toContain("one routine you can't open, which still has the old name");
  });
});
