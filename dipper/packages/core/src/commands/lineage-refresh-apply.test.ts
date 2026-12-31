// lineage.refresh.apply on a synthetic stack: it saves what was reviewed and nothing else, checks the
// running stack took it, and leaves everything as it was when it can't.
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "bun:test";
import { Value } from "typebox/value";
import { tempFolder } from "../../../../scripts/test/temp-folder.ts";
import type { Context } from "../command.ts";
import { RefreshApplied, RefreshPreview, type RefreshRule } from "../lineage/refresh-schema.ts";
import { runCommand } from "../registry.ts";
import { git } from "../repo/git.ts";
import { buildRun, reportWith } from "../test/build-runs.ts";
import { commitAll, logOf } from "../test/client-repo.ts";
import { fakeCube } from "../test/fake-cube.ts";
import {
  CLIENT,
  liveStack,
  LOADS,
  TOUCHPOINTS,
  writeRefreshRepo,
  type RefreshStack,
} from "../test/refresh-stack.ts";

const fake = fakeCube();
const START = "setup@acme.com: Start";
const MODEL = "fct_attribution";
const RULE: RefreshRule = { after: ["touchpoints_load"] };
let repoDir: string;

async function repoWith(rules = ""): Promise<string> {
  const dir = await writeRefreshRepo(await tempFolder(), {
    "client.yaml": CLIENT.replace("sources:", `${rules}sources:`),
  });
  await git(dir, ["init", "-q", "-b", "main"]);
  await commitAll(dir, "Start");
  return dir;
}

beforeEach(async () => {
  repoDir = await repoWith();
});

const yaml = async (): Promise<string> => readFile(join(repoDir, "client.yaml"), "utf8");
const live = async (stack: RefreshStack = {}) => liveStack(fake, repoDir, stack);

async function versionOf(context: Context, rule: RefreshRule, model = MODEL): Promise<string> {
  const answer = await runCommand("lineage.refresh.preview", { model, rule }, context);
  return answer.ok ? Value.Parse(RefreshPreview, answer.result).version : answer.error.message;
}

interface Saved {
  readonly rule: RefreshRule;
  readonly version?: string;
  readonly model?: string;
}

/** What was saved, or why not, as "code: message". */
async function save(context: Context, { rule, version, model = MODEL }: Saved) {
  const seen = version ?? (await versionOf(context, rule, model));
  const input = { model, rule, version: seen };
  const answer = await runCommand("lineage.refresh.apply", input, context);
  return answer.ok
    ? Value.Parse(RefreshApplied, answer.result)
    : `${answer.error.code}: ${answer.error.message}`;
}

