// Hubs (concept/apps.md#hubs): hub.list and hub.get, hub.save and hub.remove, pins, view.open, and
// what dipper validate says about a hub file.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Value } from "typebox/value";
import { describe, expect, it, vi } from "vitest";
import { parse } from "yaml";
import { LiveHub } from "../hubs/schema.ts";
import * as checks from "../hubs/check.ts";
import * as files from "../repo/files.ts";
import { headCommit } from "../repo/git.ts";
import { validateHubs } from "../hubs/validate.ts";
import { failed, logOf, NOW } from "./client-repo.ts";
import { salesCube } from "../test/drafts-repo.ts";
import { HUB, hubsRepo } from "../test/hubs-repo.ts";

const fake = salesCube();

const SALES_TAB = { app: "sales", title: "Weekly sales", inputs: { range: "range" }, unbound: [] };
const ADS_TAB = { app: "ads", title: "Ads", inputs: { range: "period" }, unbound: [] };

describe("hub.get and hub.list", () => {
  it("reads each app once per command even when it appears in several hubs", async () => {
    const { run, repoDir } = await hubsRepo(fake.cube);
    await writeFile(join(repoDir, "hubs/second.yaml"), HUB.replace("id: revenue", "id: second"));
    const read = vi.spyOn(files, "repoText");
    for (const [command, input] of [
      ["hub.get", { hub: "revenue" }],
      ["hub.list", {}],
      ["view.open", { page: "hub", hub: "revenue" }],
    ] as const) {
      read.mockClear();
      await expect(run("omar@acme.com", command, input)).resolves.toMatchObject({ ok: true });
      const tabs = read.mock.calls
        .map(([, file]) => file)
        .filter((file) => file.startsWith("apps/"));
      expect(tabs.toSorted()).toEqual(["apps/ads/app.yaml", "apps/sales/app.yaml"]);
    }
    await expect(run("sam@acme.com", "hub.list", {})).resolves.toMatchObject({
      result: [
        { id: "revenue", apps: ["sales"] },
        { id: "second", apps: ["sales"] },
      ],
    });
    await run("li@acme.com", "app.set", { app: "sales", archived: true });
    await expect(run("sam@acme.com", "hub.list", {})).resolves.toMatchObject({ result: [] });
    await expect(run("ana@acme.com", "hub.list", {})).resolves.toMatchObject({
      result: [
        { id: "revenue", apps: ["ads"] },
        { id: "second", apps: ["ads"] },
      ],
    });
  });

  it("reuses a checked hub across readers but checks current tabs and changed hub text", async () => {
    const { run, repoDir } = await hubsRepo(fake.cube);
    const check = vi.spyOn(checks, "checkHub");
    const open = async (email: string) => run(email, "hub.get", { hub: "revenue" });
    await expect(open("sam@acme.com")).resolves.toMatchObject({ result: { tabs: [SALES_TAB] } });
    await expect(open("ana@acme.com")).resolves.toMatchObject({ result: { tabs: [ADS_TAB] } });
    expect(check).toHaveBeenCalledOnce();
    await writeFile(join(repoDir, "hubs/revenue.yaml"), HUB.replace("  - sales\n", ""));
    await expect(open("sam@acme.com")).resolves.toEqual(
      failed("not_found", "There is no hub revenue."),
    );
    expect(check).toHaveBeenCalledTimes(2);
  });

  it("returns the tabs the person can open, each with the input a filter replaces", async () => {
    const { run } = await hubsRepo(fake.cube);
    await expect(run("omar@acme.com", "hub.get", { hub: "revenue" })).resolves.toMatchObject({
      ok: true,
      result: {
        id: "revenue",
        title: "Revenue",
        filters: { range: { type: "date_range" } },
        tabs: [SALES_TAB, ADS_TAB],
        can: { edit: true },
      },
    });
    await expect(run("sam@acme.com", "hub.get", { hub: "revenue" })).resolves.toMatchObject({
      result: { tabs: [SALES_TAB], can: { edit: false } },
    });
    await expect(run("ana@acme.com", "hub.get", { hub: "revenue" })).resolves.toMatchObject({
      result: { tabs: [ADS_TAB] },
    });
  });

  it("says which filters don't apply to a tab", async () => {
    const hub = HUB.replace("{ app: ads, inputs: { range: period } }", "ads");
    const { run } = await hubsRepo(fake.cube, hub);
    await expect(run("omar@acme.com", "hub.get", { hub: "revenue" })).resolves.toMatchObject({
      result: { tabs: [SALES_TAB, { app: "ads", inputs: {}, unbound: ["range"] }] },
    });
  });

  it("lists each hub with its apps in tab order and its filters", async () => {
    const { run } = await hubsRepo(fake.cube);
    await expect(run("omar@acme.com", "hub.list", {})).resolves.toMatchObject({
      ok: true,
      result: [
        {
          id: "revenue",
          title: "Revenue",
          apps: ["sales", "ads"],
          filters: ["range"],
          updatedBy: "Setup",
        },
      ],
    });
    await expect(run("sam@acme.com", "hub.list", {})).resolves.toMatchObject({
      result: [{ apps: ["sales"] }],
    });
  });

  it("answers not_found for a missing hub and one none of whose apps the person can open", async () => {
    const hub = HUB.replace("  - sales\n", "");
    const { run } = await hubsRepo(fake.cube, hub);
    const missing = failed("not_found", "There is no hub revenue.");
    await expect(run("sam@acme.com", "hub.get", { hub: "revenue" })).resolves.toEqual(missing);
    await expect(run("sam@acme.com", "hub.list", {})).resolves.toEqual({ ok: true, result: [] });
    await expect(run("omar@acme.com", "hub.get", { hub: "nope" })).resolves.toEqual(
      failed("not_found", "There is no hub nope."),
    );
  });

  it("gives an editor the hub's apps as its file lists them, and a viewer only the tabs", async () => {
    const { run } = await hubsRepo(fake.cube);
    await expect(run("omar@acme.com", "hub.get", { hub: "revenue" })).resolves.toMatchObject({
      result: { apps: ["sales", { app: "ads", inputs: { range: "period" } }], hidden: 0 },
    });
    const viewer = await run("sam@acme.com", "hub.get", { hub: "revenue" });
    expect(viewer).not.toHaveProperty("result.apps");
    expect(viewer).not.toHaveProperty("result.hidden");
  });

  it("gives an editor only the apps they can see, with a count of the others", async () => {
    const { run } = await hubsRepo(fake.cube);
    const li = await run("li@acme.com", "hub.get", { hub: "revenue" });
    expect(li).toMatchObject({ result: { apps: ["sales"], hidden: 1, tabs: [SALES_TAB] } });
    expect(JSON.stringify(li)).not.toContain("ads");
  });

  it("drops an archived app out of the hub's tabs", async () => {
    const { run } = await hubsRepo(fake.cube);
    await run("li@acme.com", "app.set", { app: "sales", archived: true });
    await expect(run("omar@acme.com", "hub.get", { hub: "revenue" })).resolves.toMatchObject({
      result: { tabs: [ADS_TAB] },
    });
  });
});

