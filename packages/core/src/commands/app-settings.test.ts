// Rename, Visibility, Owner, and Lock from the settings menu, over client repos made in a
// temporary folder: one with its own git history, where each change commits, and one without.
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { git } from "../repo/git.ts";
import { beforeEach, describe, expect, it } from "vitest";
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
    await expect(runCommand("app.set", look, li)).resolves.toMatchObject({
      ok: true,
      result: { id: "sales", icon: "shopping-cart", color: "teal" },
    });
    await expect(fileIn(repoDir)).resolves.toContain("icon: shopping-cart\ncolor: teal\n");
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
    await expect(
      runCommand("app.set", { app: "sales", icon: "unicorn" }, li),
    ).resolves.toMatchObject({ error: { code: "invalid_input" } });
    await expect(
      runCommand("app.set", { app: "sales", color: "#ff0000" }, li),
    ).resolves.toMatchObject({ error: { code: "invalid_input" } });
    await expect(fileIn(repoDir)).resolves.toBe(SALES);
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
    await expect(fileIn(repoDir)).resolves.toBe(
      SALES.replace("title: Weekly sales", "title: Sales by week"),
    );
    await expect(logOf(repoDir)).resolves.toEqual([
      'omar@acme.com: Rename app "Weekly sales" to "Sales by week"',
      "setup@acme.com: Start",
    ]);
    await expect(git(repoDir, ["status", "--porcelain"])).resolves.toBe("");
  });

  it("only writes the file where the client repo has no history of its own", async () => {
    const repoDir = await clientRepo(false);
    const input = { app: "sales", title: "Sales by week" };
    const renamed = await runCommand("app.set", input, contextAs("li@acme.com", repoDir));
    expect(renamed).toMatchObject({ ok: true, result: { title: "Sales by week" } });
    expect(renamed).not.toHaveProperty("result.updatedBy");
    await expect(fileIn(repoDir)).resolves.toContain("title: Sales by week\n");
  });

  it("never commits to a repo the client repo is only a folder of", async () => {
    const outer = await mkdtemp(join(tmpdir(), "dipper-outer-"));
    await git(outer, ["init", "--quiet"]);
    const repoDir = join(outer, "client");
    await mkdir(join(repoDir, "apps", "sales"), { recursive: true });
    await writeFile(join(repoDir, "access.yaml"), ACCESS);
    await writeFile(join(repoDir, "apps", "sales", "app.yaml"), SALES);
    const input = { app: "sales", title: "Sales by week" };
    await expect(
      runCommand("app.set", input, contextAs("li@acme.com", repoDir)),
    ).resolves.toMatchObject({ ok: true });
    await expect(fileIn(repoDir)).resolves.toContain("title: Sales by week\n");
    await expect(git(outer, ["status", "--porcelain"])).resolves.toBe("?? client/\n");
  });

  it("commits nothing when the title is already that", async () => {
    const repoDir = await clientRepo(true);
    const input = { app: "sales", title: "Weekly sales" };
    await expect(
      runCommand("app.set", input, contextAs("li@acme.com", repoDir)),
    ).resolves.toMatchObject({ ok: true, result: { updatedBy: "Setup" } });
    await expect(logOf(repoDir)).resolves.toEqual(["setup@acme.com: Start"]);
  });

  it("changes several settings in one commit, and archives only on its own", async () => {
    const repoDir = await clientRepo(true);
    const li = contextAs("li@acme.com", repoDir);
    const both = { app: "sales", title: "Sales by week", icon: "tag" };
    await expect(runCommand("app.set", both, li)).resolves.toMatchObject({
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
      await expect(runCommand("app.set", { app: "sales", ...input }, li)).resolves.toEqual(
        failed("invalid_input", message),
      );
    }
  });

  it("is for editors who can see the app", async () => {
    const repoDir = await clientRepo(false);
    const input = { app: "sales", title: "Sales by week" };
    await expect(runCommand("app.set", input, contextAs("sam@acme.com", repoDir))).resolves.toEqual(
      failed("forbidden", "app.set needs the editor role or higher, an admin."),
    );
    await expect(runCommand("app.set", input, contextAs("ana@acme.com", repoDir))).resolves.toEqual(
      failed("not_found", "There is no app sales."),
    );
    await expect(
      runCommand("app.set", { app: "sales", title: " " }, contextAs("li@acme.com", repoDir)),
    ).resolves.toMatchObject({ error: { code: "invalid_input" } });
    await expect(fileIn(repoDir)).resolves.toBe(SALES);
  });
});