describe("lineage.refresh.apply", () => {
  it("saves one rule in one commit, has the stack take it, and starts nothing", async () => {
    const before = await yaml();
    const stack = await live();

    expect(await save(stack.context, { rule: RULE })).toMatchObject({
      node: "model:fct_attribution",
      changed: true,
      before: "Automatic, after any load it reads",
      after: "After Touchpoints succeeds",
      next: ["2026-11-19T09:00:00.000Z", expect.any(String), expect.any(String)],
    });

    expect(await yaml()).toBe(
      before.replace(
        "sources:",
        "  model_refresh:\n    fct_attribution:\n      after:\n        - touchpoints_load\nsources:",
      ),
    );
    expect(await logOf(repoDir)).toEqual([
      "omar@acme.com: Refresh fct_attribution: After Touchpoints succeeds",
      START,
    ]);
    expect(stack.reloads).toBe(1);
    expect(await stack.context.dagster?.heldRules()).toEqual({
      fct_attribution: { after: ["touchpoints_load"] },
    });
  });

  it.each(["\n", "\r\n"])("changes no other character of client.yaml", async (newline) => {
    const text = [
      "warehouse:   { type: ducklake,  threads: 010 }  # odd spacing",
      "account: 00123",
      "dbt:",
      "  build_after_loads: true",
      "",
      "# The sources.",
      "sources:",
      "    orders: { code: 0x1F, on: yes }",
      "    note: >-",
      "        a long",
      "        line",
      "",
    ].join(newline);
    await writeFile(join(repoDir, "client.yaml"), text);
    await commitAll(repoDir, "Odd");
    const { context } = await live();

    expect(await save(context, { rule: RULE })).toMatchObject({ changed: true });
    const rule = ["  model_refresh:", "    fct_attribution:", "      after:"];
    expect(await yaml()).toBe(
      text.replace(
        `true${newline}`,
        `${["true", ...rule, "        - touchpoints_load"].join(newline)}${newline}`,
      ),
    );
    expect(await save(context, { rule: {} })).toMatchObject({ changed: true });
    expect(await yaml()).toBe(text);
  });

  it("says the whole rule, its limit included", async () => {
    const { context } = await live();
    expect(await save(context, { rule: { ...RULE, maxAgeHours: 48 } })).toMatchObject({
      after: "After Touchpoints succeeds, with data at most 48 hours old",
    });
  });

  it("returns the model to Automatic and leaves the file as it was before the rule", async () => {
    const before = await yaml();
    const { context } = await live();
    await save(context, { rule: RULE });

    expect(await save(context, { rule: {} })).toMatchObject({
      changed: true,
      before: "After Touchpoints succeeds",
      after: "Automatic, after any load it reads",
    });
    expect(await yaml()).toBe(before);
    expect(await context.dagster?.heldRules()).toEqual({});
  });

  it.each(["refuses", "ignores"] as const)(
    "puts client.yaml back when the stack %s it",
    async (next) => {
      const before = await yaml();
      const stack = await live();
      stack.next = next;

      const said = await save(stack.context, { rule: RULE });
      expect(said).toMatch(/^upstream: The rule for fct_attribution isn't in use/u);
      expect(said).toContain("Dagster reloaded the restored configuration.");
      expect(await yaml()).toBe(before);
      expect(stack.reloads).toBe(2);
      expect(await stack.context.dagster?.heldRules()).toEqual({});
    },
  );

  it("refuses a preview that anything has outdated since, and writes nothing", async () => {
    const { context } = await live();
    const version = await versionOf(context, RULE);
    const moved = {
      ...TOUCHPOINTS,
      schedules: TOUCHPOINTS.schedules.map((each) => ({ ...each, cron: "0 9 * * *" })),
    };
    const later = await live({ loads: LOADS.with(LOADS.indexOf(TOUCHPOINTS), moved) });

    expect(await save(later.context, { rule: RULE, version })).toMatch(/^conflict: /u);
    expect(await save(context, { rule: { at: "06:00" }, version })).toMatch(/^conflict: /u);
    expect(later.reloads).toBe(0);
    expect(await logOf(repoDir)).toEqual([START]);
  });

  it("refuses a rule that the preview blocks", async () => {
    const stack = await live();
    const rule = { after: ["stock_load"] };

    expect(await save(stack.context, { rule })).toMatch(/^invalid_input: .*reads nothing/u);
    expect(stack.reloads).toBe(0);
  });

  it("is refused to anyone but a developer", async () => {
    const version = await versionOf((await live()).context, RULE);
    const stack = await live({ email: "li@acme.com" });

    expect(await save(stack.context, { rule: RULE, version })).toMatch(/^forbidden/u);
    expect(await logOf(repoDir)).toEqual([START]);
  });

  it("goes by the newest build that got to look, past one that failed before dbt ran", async () => {
    const reports = [{ scope: "not_started" }, { cannot_wait: null }];
    const runs = reports.map((more, place) =>
      buildRun(`run-${String(place)}`, { report: reportWith(more) }),
    );
    const { context } = await live({ builds: { runs, truncated: false } });
    expect(await save(context, { rule: RULE })).toMatchObject({ changed: true });
  });

  const said = (more: Parameters<typeof reportWith>[0]): RefreshStack => ({
    builds: { runs: [buildRun("a", { report: reportWith(more) })], truncated: false },
  });
  it.each<[string, RefreshStack, RegExp]>([
    ["that can't hold a model back", { held: null }, /can't hold a model to a rule/u],
    ["whose builds say nothing of it", said({}), /Start dbt_build once/u],
    [
      "whose project can't wait",
      said({ cannot_wait: "The project has a default selector, which a hold replaces." }),
      /default selector/u,
    ],
  ])("previews but doesn't save on a stack %s", async (_, stack, reason) => {
    const { context } = await live(stack);

    const answer = await runCommand(
      "lineage.refresh.preview",
      { model: MODEL, rule: RULE },
      context,
    );
    const shown = Value.Parse(RefreshPreview, answer.ok ? answer.result : {});
    expect(shown).toMatchObject({ ok: true, activation: { available: false } });
    expect(shown.activation.reason).toMatch(reason);
    const refused = await save(context, { rule: RULE });
    expect(refused).toMatch(/^not_set_up/u);
    expect(refused).toMatch(reason);
    expect(await logOf(repoDir)).toEqual([START]);
  });

  it("takes the last rule out before a stack goes back to a version without them", async () => {
    repoDir = await repoWith("  model_refresh:\n    fct_attribution: { at: '06:00' }\n");
    const stack = await live({ held: null });

    expect(await save(stack.context, { rule: {} })).toMatchObject({ changed: true });
    expect(await yaml()).not.toContain("fct_attribution");
  });

  it("takes out the rule of a model that is gone, and sets none on it", async () => {
    repoDir = await repoWith("  model_refresh:\n    fct_old: { at: '06:00' }\n");
    const { context } = await live();

    expect(await save(context, { model: "fct_old", rule: { at: "07:00" } })).toMatch(
      /^invalid_input/u,
    );
    expect(await save(context, { model: "fct_old", rule: {} })).toMatchObject({ changed: true });
    expect(await yaml()).not.toContain("fct_old");
  });

  it("has the stack read a rule that is saved but not in use, without another commit", async () => {
    const rules = "  model_refresh:\n    fct_attribution: { after: [touchpoints_load] }\n";
    const stack = await live();
    repoDir = await repoWith(rules);
    const context = { ...stack.context, repoDir };
    await writeFile(stack.file, await yaml());

    expect(await save(context, { rule: RULE })).toMatchObject({ changed: false });
    expect(stack.reloads).toBe(1);
    expect(await context.dagster?.heldRules()).toHaveProperty("fct_attribution");
    expect(await logOf(repoDir)).toEqual([START]);

    expect(await save(context, { rule: RULE })).toMatchObject({ changed: false });
    expect(stack.reloads).toBe(1);
  });
});
