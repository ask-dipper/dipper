// Rename, Visibility, Owner, and Lock from the settings menu, over client repos made in a
// temporary folder: one with its own git history, where each change commits, and one without.
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { git } from "../repo/git.ts";
import { beforeEach, describe, expect, it } from "bun:test";
import { runCommand } from "../registry.ts";
import { ACCESS, clientRepo, failed, fileIn, logOf, SALES } from "./client-repo.ts";
import { salesCube } from "../test/drafts-repo.ts";

const fake = salesCube();

beforeEach(() => {
  fake.members.delete("marketing");
  fake.members.delete("profitability");
});

const contextAs = fake.as;

describe("app.set with an icon and a color", () => {
  it("sets the icon and color, keeps the one left out, and takes off one set to null", async () => {
    const repoDir = await clientRepo(true);
    const li = contextAs("li@acme.com", repoDir);
    const look = { app: "sales", icon: "shopping-cart", color: "teal" };
    expect(await runCommand("app.set", look, li)).toMatchObject({
      ok: true,
      result: { id: "sales", icon: "shopping-cart", color: "teal" },
    });
    expect(await fileIn(repoDir)).toContain("icon: shopping-cart\ncolor: teal\n");
    expect((await logOf(repoDir))[0]).toBe('li@acme.com: Set the icon of app "Weekly sales"');
    const icon = await runCommand("app.set", { app: "sales", icon: "tag" }, li);
    expect(icon).toMatchObject({ ok: true, result: { icon: "tag", color: "teal" } });
    const plain = await runCommand("app.set", { app: "sales", color: null }, li);
    expect(plain).toMatchObject({ ok: true, result: { icon: "tag" } });
    expect(plain).not.toHaveProperty("result.color");
  });

  it("takes only an icon and a color from the lists", async () => {
    const repoDir = await clientRepo(false);
    const li = contextAs("li@acme.com", repoDir);
    expect(await runCommand("app.set", { app: "sales", icon: "unicorn" }, li)).toMatchObject({
      error: { code: "invalid_input" },
    });
    expect(await runCommand("app.set", { app: "sales", color: "#ff0000" }, li)).toMatchObject({
      error: { code: "invalid_input" },
    });
    expect(await fileIn(repoDir)).toBe(SALES);
  });
});

describe("app.set with a title", () => {
  it("changes only the title, and commits as the person", async () => {
    const repoDir = await clientRepo(true);
    const input = { app: "sales", title: "Sales by week" };
    const renamed = await runCommand("app.set", input, contextAs("omar@acme.com", repoDir));
    expect(renamed).toMatchObject({
      ok: true,
      result: { id: "sales", title: "Sales by week", updatedBy: "omar@acme.com" },
    });
    expect(await fileIn(repoDir)).toBe(
      SALES.replace("title: Weekly sales", "title: Sales by week"),
    );
    expect(await logOf(repoDir)).toEqual([
      'omar@acme.com: Rename app "Weekly sales" to "Sales by week"',
      "setup@acme.com: Start",
    ]);
    expect(await git(repoDir, ["status", "--porcelain"])).toBe("");
  });

  it("only writes the file where the client repo has no history of its own", async () => {
    const repoDir = await clientRepo(false);
    const input = { app: "sales", title: "Sales by week" };
    const renamed = await runCommand("app.set", input, contextAs("li@acme.com", repoDir));
    expect(renamed).toMatchObject({ ok: true, result: { title: "Sales by week" } });
    expect(renamed).not.toHaveProperty("result.updatedBy");
    expect(renamed).not.toHaveProperty("result.restricted");
    expect(fake.metaReads).toEqual([]);
    expect(await fileIn(repoDir)).toContain("title: Sales by week\n");
  });

  it("never commits to a repo the client repo is only a folder of", async () => {
    const outer = await mkdtemp(join(tmpdir(), "dipper-outer-"));
    await git(outer, ["init", "--quiet"]);
    const repoDir = join(outer, "client");
    await mkdir(join(repoDir, "apps", "sales"), { recursive: true });
    await writeFile(join(repoDir, "access.yaml"), ACCESS);
    await writeFile(join(repoDir, "apps", "sales", "app.yaml"), SALES);
    const input = { app: "sales", title: "Sales by week" };
    expect(await runCommand("app.set", input, contextAs("li@acme.com", repoDir))).toMatchObject({
      ok: true,
    });
    expect(await fileIn(repoDir)).toContain("title: Sales by week\n");
    expect(await git(outer, ["status", "--porcelain"])).toBe("?? client/\n");
  });

  it("commits nothing when the title is already that", async () => {
    const repoDir = await clientRepo(true);
    const input = { app: "sales", title: "Weekly sales" };
    expect(await runCommand("app.set", input, contextAs("li@acme.com", repoDir))).toMatchObject({
      ok: true,
      result: { updatedBy: "Setup" },
    });
    expect(await logOf(repoDir)).toEqual(["setup@acme.com: Start"]);
  });

  it("changes several settings in one commit, and archives only on its own", async () => {
    const repoDir = await clientRepo(true);
    const li = contextAs("li@acme.com", repoDir);
    const both = { app: "sales", title: "Sales by week", icon: "tag" };
    expect(await runCommand("app.set", both, li)).toMatchObject({
      ok: true,
      result: { title: "Sales by week", icon: "tag" },
    });
    expect((await logOf(repoDir))[0]).toBe(
      'li@acme.com: Rename app "Weekly sales" to "Sales by week"; Set the icon of app "Weekly sales"',
    );
    for (const [input, message] of [
      [
        { title: "Sales", archived: true },
        "Archive or restore an app on its own, then change its other settings.",
      ],
      [{ groups: ["finance"] }, "Give visibility with groups."],
      [{}, "Name a setting to change."],
    ] as const) {
      expect(await runCommand("app.set", { app: "sales", ...input }, li)).toEqual(
        failed("invalid_input", message),
      );
    }
  });

  it("is for editors who can see the app", async () => {
    const repoDir = await clientRepo(false);
    const input = { app: "sales", title: "Sales by week" };
    expect(await runCommand("app.set", input, contextAs("sam@acme.com", repoDir))).toEqual(
      failed("forbidden", "app.set needs the editor role or higher, an admin."),
    );
    expect(await runCommand("app.set", input, contextAs("ana@acme.com", repoDir))).toEqual(
      failed("not_found", "There is no app sales."),
    );
    expect(
      await runCommand("app.set", { app: "sales", title: " " }, contextAs("li@acme.com", repoDir)),
    ).toMatchObject({ error: { code: "invalid_input" } });
    expect(await fileIn(repoDir)).toBe(SALES);
  });
});