describe("app.set with a description", () => {
  it("saves, replaces, and clears it in the app file", async () => {
    const repoDir = await clientRepo(true);
    const editor = contextAs("li@acme.com", repoDir);
    const app = "sales";
    const description = "Weekly net sales and returns.";
    await expect(runCommand("app.set", { app, description }, editor)).resolves.toMatchObject({
      ok: true,
      result: { title: "Weekly sales", description },
    });
    await expect(fileIn(repoDir)).resolves.toContain(`description: ${description}\n`);
    expect((await logOf(repoDir))[0]).toBe(
      'li@acme.com: Change the description of app "Weekly sales"',
    );

    const updated = "Net sales and returns by channel.";
    await expect(
      runCommand("app.set", { app, title: "Sales by channel", description: updated }, editor),
    ).resolves.toMatchObject({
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
    await expect(
      runCommand("app.set", input, contextAs("sam@acme.com", repoDir)),
    ).resolves.toMatchObject({ ok: false, error: { code: "forbidden" } });
    await expect(fileIn(repoDir)).resolves.toBe(SALES);
  });
});

describe("app.set with visibility", () => {
  it("shares the app with groups that see its data", async () => {
    const repoDir = await clientRepo(true);
    fake.members.set("marketing", [{ name: "orders.cogs", kind: "measure" }]);
    const input = { app: "sales", visibility: "restricted", groups: ["finance", "marketing"] };
    await expect(
      runCommand("app.set", input, contextAs("li@acme.com", repoDir)),
    ).resolves.toMatchObject({
      ok: true,
      result: { visibility: "restricted", groups: ["finance", "marketing"] },
    });
    await expect(fileIn(repoDir)).resolves.toBe(
      SALES.replace("groups: [finance]", "groups: [finance, marketing]"),
    );
    await expect(logOf(repoDir)).resolves.toContain(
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
    await expect(
      runCommand("app.set", { app: "sales", visibility: "workspace" }, li),
    ).resolves.toEqual(
      failed(
        "invalid_input",
        "Everyone who can sign in sees the app, but the everyone group can't see orders.cogs. Make it restricted with access: { visibility: restricted, groups: [...] }.",
      ),
    );
    await expect(
      runCommand("app.set", { app: "sales", visibility: "restricted", groups: ["marketing"] }, li),
    ).resolves.toEqual(
      failed("invalid_input", "The app is shared with marketing, which can't see orders.cogs."),
    );
    await expect(fileIn(repoDir)).resolves.toBe(SALES);
  });

  it("refuses groups access.yaml doesn't have, and groups on a workspace app", async () => {
    const repoDir = await clientRepo(false);
    const li = contextAs("li@acme.com", repoDir);
    await expect(
      runCommand(
        "app.set",
        { app: "sales", visibility: "restricted", groups: ["finance", "ops"] },
        li,
      ),
    ).resolves.toEqual(failed("invalid_input", "access.yaml has no group ops."));
    await expect(
      runCommand("app.set", { app: "sales", visibility: "workspace", groups: ["finance"] }, li),
    ).resolves.toMatchObject({ error: { code: "invalid_input" } });
    await expect(
      runCommand("app.set", { app: "sales", visibility: "restricted", groups: ["everyone"] }, li),
    ).resolves.toMatchObject({ error: { code: "invalid_input" } });
  });

  it("makes an app workspace, or leaves it to its owner and admins", async () => {
    const repoDir = await clientRepo(true);
    fake.members.set("everyone", [
      { name: "orders.count", kind: "measure" },
      { name: "orders.cogs", kind: "measure" },
    ]);
    const li = contextAs("li@acme.com", repoDir);
    await expect(
      runCommand("app.set", { app: "sales", visibility: "workspace" }, li),
    ).resolves.toMatchObject({ ok: true, result: { visibility: "workspace", groups: [] } });
    await expect(fileIn(repoDir)).resolves.toContain("\naccess: { visibility: workspace }\n");
    await expect(
      runCommand("app.set", { app: "sales", visibility: "restricted" }, li),
    ).resolves.toMatchObject({ ok: true, result: { visibility: "restricted", groups: [] } });
    await expect(fileIn(repoDir)).resolves.toContain("\naccess: { visibility: restricted }\n");
    await expect(logOf(repoDir)).resolves.toEqual([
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
    await expect(
      runCommand("app.set", { app: "sales", owner: "Omar@acme.com" }, maya),
    ).resolves.toMatchObject({ ok: true, result: { owner: "omar@acme.com" } });
    await expect(fileIn(repoDir)).resolves.toBe(SALES.replace("li@acme.com", "omar@acme.com"));
    await expect(logOf(repoDir)).resolves.toContain(
      'maya@acme.com: Set owner of app "Weekly sales" to omar@acme.com',
    );
    await expect(
      runCommand("app.set", { app: "sales", owner: "eve@else.com" }, maya),
    ).resolves.toEqual(failed("invalid_input", "eve@else.com isn't listed in access.yaml."));
  });

  it("gives a starter app, which has none, an owner", async () => {
    const repoDir = await clientRepo(false, SALES.replace("owner: li@acme.com\n", ""));
    await expect(
      runCommand(
        "app.set",
        { app: "sales", owner: "li@acme.com" },
        contextAs("maya@acme.com", repoDir),
      ),
    ).resolves.toMatchObject({ ok: true });
    await expect(fileIn(repoDir)).resolves.toBe(SALES);
  });

  it("is for admins only, even on their own app", async () => {
    const repoDir = await clientRepo(false);
    const input = { app: "sales", owner: "omar@acme.com" };
    for (const email of ["li@acme.com", "omar@acme.com"]) {
      await expect(runCommand("app.set", input, contextAs(email, repoDir))).resolves.toEqual(
        failed("forbidden", "Only admins change an app's owner."),
      );
    }
    await expect(
      runCommand("app.set", input, contextAs("sam@acme.com", repoDir)),
    ).resolves.toMatchObject({ error: { code: "forbidden" } });
    await expect(fileIn(repoDir)).resolves.toBe(SALES);
  });

  it("lets an admin with the viewer role set the owner", async () => {
    const repoDir = await clientRepo(false);
    const input = { app: "sales", owner: "omar@acme.com" };
    await expect(
      runCommand("app.set", input, contextAs("nia@acme.com", repoDir)),
    ).resolves.toMatchObject({ ok: true, result: { owner: "omar@acme.com" } });
  });
});

describe("app.set with locked", () => {
  it("lets the owner lock and an admin unlock", async () => {
    const repoDir = await clientRepo(true);
    await expect(
      runCommand("app.set", { app: "sales", locked: true }, contextAs("li@acme.com", repoDir)),
    ).resolves.toMatchObject({
      ok: true,
      result: { locked: true, can: { edit: true, lock: true } },
    });
    await expect(fileIn(repoDir)).resolves.toBe(
      SALES.replace("li@acme.com\n", "li@acme.com\nlocked: true\n"),
    );
    await expect(
      runCommand("app.set", { app: "sales", locked: false }, contextAs("maya@acme.com", repoDir)),
    ).resolves.toMatchObject({ ok: true, result: { locked: false } });
    await expect(fileIn(repoDir)).resolves.toBe(SALES);
    await expect(logOf(repoDir)).resolves.toEqual([
      'maya@acme.com: Unlock app "Weekly sales"',
      'li@acme.com: Lock app "Weekly sales"',
      "setup@acme.com: Start",
    ]);
  });

  it("refuses editors who neither own the app nor are admins", async () => {
    const repoDir = await clientRepo(false);
    const refused = failed("forbidden", "Only an app's owner and admins lock or unlock it.");
    for (const locked of [true, false]) {
      await expect(
        runCommand("app.set", { app: "sales", locked }, contextAs("omar@acme.com", repoDir)),
      ).resolves.toEqual(refused);
      await expect(
        runCommand("app.set", { app: "sales", locked }, contextAs("sam@acme.com", repoDir)),
      ).resolves.toEqual(failed("forbidden", "app.set needs the editor role or higher, an admin."));
    }
    await expect(fileIn(repoDir)).resolves.toBe(SALES);
  });

  it("lets an admin with the viewer role lock and unlock", async () => {
    const repoDir = await clientRepo(false);
    const asNia = contextAs("nia@acme.com", repoDir);
    await expect(
      runCommand("app.set", { app: "sales", locked: true }, asNia),
    ).resolves.toMatchObject({
      result: { locked: true },
    });
    await expect(
      runCommand("app.set", { app: "sales", locked: false }, asNia),
    ).resolves.toMatchObject({
      result: { locked: false },
    });
  });
});