/** The hub as HUB's file holds it, to change and save. */
const REVENUE = {
  id: "revenue",
  title: "Revenue",
  apps: ["sales", { app: "ads", inputs: { range: "period" } }],
  filters: { range: { type: "date_range", default: { operator: "in_current", unit: "quarter" } } },
};

describe("hub.save and hub.remove", () => {
  it("saves a whole hub, keeps the file's comment, and commits as the person", async () => {
    const { run, repoDir, hubFile } = await hubsRepo(fake.cube);
    const saved = { ...REVENUE, title: "Money in", icon: "banknote", color: "sage" };
    await expect(
      run("omar@acme.com", "hub.save", { ...saved, apps: [...saved.apps].reverse() }),
    ).resolves.toMatchObject({
      ok: true,
      result: { id: "revenue", title: "Money in", icon: "banknote", apps: ["ads", "sales"] },
    });
    const text = await hubFile();
    expect(text.startsWith("# Everything about revenue.\n")).toBe(true);
    expect(text).toContain("title: Money in\nicon: banknote\ncolor: sage\n");
    expect((await logOf(repoDir))[0]).toBe('omar@acme.com: Update hub "Money in"');
  });

  it("creates a hub", async () => {
    const { run, repoDir, hubFile } = await hubsRepo(fake.cube, null);
    await expect(
      run("li@acme.com", "hub.save", { id: "finance", title: "Finance", apps: ["sales"] }),
    ).resolves.toMatchObject({ ok: true, result: { id: "finance", apps: ["sales"] } });
    await expect(hubFile("finance")).resolves.toBe(
      "id: finance\ntitle: Finance\napps:\n  - sales\n",
    );
    expect((await logOf(repoDir))[0]).toBe('li@acme.com: Create hub "Finance"');
  });

  it("refuses a hub with problems, or one naming an app the person can't see", async () => {
    const { run, hubFile } = await hubsRepo(fake.cube);
    await expect(run("li@acme.com", "hub.save", { ...REVENUE, apps: ["orders"] })).resolves.toEqual(
      failed("invalid_input", "There is no app orders."),
    );
    await expect(run("ana@acme.com", "hub.save", REVENUE)).resolves.toEqual(
      failed("invalid_input", "There is no app sales."),
    );
    await expect(run("li@acme.com", "hub.save", REVENUE)).resolves.toEqual(
      failed("invalid_input", "There is no app ads."),
    );
    await expect(
      run("li@acme.com", "hub.save", { ...REVENUE, apps: [...REVENUE.apps, "nope"] }),
    ).resolves.toEqual(failed("invalid_input", "There is no app ads. There is no app nope."));
    await expect(run("sam@acme.com", "hub.save", REVENUE)).resolves.toMatchObject({
      ok: false,
      error: { code: "forbidden" },
    });
    await expect(hubFile()).resolves.toBe(HUB);
  });

  it("keeps the apps the person can't see, in place, when they change the hub", async () => {
    const { run, hubFile } = await hubsRepo(fake.cube);
    const got = await run("li@acme.com", "hub.get", { hub: "revenue" });
    const { id, title, apps, filters } = Value.Parse(LiveHub, got.ok ? got.result : null);
    await expect(
      run("li@acme.com", "hub.save", { id, title: `${title} in`, apps, filters }),
    ).resolves.toMatchObject({ ok: true, result: { title: "Revenue in", apps: ["sales"] } });
    expect(parse(await hubFile())).toEqual({ ...REVENUE, title: "Revenue in" });
  });

  it("keeps the filters' names and types while the hub holds an app the person can't see", async () => {
    const { run, hubFile } = await hubsRepo(fake.cube);
    const refused = failed(
      "invalid_input",
      "The hub holds 1 app you can't see, so its filters keep their names, types, and order. You can change their defaults and options.",
    );
    const sales = { ...REVENUE, apps: ["sales"] };
    const { filters: _gone, ...unfiltered } = sales;
    const channel = { type: "select", options: ["web", "pos"] };
    for (const filters of [
      undefined,
      { ...REVENUE.filters, channel },
      { when: REVENUE.filters.range },
    ]) {
      const hub = filters === undefined ? unfiltered : { ...sales, filters };
      await expect(run("li@acme.com", "hub.save", hub)).resolves.toEqual(refused);
    }
    await expect(hubFile()).resolves.toBe(HUB);
    const range = { type: "date_range", default: { operator: "in_current", unit: "year" } };
    await expect(
      run("li@acme.com", "hub.save", { ...sales, filters: { range } }),
    ).resolves.toMatchObject({ ok: true });
    expect(parse(await hubFile())).toEqual({ ...REVENUE, filters: { range } });
    await expect(
      run("omar@acme.com", "hub.save", {
        ...REVENUE,
        filters: { ...REVENUE.filters, region: channel },
      }),
    ).resolves.toMatchObject({ ok: true });
  });

  it("lets a change through when an app the person can't see already didn't fit", async () => {
    const { run, repoDir, hubFile } = await hubsRepo(fake.cube);
    const ads = join(repoDir, "apps", "ads", "app.yaml");
    await writeFile(ads, (await readFile(ads, "utf8")).replace("period:", "when:"));
    const save = { ...REVENUE, title: "Money", apps: ["sales"] };
    await expect(run("li@acme.com", "hub.save", save)).resolves.toMatchObject({ ok: true });
    expect(parse(await hubFile())).toEqual({ ...REVENUE, title: "Money" });
  });

  it("refuses a hub that would leave the person no tab to open", async () => {
    const { run, hubFile } = await hubsRepo(fake.cube);
    await run("li@acme.com", "app.set", { app: "sales", archived: true });
    const text = await hubFile();
    await expect(
      run("omar@acme.com", "hub.save", { ...REVENUE, apps: ["sales"] }),
    ).resolves.toEqual(
      failed("invalid_input", "The hub needs an app you can open that isn't archived."),
    );
    await expect(hubFile()).resolves.toBe(text);
  });

  it("refuses to save over a hub the person can't see, and leaves its file as it was", async () => {
    const hub = HUB.replace("  - sales\n", "");
    const { run, hubFile } = await hubsRepo(fake.cube, hub);
    await expect(
      run("li@acme.com", "hub.save", { id: "revenue", title: "Mine", apps: ["sales"] }),
    ).resolves.toEqual(failed("invalid_input", "The id revenue is taken. Choose another."));
    await expect(hubFile()).resolves.toBe(hub);
  });

  it("refuses to replace a hub file with problems that names an app the person can't see", async () => {
    const hub = HUB.replace("  - sales\n", "").replace("unit: quarter", "unit: decade");
    const { run, hubFile } = await hubsRepo(fake.cube, hub);
    const save = { id: "revenue", title: "Mine", apps: ["sales"] };
    await expect(run("li@acme.com", "hub.save", save)).resolves.toEqual(
      failed("invalid_input", "The id revenue is taken. Choose another."),
    );
    await expect(hubFile()).resolves.toBe(hub);
    await expect(run("omar@acme.com", "hub.save", save)).resolves.toMatchObject({ ok: true });
  });

  it("lets only an admin replace a hub file whose apps can't be read", async () => {
    const { run, repoDir, hubFile } = await hubsRepo(fake.cube, "id: revenue\napps: [\n");
    const save = { id: "revenue", title: "Mine", apps: ["sales"] };
    await expect(run("li@acme.com", "hub.save", save)).resolves.toEqual(
      failed("invalid_input", "The id revenue is taken. Choose another."),
    );
    await expect(hubFile()).resolves.toBe("id: revenue\napps: [\n");
    await expect(run("maya@acme.com", "hub.save", save)).resolves.toMatchObject({ ok: true });
    expect((await logOf(repoDir))[0]).toBe('maya@acme.com: Update hub "Mine"');
  });

  it("treats an app with problems as one the person can't see", async () => {
    const { run, repoDir, hubFile } = await hubsRepo(fake.cube);
    await writeFile(join(repoDir, "apps", "ads", "app.yaml"), "id: ads\ntitle: Ads\nlayout: 3\n");
    const omar = await run("omar@acme.com", "hub.get", { hub: "revenue" });
    expect(omar).toMatchObject({ result: { apps: ["sales"], hidden: 1 } });
    expect(JSON.stringify(omar)).not.toContain("ads");
    await expect(run("omar@acme.com", "hub.save", REVENUE)).resolves.toEqual(
      failed("invalid_input", "There is no app ads."),
    );
    await expect(
      run("omar@acme.com", "hub.save", { ...REVENUE, title: "Money", apps: ["sales"] }),
    ).resolves.toMatchObject({ ok: true });
    expect(parse(await hubFile())).toEqual({ ...REVENUE, title: "Money" });
  });

  it("removes a hub without touching its apps", async () => {
    const { run, repoDir } = await hubsRepo(fake.cube);
    await expect(run("li@acme.com", "hub.remove", { hub: "revenue" })).resolves.toEqual({
      ok: true,
      result: { hub: "revenue" },
    });
    expect((await logOf(repoDir))[0]).toBe('li@acme.com: Remove hub "Revenue"');
    await expect(run("li@acme.com", "hub.get", { hub: "revenue" })).resolves.toEqual(
      failed("not_found", "There is no hub revenue."),
    );
    await expect(run("li@acme.com", "app.list", {})).resolves.toMatchObject({
      result: [{ id: "sales" }],
    });
  });
});

