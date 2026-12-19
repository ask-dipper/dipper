import { mkdir, mkdtemp, unlink, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { findPerson, type Person } from "../access/access.ts";
import type { Context } from "../command.ts";
import * as checks from "./check.ts";
import { listAppIds, openApp, readApp } from "./files.ts";
import { canSee } from "./permissions.ts";

const fixtureRepo = fileURLToPath(new URL("../../../../fixtures/client", import.meta.url));
const ACCESS = `people:
  - { email: maya@acme.com, role: editor, groups: [finance] }
  - { email: sam@acme.com, role: viewer, groups: [marketing] }
groups: { finance: Margins, marketing: Ads }
`;

function contextAs(email: string, repoDir = fixtureRepo): Context {
  return {
    person: findPerson(ACCESS, email),
    cube: { apiUrl: "http://127.0.0.1:1", secret: "test" },
    timezone: "America/New_York",
    weekStart: "monday",
    repoDir,
    now: () => new Date("2026-11-18T12:00:00Z"),
    surface: { name: "cli" },
  };
}

/** A client repo with one app folder holding the given files. */
async function repoWith(id: string, files: Record<string, string>): Promise<string> {
  const repoDir = await mkdtemp(join(tmpdir(), "dipper-apps-"));
  await mkdir(join(repoDir, "apps", id), { recursive: true });
  for (const [name, text] of Object.entries(files)) {
    await writeFile(join(repoDir, "apps", id, name), text);
  }
  return repoDir;
}

const NOTES_APP = (id: string, note = "text: Read me.") =>
  `id: ${id}\ntitle: Notes\nlayout:\n  - { id: n, type: markdown, at: { x: 0, y: 0, w: 12, h: 8 }, ${note} }\n`;

/** A viewer in no groups but everyone, with the given changes. */
function viewer(changes: Partial<Person> = {}): Person {
  return {
    email: "sam@acme.com",
    role: "viewer",
    admin: false,
    support: false,
    groups: ["everyone"],
    ...changes,
  };
}

async function appIn(repoDir: string, id: string) {
  const checked = await readApp(repoDir, id, "monday");
  if (checked?.ok !== true) {
    throw new Error(`The ${id} app should be valid.`);
  }
  return checked.app;
}

/** A valid notes app with the given lines added. */
async function appWith(lines: string) {
  const repoDir = await repoWith("notes", {
    "app.yaml": `${NOTES_APP("notes")}${lines}\n`,
  });
  return appIn(repoDir, "notes");
}

describe("app files", () => {
  it("checks unchanged YAML once while keeping each caller's copy and visibility separate", async () => {
    const text = `${NOTES_APP("notes")}access: { visibility: restricted, groups: [finance] }\n`;
    const repo = await repoWith("notes", { "app.yaml": text });
    const check = vi.spyOn(checks, "checkApp");
    const reader = contextAs("maya@acme.com", repo);
    const first = await openApp(reader, "notes");
    first.access?.groups?.push("marketing");
    expect(await rejectionOf(openApp(contextAs("sam@acme.com", repo), "notes"))).toMatchObject({
      code: "not_found",
    });
    const again = await openApp(reader, "notes");
    expect(again.access?.groups).toEqual(["finance"]);
    expect(check).toHaveBeenCalledOnce();
  });

  it("sees a same-size edit with an unchanged timestamp, a broken file and a deletion", async () => {
    const text = NOTES_APP("notes");
    const repo = await repoWith("notes", { "app.yaml": text });
    const file = join(repo, "apps/notes/app.yaml");
    const time = new Date("2026-09-03T00:00:00Z");
    await utimes(file, time, time);
    expect((await appIn(repo, "notes")).title).toBe("Notes");
    await writeFile(file, text.replace("Notes", "Sales"));
    await utimes(file, time, time);
    expect((await appIn(repo, "notes")).title).toBe("Sales");
    await writeFile(file, "id: [");
    expect(await readApp(repo, "notes", "monday")).toMatchObject({ ok: false });
    await unlink(file);
    expect(await readApp(repo, "notes", "monday")).toBeUndefined();
  });

  it("checks unchanged date defaults again for a different start of week", async () => {
    const repo = await repoWith("notes", {
      "app.yaml": `${NOTES_APP("notes")}inputs:
  range:
    type: date_range
    default: { operator: is, unit: week, values: [2026-11-15] }
`,
    });
    expect(await readApp(repo, "notes", "sunday")).toMatchObject({ ok: true });
    expect(await readApp(repo, "notes", "monday")).toMatchObject({ ok: false });
  });

  it("lists the folders under apps/ that hold an app file", async () => {
    expect(await listAppIds(fixtureRepo)).toEqual([
      "customer-retention",
      "executive-overview",
      "inventory-health",
      "margins",
      "monthly-review",
      "paid-acquisition",
      "products",
      "returns-exchanges",
      "storefront-funnel",
      "weekly-sales",
    ]);
    const repoDir = await repoWith("empty", { "notes.md": "# Notes" });
    expect(await listAppIds(repoDir)).toEqual([]);
    expect(await listAppIds(join(repoDir, "nowhere"))).toEqual([]);
  });

  it("reads apps from a repo given as a relative path", async () => {
    const repoDir = relative(process.cwd(), fixtureRepo);
    expect(await readApp(repoDir, "weekly-sales", "monday")).toMatchObject({ ok: true });
  });

  it("needs the id to match the folder", async () => {
    const renamed = await repoWith("notes", { "app.yaml": NOTES_APP("other") });
    expect(await readApp(renamed, "notes", "monday")).toEqual({
      ok: false,
      problems: ["The app's id is other, but its folder is notes."],
    });
  });

  it("refuses a note that points at a file instead of holding its text", async () => {
    const pointed = await repoWith("notes", {
      "app.yaml": NOTES_APP("notes", "src: ./notes.md"),
      "notes.md": "# Notes",
    });
    expect(await readApp(pointed, "notes", "monday")).toMatchObject({ ok: false });
  });

  it("shows a restricted app to its groups, its owner, and admins", async () => {
    const margins = await appIn(fixtureRepo, "margins");
    expect(canSee(margins, viewer({ groups: ["everyone", "finance"] }))).toBe(true);
    expect(canSee(margins, viewer({ groups: ["everyone", "marketing"] }))).toBe(false);
    expect(canSee(margins, viewer({ admin: true }))).toBe(true);
    const owned = await appWith(
      "owner: Sam@acme.com\naccess: { visibility: restricted, groups: [finance] }",
    );
    expect(canSee(owned, viewer())).toBe(true);
    expect(canSee(owned, viewer({ email: "eve@acme.com" }))).toBe(false);
  });

  it("restricts an app without access to its owner and admins", async () => {
    const unshared = await appWith("owner: maya@acme.com");
    expect(canSee(unshared, viewer())).toBe(false);
    expect(canSee(unshared, viewer({ email: "maya@acme.com" }))).toBe(true);
    expect(canSee(unshared, viewer({ admin: true }))).toBe(true);
    expect(canSee(await appWith(""), viewer())).toBe(false);
  });

  it("answers an app with problems like a missing one, even to its own groups", async () => {
    const broken = `${NOTES_APP("other")}access: { visibility: restricted, groups: [finance] }\n`;
    const repoDir = await repoWith("notes", { "app.yaml": broken });
    for (const email of ["maya@acme.com", "sam@acme.com"]) {
      expect(await rejectionOf(openApp(contextAs(email, repoDir), "notes"))).toMatchObject({
        code: "not_found",
        message: "There is no app notes.",
      });
    }
  });
});