describe("app.set with a description", () => {
  it("saves, replaces, and clears it in the app file", async () => {
    const repoDir = await clientRepo(true);
    const editor = contextAs("li@acme.com", repoDir);
    const app = "sales";
    const description = "Weekly net sales and returns.";
    expect(await runCommand("app.set", { app, description }, editor)).toMatchObject({
      ok: true,
      result: { title: "Weekly sales", description },
    });
    expect(await fileIn(repoDir)).toContain(`description: ${description}\n`);
    expect((await logOf(repoDir))[0]).toBe(
      'li@acme.com: Change the description of app "Weekly sales"',
    );

    const updated = "Net sales and returns by channel.";
    expect(
      await runCommand("app.set", { app, title: "Sales by channel", description: updated }, editor),
    ).toMatchObject({
      ok: true,
      result: { title: "Sales by channel", description: updated },
    });

    const cleared = await runCommand("app.set", { app, description: null }, editor);
    expect(cleared).toMatchObject({ ok: true, result: { title: "Sales by channel" } });
    expect(cleared).not.toHaveProperty("result.description");
    expect(await fileIn(repoDir)).not.toContain("description:");
  });

  it("uses the same permissions as renaming", async () => {
    const repoDir = await clientRepo(false);
    const input = { app: "sales", description: "Weekly net sales and returns." };
    expect(await runCommand("app.set", input, contextAs("sam@acme.com", repoDir))).toMatchObject({
      ok: false,
      error: { code: "forbidden" },
    });
    expect(await fileIn(repoDir)).toBe(SALES);
  });
});