describe("hub pins and view.open", () => {
  it("pins a hub beside apps, and drops the pin once the hub is removed", async () => {
    const { run } = await hubsRepo(fake.cube);
    const pins = [{ id: "revenue", kind: "hub", pinnedAt: NOW }];
    await expect(run("sam@acme.com", "pin.add", { hub: "revenue" })).resolves.toEqual({
      ok: true,
      result: pins,
    });
    await expect(run("sam@acme.com", "pin.add", { hub: "nope" })).resolves.toEqual(
      failed("not_found", "There is no hub nope."),
    );
    await expect(run("sam@acme.com", "pin.remove", { hub: "revenue" })).resolves.toEqual({
      ok: true,
      result: [],
    });
    await run("sam@acme.com", "pin.add", { hub: "revenue" });
    await run("li@acme.com", "hub.remove", { hub: "revenue" });
    await expect(run("sam@acme.com", "pin.list", {})).resolves.toEqual({ ok: true, result: [] });
  });

  it("opens a hub on a tab with its filters in the link", async () => {
    const { run } = await hubsRepo(fake.cube);
    const range = { operator: "in_current", unit: "year" };
    await expect(
      run("omar@acme.com", "view.open", {
        page: "hub",
        hub: "revenue",
        app: "ads",
        filters: { range },
      }),
    ).resolves.toEqual({
      ok: true,
      result: {
        title: "Revenue",
        path: `/hubs/revenue/ads?range=${encodeURIComponent(JSON.stringify(range)).replaceAll("%20", "+")}`,
        hub: "revenue",
        app: "ads",
        inputs: { range },
      },
    });
    await expect(
      run("sam@acme.com", "view.open", { page: "hub", hub: "revenue" }),
    ).resolves.toMatchObject({ result: { path: "/hubs/revenue/sales", app: "sales" } });
    await expect(
      run("sam@acme.com", "view.open", { page: "hub", hub: "revenue", app: "ads" }),
    ).resolves.toEqual(failed("not_found", "The hub revenue has no app ads."));
    await expect(
      run("sam@acme.com", "view.open", { page: "hub", hub: "revenue", filters: { week: 1 } }),
    ).resolves.toEqual(failed("invalid_input", "The hub revenue has no filter named week."));
  });
});

describe("dipper validate", () => {
  async function problemsOf(hub: string): Promise<readonly string[]> {
    const { repoDir, as } = await hubsRepo(fake.cube, null);
    await mkdir(join(repoDir, "hubs"), { recursive: true });
    await writeFile(join(repoDir, "hubs", "revenue.yaml"), hub);
    const { cube, weekStart } = as("li@acme.com");
    const reports = await validateHubs({ repoDir, cube, weekStart, groups: ["finance"] });
    expect(reports.map(({ file }) => file)).toEqual(["hubs/revenue.yaml"]);
    return reports[0]?.problems ?? [];
  }

  it("passes a hub whose filters fit its apps", async () => {
    await expect(problemsOf(HUB)).resolves.toEqual([]);
  });

  it("names an app that is missing, and one in the hub twice", async () => {
    await expect(problemsOf(HUB.replace("- sales", "- orders"))).resolves.toEqual([
      "There is no app orders.",
    ]);
    await expect(problemsOf(HUB.replace("- sales", "- sales\n  - sales"))).resolves.toEqual([
      "The app sales is in the hub more than once.",
    ]);
  });

  it("refuses a filter that replaces an input of another type, or one the app lacks", async () => {
    const number = HUB.replace("range: period", "range: channel");
    await expect(problemsOf(number)).resolves.toEqual([
      "The filter range is a date_range, but the app ads's input channel is a number.",
    ]);
    await expect(problemsOf(HUB.replace("range: period", "range: dates"))).resolves.toEqual([
      "The hub maps its filter range to the input dates, which the app ads doesn't have.",
    ]);
    await expect(problemsOf(HUB.replace("range: period", "week: period"))).resolves.toEqual([
      "The app ads maps the filter week, which the hub doesn't have.",
    ]);
  });

  it("checks a filter's dimension against the Cube model", async () => {
    const hub = `${HUB}  region: { type: select, options: { dimension: orders.region } }\n`;
    await expect(problemsOf(hub)).resolves.toEqual(["orders.region isn't in the Cube model."]);
  });

  it("refuses a file whose id isn't its name", async () => {
    await expect(problemsOf(HUB.replace("id: revenue", "id: money"))).resolves.toEqual([
      "The hub's id is money, but its file is revenue.yaml.",
    ]);
  });
});