describe("app.set with visibility", () => {
  it("checks sharing even when another setting changes, and skips Cube for a private app", async () => {
    const repoDir = await clientRepo(false);
    const li = contextAs("li@acme.com", repoDir);
    const settings = { app: "sales", title: "Private sales", visibility: "restricted" };
    expect(await runCommand("app.set", { ...settings, groups: ["marketing"] }, li)).toMatchObject({
      ok: false,
      error: { code: "invalid_input" },
    });
    expect(await fileIn(repoDir)).toBe(SALES);
    const reads = fake.metaReads.length;
    expect(await runCommand("app.set", settings, li)).toMatchObject({
      ok: true,
      result: { title: "Private sales", groups: [], restricted: [] },
    });
    expect(fake.metaReads).toHaveLength(reads);
  });

  it("shares the app with groups that see its data", async () => {
    const repoDir = await clientRepo(true);
    fake.members.set("marketing", [{ name: "orders.cogs", kind: "measure" }]);
    const input = { app: "sales", visibility: "restricted", groups: ["finance", "marketing"] };
    expect(await runCommand("app.set", input, contextAs("li@acme.com", repoDir))).toMatchObject({
      ok: true,
      result: { visibility: "restricted", groups: ["finance", "marketing"] },
    });
    // The whole model and each group's view are checked once, before the commit.
    expect(fake.metaReads).toHaveLength(3);
    expect(await fileIn(repoDir)).toBe(
      SALES.replace("groups: [finance]", "groups: [finance, marketing]"),
    );
    expect(await logOf(repoDir)).toContain(
      'li@acme.com: Share app "Weekly sales" with finance, marketing',
    );
  });

  it("shares with a group that lacks a scope, and says what its people see as Restricted", async () => {
    const repoDir = await clientRepo(false);
    await writeFile(
      join(repoDir, "access.yaml"),
      `${ACCESS.replace("groups: { finance: Margins, marketing: Ads }", "groups: { finance: { about: Margins, scopes: [profitability] }, marketing: Ads }")}scopes: { profitability: COGS and margin }\n`,
    );
    fake.members.set("finance", []);
    fake.members.set("profitability", [{ name: "orders.cogs", kind: "measure" }]);
    const li = contextAs("li@acme.com", repoDir);
    const shared = await runCommand(
      "app.set",
      { app: "sales", visibility: "restricted", groups: ["finance", "marketing"] },
      li,
    );
    expect(shared).toMatchObject({
      ok: true,
      result: {
        groups: ["finance", "marketing"],
        restricted: [
          'People in marketing who don\'t hold the scope that shows orders.cogs see "Restricted" in its place.',
        ],
      },
    });
    // Finance carries the scope. Only marketing needs a second view with all scopes.
    expect(fake.metaReads).toHaveLength(4);
    const workspace = await runCommand("app.set", { app: "sales", visibility: "workspace" }, li);
    expect(workspace).toMatchObject({
      ok: true,
      result: {
        restricted: [
          'People who don\'t hold the scope that shows orders.cogs see "Restricted" in its place.',
        ],
      },
    });
  });

  it("refuses access wider than the app's datasets allow, as dipper validate does", async () => {
    const repoDir = await clientRepo(false);
    const li = contextAs("li@acme.com", repoDir);
    expect(await runCommand("app.set", { app: "sales", visibility: "workspace" }, li)).toEqual(
      failed(
        "invalid_input",
        "Everyone who can sign in sees the app, but the everyone group can't see orders.cogs. Make it restricted with access: { visibility: restricted, groups: [...] }.",
      ),
    );
    expect(
      await runCommand(
        "app.set",
        { app: "sales", visibility: "restricted", groups: ["marketing"] },
        li,
      ),
    ).toEqual(
      failed("invalid_input", "The app is shared with marketing, which can't see orders.cogs."),
    );
    expect(await fileIn(repoDir)).toBe(SALES);
  });

  it("refuses groups access.yaml doesn't have, and groups on a workspace app", async () => {
    const repoDir = await clientRepo(false);
    const li = contextAs("li@acme.com", repoDir);
    expect(
      await runCommand(
        "app.set",
        { app: "sales", visibility: "restricted", groups: ["finance", "ops"] },
        li,
      ),
    ).toEqual(failed("invalid_input", "access.yaml has no group ops."));
    expect(
      await runCommand(
        "app.set",
        { app: "sales", visibility: "workspace", groups: ["finance"] },
        li,
      ),
    ).toMatchObject({ error: { code: "invalid_input" } });
    expect(
      await runCommand(
        "app.set",
        { app: "sales", visibility: "restricted", groups: ["everyone"] },
        li,
      ),
    ).toMatchObject({ error: { code: "invalid_input" } });
  });

  it("makes an app workspace, or leaves it to its owner and admins", async () => {
    const repoDir = await clientRepo(true);
    fake.members.set("everyone", [
      { name: "orders.count", kind: "measure" },
      { name: "orders.cogs", kind: "measure" },
    ]);
    const li = contextAs("li@acme.com", repoDir);
    expect(
      await runCommand("app.set", { app: "sales", visibility: "workspace" }, li),
    ).toMatchObject({ ok: true, result: { visibility: "workspace", groups: [] } });
    expect(await fileIn(repoDir)).toContain("\naccess: { visibility: workspace }\n");
    expect(
      await runCommand("app.set", { app: "sales", visibility: "restricted" }, li),
    ).toMatchObject({ ok: true, result: { visibility: "restricted", groups: [] } });
    expect(await fileIn(repoDir)).toContain("\naccess: { visibility: restricted }\n");
    expect(await logOf(repoDir)).toEqual([
      'li@acme.com: Restrict app "Weekly sales" to its owner and admins',
      'li@acme.com: Share app "Weekly sales" with the workspace',
      "setup@acme.com: Start",
    ]);
  });
});