describe("restoring a hub", () => {
  it("offers a removed hub's versions and restores the chosen file", async () => {
    const { run, hubFile, repoDir } = await hubsRepo(fake.cube);
    const commit = await headCommit(repoDir);
    await expect(run("omar@acme.com", "hub.remove", { hub: "revenue" })).resolves.toMatchObject({
      ok: true,
    });
    await expect(run("omar@acme.com", "hub.history", { hub: "revenue" })).resolves.toMatchObject({
      ok: true,
      result: [{ commit, message: "Add the hub" }],
    });
    await expect(
      run("omar@acme.com", "hub.restore", { hub: "revenue", commit }),
    ).resolves.toMatchObject({ ok: true });
    await expect(hubFile()).resolves.toBe(HUB);
    await expect(
      run("omar@acme.com", "hub.restore", { hub: "revenue", commit }),
    ).resolves.toMatchObject({
      ok: false,
      error: { code: "conflict" },
    });
  });

  it("doesn't show or restore a historical hub with apps the editor can't see", async () => {
    const { run, repoDir } = await hubsRepo(fake.cube);
    const commit = await headCommit(repoDir);
    await expect(run("omar@acme.com", "hub.remove", { hub: "revenue" })).resolves.toMatchObject({
      ok: true,
    });
    await expect(run("li@acme.com", "hub.history", { hub: "revenue" })).resolves.toEqual(
      failed("not_found", "There is no hub revenue."),
    );
    await expect(
      run("li@acme.com", "hub.restore", { hub: "revenue", commit }),
    ).resolves.toMatchObject({
      ok: false,
      error: { code: "not_found" },
    });
  });
});