describe("app.set with an owner", () => {
  it("lets an admin hand the app to a person in access.yaml", async () => {
    const repoDir = await clientRepo(true);
    const maya = contextAs("maya@acme.com", repoDir);
    expect(
      await runCommand("app.set", { app: "sales", owner: "Omar@acme.com" }, maya),
    ).toMatchObject({ ok: true, result: { owner: "omar@acme.com" } });
    expect(await fileIn(repoDir)).toBe(SALES.replace("li@acme.com", "omar@acme.com"));
    expect(await logOf(repoDir)).toContain(
      'maya@acme.com: Set owner of app "Weekly sales" to omar@acme.com',
    );
    expect(await runCommand("app.set", { app: "sales", owner: "eve@else.com" }, maya)).toEqual(
      failed("invalid_input", "eve@else.com isn't listed in access.yaml."),
    );
  });

  it("gives a starter app, which has none, an owner", async () => {
    const repoDir = await clientRepo(false, SALES.replace("owner: li@acme.com\n", ""));
    expect(
      await runCommand(
        "app.set",
        { app: "sales", owner: "li@acme.com" },
        contextAs("maya@acme.com", repoDir),
      ),
    ).toMatchObject({ ok: true });
    expect(await fileIn(repoDir)).toBe(SALES);
  });

  it("is for admins only, even on their own app", async () => {
    const repoDir = await clientRepo(false);
    const input = { app: "sales", owner: "omar@acme.com" };
    for (const email of ["li@acme.com", "omar@acme.com"]) {
      expect(await runCommand("app.set", input, contextAs(email, repoDir))).toEqual(
        failed("forbidden", "Only admins change an app's owner."),
      );
    }
    expect(await runCommand("app.set", input, contextAs("sam@acme.com", repoDir))).toMatchObject({
      error: { code: "forbidden" },
    });
    expect(await fileIn(repoDir)).toBe(SALES);
  });

  it("lets an admin with the viewer role set the owner", async () => {
    const repoDir = await clientRepo(false);
    const input = { app: "sales", owner: "omar@acme.com" };
    expect(await runCommand("app.set", input, contextAs("nia@acme.com", repoDir))).toMatchObject({
      ok: true,
      result: { owner: "omar@acme.com" },
    });
  });
});

describe("app.set with locked", () => {
  it("lets the owner lock and an admin unlock", async () => {
    const repoDir = await clientRepo(true);
    expect(
      await runCommand(
        "app.set",
        { app: "sales", locked: true },
        contextAs("li@acme.com", repoDir),
      ),
    ).toMatchObject({
      ok: true,
      result: { locked: true, can: { edit: true, lock: true } },
    });
    expect(await fileIn(repoDir)).toBe(
      SALES.replace("li@acme.com\n", "li@acme.com\nlocked: true\n"),
    );
    expect(
      await runCommand(
        "app.set",
        { app: "sales", locked: false },
        contextAs("maya@acme.com", repoDir),
      ),
    ).toMatchObject({ ok: true, result: { locked: false } });
    expect(await fileIn(repoDir)).toBe(SALES);
    expect(await logOf(repoDir)).toEqual([
      'maya@acme.com: Unlock app "Weekly sales"',
      'li@acme.com: Lock app "Weekly sales"',
      "setup@acme.com: Start",
    ]);
  });

  it("refuses editors who neither own the app nor are admins", async () => {
    const repoDir = await clientRepo(false);
    const refused = failed("forbidden", "Only an app's owner and admins lock or unlock it.");
    for (const locked of [true, false]) {
      expect(
        await runCommand("app.set", { app: "sales", locked }, contextAs("omar@acme.com", repoDir)),
      ).toEqual(refused);
      expect(
        await runCommand("app.set", { app: "sales", locked }, contextAs("sam@acme.com", repoDir)),
      ).toEqual(failed("forbidden", "app.set needs the editor role or higher, an admin."));
    }
    expect(await fileIn(repoDir)).toBe(SALES);
  });

  it("lets an admin with the viewer role lock and unlock", async () => {
    const repoDir = await clientRepo(false);
    const asNia = contextAs("nia@acme.com", repoDir);
    expect(await runCommand("app.set", { app: "sales", locked: true }, asNia)).toMatchObject({
      result: { locked: true },
    });
    expect(await runCommand("app.set", { app: "sales", locked: false }, asNia)).toMatchObject({
      result: { locked: false },
    });
  });
});
