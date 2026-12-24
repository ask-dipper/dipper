// Tests for custom app personal preferences, shared operational tables, draft scratch isolation,
// chat-surface queries, and conservative PII sharing rules (concept/custom-apps.md).
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "bun:test";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { App } from "@dipper/contracts";
import { Value } from "typebox/value";
import {
  CustomRecord,
  memoryCustomState,
  type CustomAppStateStore,
} from "../apps/custom/state-store.ts";
import { findPerson } from "../access/access.ts";
import { appCubeProblems, checkSharing } from "../apps/validate.ts";
import type { Context } from "../command.ts";
import { startFakeCube, type FakeCube } from "../cube/fake.ts";
import { runCommand } from "../registry.ts";
import { git } from "../repo/git.ts";
import { draftsRepo, salesCube, shareCustomApp, type DraftsRepo } from "../test/drafts-repo.ts";
import { answer } from "../test/result.ts";
import { failed } from "./client-repo.ts";

const fake = salesCube();
let repo: DraftsRepo;
let customState: CustomAppStateStore;

const NOTES_SCHEMA = `name: winback_notes
description: Shared customer outreach notes.
keyedBy: customer_key
write: editors
columns:
  - name: customer_key
    type: text
    required: true
  - name: stage
    type: text
    enum: [new, outreach, replied, recovered]
    default: new
  - name: note
    type: text
    required: true
  - name: attempts
    type: integer
    default: 1
`;

const OWNER_ONLY_SCHEMA = `name: executive_targets
write: owner
columns:
  - name: quarter
    type: text
    required: true
  - name: goal
    type: number
    required: true
`;

const VIEWER_WRITE_SCHEMA = `name: feedback_votes
write: viewers
columns:
  - name: topic
    type: text
    required: true
`;

const APP_TSX = `export default function App() { return <main>Retention CRM</main>; }\n`;

/** Runs a command on the retention app, unless the input names another, as this person. */
async function call(
  email: string,
  name: string,
  input: Record<string, unknown>,
  surface?: Context["surface"],
): ReturnType<typeof runCommand> {
  return runCommand(
    name,
    { app: "retention-crm", ...input },
    { ...repo.as(email), ...(surface === undefined ? {} : { surface }), customState },
  );
}

beforeEach(async () => {
  repo = await draftsRepo(fake.cube);
  customState = memoryCustomState();
  await shareCustomApp(repo, {
    app: "retention-crm",
    title: "Retention CRM",
    capabilities: {
      preferences: true,
      tables: ["winback_notes", "executive_targets", "feedback_votes"],
    },
    files: {
      "src/App.tsx": APP_TSX,
      "tables/winback_notes.yaml": NOTES_SCHEMA,
      "tables/executive_targets.yaml": OWNER_ONLY_SCHEMA,
      "tables/feedback_votes.yaml": VIEWER_WRITE_SCHEMA,
    },
  });
});

describe("app.custom.pref.*", () => {
  it("stores preferences per user, allows viewers to save their own, and isolates drafts", async () => {
    const empty = await call("sam@acme.com", "app.custom.pref.get", { key: "theme" });
    expect(empty).toEqual({ ok: true, result: { key: "theme", value: null } });

    const setSam = await call("sam@acme.com", "app.custom.pref.set", {
      key: "theme",
      value: { dark: true },
    });
    expect(setSam).toEqual({ ok: true, result: { key: "theme", value: { dark: true } } });

    const readOmar = await call("omar@acme.com", "app.custom.pref.get", { key: "theme" });
    expect(readOmar).toEqual({ ok: true, result: { key: "theme", value: null } });

    // Clearing with null removes the stored preference.
    await call("sam@acme.com", "app.custom.pref.set", { key: "theme", value: null });
    const cleared = await call("sam@acme.com", "app.custom.pref.get", { key: "theme" });
    expect(cleared).toEqual({ ok: true, result: { key: "theme", value: null } });
  });

  it("refuses preferences when capabilities.preferences is not enabled", async () => {
    await repo.run("omar@acme.com", "app.custom.create", {
      app: "stateless",
      title: "Stateless",
      capabilities: {},
      files: { "src/App.tsx": APP_TSX },
    });
    const res = await call("omar@acme.com", "app.custom.pref.set", {
      app: "stateless",
      key: "theme",
      value: "dark",
      draft: true,
    });
    expect(res).toMatchObject({ ok: false, error: { code: "forbidden" } });
  });
});

describe("app.table.*", () => {
  it("validates schemas, applies defaults, enforces optimistic concurrency, and supports chat queries", async () => {
    const bad = await call("omar@acme.com", "app.table.insert", {
      table: "winback_notes",
      record: { customer_key: "cust_1", stage: "invalid_stage", note: "Hello" },
    });
    expect(bad).toMatchObject({ ok: false, error: { code: "invalid_input" } });

    const inserted = await call("omar@acme.com", "app.table.insert", {
      table: "winback_notes",
      record: { customer_key: "cust_1", note: "Sent 15% winback offer" },
    });
    expect(inserted.ok).toBe(true);
    if (!inserted.ok || !Value.Check(CustomRecord, inserted.result)) {
      throw new Error("Expected valid inserted CustomRecord");
    }
    expect(inserted.result.version).toBe(1);
    expect(inserted.result.data).toEqual({
      customer_key: "cust_1",
      stage: "new",
      note: "Sent 15% winback offer",
      attempts: 1,
    });
    expect(inserted.result.createdBy).toBe("omar@acme.com");

    // Chat agent can query live operational records as a viewer who sees the app.
    const found = await call(
      "sam@acme.com",
      "app.table.find",
      { table: "winback_notes", filter: { customer_key: "cust_1" } },
      { name: "chat" },
    );
    expect(found).toMatchObject({
      ok: true,
      result: {
        app: "retention-crm",
        table: "winback_notes",
        scope: "live",
        records: [{ id: inserted.result.id, data: { stage: "new" } }],
      },
    });

    expect(
      await call("sam@acme.com", "app.table.find", {
        table: "winback_notes",
        filter: { customer_key: "cust_2" },
      }),
    ).toMatchObject({ ok: true, result: { records: [] } });

    // li@acme.com is an editor who neither owns the app nor is an admin.
    // Stale version update returns conflict; matching version increments version and updates updatedBy.
    const stale = await call("li@acme.com", "app.table.update", {
      table: "winback_notes",
      id: inserted.result.id,
      patch: { stage: "replied" },
      version: 99,
    });
    expect(stale).toMatchObject({ ok: false, error: { code: "conflict" } });

    const updated = await call("li@acme.com", "app.table.update", {
      table: "winback_notes",
      id: inserted.result.id,
      patch: { stage: "replied", attempts: 2 },
      version: 1,
    });
    expect(updated).toMatchObject({
      ok: true,
      result: {
        version: 2,
        createdBy: "omar@acme.com",
        updatedBy: "li@acme.com",
        data: { stage: "replied", attempts: 2 },
      },
    });

    const { id } = inserted.result;
    const remove = async () =>
      call("omar@acme.com", "app.table.delete", { table: "winback_notes", id });
    expect(await remove()).toEqual({ ok: true, result: { deleted: true, id } });
    expect(await remove()).toMatchObject({ ok: false, error: { code: "not_found" } });
  });

  it("keeps both of two updates to different columns made at once", async () => {
    const inserted = await call("omar@acme.com", "app.table.insert", {
      table: "winback_notes",
      record: { customer_key: "cust_1", note: "first" },
    });
    const { id } = answer(CustomRecord, inserted);
    // Both read the record before either writes it.
    const store = customState;
    const bothRead = Promise.withResolvers<undefined>();
    let reads = 0;
    customState = {
      ...store,
      getRecord: async (ref) => {
        const found = await store.getRecord(ref);
        reads += 1;
        if (reads === 2) {
          bothRead.resolve(undefined);
        }
        await bothRead.promise;
        return found;
      },
    };
    const update = async (patch: object) =>
      call("li@acme.com", "app.table.update", { table: "winback_notes", id, patch });
    const updates = await Promise.all([update({ note: "second" }), update({ stage: "replied" })]);
    expect(updates).toMatchObject([{ ok: true }, { ok: true }]);
    expect(await call("sam@acme.com", "app.table.find", { table: "winback_notes" })).toMatchObject({
      result: { records: [{ version: 3, data: { note: "second", stage: "replied" } }] },
    });
  });

  it("answers conflict when a record keeps changing under an update", async () => {
    const inserted = await call("omar@acme.com", "app.table.insert", {
      table: "winback_notes",
      record: { customer_key: "cust_1", note: "first" },
    });
    const { id } = answer(CustomRecord, inserted);
    customState = {
      ...customState,
      updateRecord: async () => Promise.resolve({ status: "conflict" }),
    };
    const input = { table: "winback_notes", id, patch: { note: "second" } };
    const refused = await call("li@acme.com", "app.table.update", input);
    expect(refused).toEqual(
      failed("conflict", `Record ${id} in winback_notes keeps changing. Try again.`),
    );
  });

  it("enforces table write policies (viewers vs editors vs owner)", async () => {
    const viewerBlocked = await call("sam@acme.com", "app.table.insert", {
      table: "winback_notes",
      record: { customer_key: "cust_2", note: "Should fail" },
    });
    expect(viewerBlocked).toMatchObject({ ok: false, error: { code: "forbidden" } });

    const viewerAllowed = await call("sam@acme.com", "app.table.insert", {
      table: "feedback_votes",
      record: { topic: "dark-mode" },
    });
    expect(viewerAllowed.ok).toBe(true);

    // li@acme.com is a non-admin editor, not the owner (omar@acme.com).
    const nonOwnerBlocked = await call("li@acme.com", "app.table.insert", {
      table: "executive_targets",
      record: { quarter: "Q4", goal: 500_000 },
    });
    expect(nonOwnerBlocked).toMatchObject({ ok: false, error: { code: "forbidden" } });

    // Admin (maya@acme.com) and owner (omar@acme.com) can both write to owner-only tables.
    const adminAllowed = await call("maya@acme.com", "app.table.insert", {
      table: "executive_targets",
      record: { quarter: "Q3", goal: 400_000 },
    });
    expect(adminAllowed.ok).toBe(true);

    const ownerAllowed = await call("omar@acme.com", "app.table.insert", {
      table: "executive_targets",
      record: { quarter: "Q4", goal: 500_000 },
    });
    expect(ownerAllowed.ok).toBe(true);
  });

  it("knows the owner of an owner-only table whatever the case of their email", async () => {
    const file = join(repo.repoDir, "apps/retention-crm/app.yaml");
    const text = await Bun.file(file).text();
    await Bun.write(file, text.replace("owner: omar@acme.com", "owner: Omar@acme.com"));
    const insert = async (email: string) =>
      call(email, "app.table.insert", {
        table: "executive_targets",
        record: { quarter: "Q4", goal: 1 },
      });
    expect(await insert("omar@acme.com")).toMatchObject({ ok: true });
    expect(await insert("li@acme.com")).toMatchObject({ ok: false, error: { code: "forbidden" } });
  });

  it("isolates draft scratch records from live records and clears them on app.discard", async () => {
    await call("omar@acme.com", "app.table.insert", {
      table: "winback_notes",
      record: { customer_key: "cust_live", note: "Live note" },
    });

    await call("omar@acme.com", "app.custom.edit", {
      files: { "src/App.tsx": "export default function App() { return <main>v2</main>; }\n" },
    });

    await call("omar@acme.com", "app.table.insert", {
      table: "winback_notes",
      record: { customer_key: "cust_draft", note: "Scratch note" },
      draft: true,
    });

    const live = await call("omar@acme.com", "app.table.find", { table: "winback_notes" });
    expect(live).toMatchObject({
      ok: true,
      result: { scope: "live", records: [{ data: { customer_key: "cust_live" } }] },
    });

    const discarded = await call("omar@acme.com", "app.discard", {});
    expect(discarded.ok).toBe(true);

    // Start a fresh draft and confirm the discarded scratch rows were cleared while live stays intact.
    await call("omar@acme.com", "app.custom.edit", {
      files: { "src/App.tsx": "export default function App() { return <main>v3</main>; }\n" },
    });
    const draftAfter = await call("omar@acme.com", "app.table.find", {
      table: "winback_notes",
      draft: true,
    });
    expect(draftAfter).toMatchObject({ ok: true, result: { scope: "draft", records: [] } });
    const liveAfter = await call("omar@acme.com", "app.table.find", { table: "winback_notes" });
    expect(liveAfter).toMatchObject({
      ok: true,
      result: { scope: "live", records: [{ data: { customer_key: "cust_live" } }] },
    });
  });

  it("clears draft scratch state on app.publish and clears all app state on app.remove", async () => {
    await call("omar@acme.com", "app.custom.pref.set", { key: "theme", value: "dark" });
    await call("omar@acme.com", "app.table.insert", {
      table: "winback_notes",
      record: { customer_key: "cust_live", note: "Persisted live note" },
    });

    await call("omar@acme.com", "app.custom.edit", {
      files: { "src/App.tsx": "export default function App() { return <main>v2</main>; }\n" },
    });
    await call("omar@acme.com", "app.table.insert", {
      table: "winback_notes",
      record: { customer_key: "cust_scratch", note: "Draft only" },
      draft: true,
    });
    // Any editor may publish a shared app, not only its owner.
    const pub = await call("li@acme.com", "app.publish", {});
    expect(pub.ok).toBe(true);

    // Next draft starts with empty scratch state, while live state stayed intact.
    await call("omar@acme.com", "app.custom.edit", {
      files: { "src/App.tsx": "export default function App() { return <main>v3</main>; }\n" },
    });
    expect(
      await call("omar@acme.com", "app.table.find", { table: "winback_notes", draft: true }),
    ).toMatchObject({ ok: true, result: { records: [] } });
    expect(await call("omar@acme.com", "app.table.find", { table: "winback_notes" })).toMatchObject(
      {
        ok: true,
        result: { scope: "live", records: [{ data: { customer_key: "cust_live" } }] },
      },
    );
    await call("omar@acme.com", "app.discard", {});

    // Removing the app wipes live preferences & records so a recreated app with the same id starts clean.
    const removed = await call("omar@acme.com", "app.remove", { confirm: true });
    expect(removed.ok).toBe(true);

    await repo.run("omar@acme.com", "app.custom.create", {
      app: "retention-crm",
      title: "Fresh Retention CRM",
      capabilities: { preferences: true, tables: ["winback_notes"] },
      files: { "src/App.tsx": APP_TSX, "tables/winback_notes.yaml": NOTES_SCHEMA },
    });
    await call("omar@acme.com", "app.publish", {});
    expect(await call("omar@acme.com", "app.custom.pref.get", { key: "theme" })).toEqual({
      ok: true,
      result: { key: "theme", value: null },
    });
    expect(await call("omar@acme.com", "app.table.find", { table: "winback_notes" })).toMatchObject(
      { ok: true, result: { records: [] } },
    );
  });
});

describe("conservative PII sharing boundary for custom apps with shared tables", () => {
  let piiCube: FakeCube;

  beforeAll(async () => {
    piiCube = await startFakeCube();
    piiCube.members.set("everyone", [
      { name: "customers.count", kind: "measure" },
      { name: "customers.customer_key", kind: "dimension" },
    ]);
    piiCube.members.set("pii", [{ name: "customers.email", kind: "dimension" }]);
  });

  afterAll(() => {
    piiCube.close();
  });

  const accessNames = {
    groups: ["everyone", "support", "pii"],
    scopes: ["pii"],
    carried: new Map<string, readonly string[]>([["support", ["pii"]]]),
    people: new Map<string, readonly string[]>([["vera@acme.com", ["everyone", "support", "pii"]]]),
  };

  function customAppWithPii(
    tables: readonly string[],
    visibility: "workspace" | "restricted",
  ): App {
    return {
      id: "crm",
      title: "CRM",
      owner: "omar@acme.com",
      layout: [],
      access:
        visibility === "workspace"
          ? { visibility: "workspace" }
          : { visibility: "restricted", groups: ["support"] },
      datasets: {
        customers: {
          measures: ["customers.count"],
          dimensions: ["customers.customer_key", "customers.email"],
        },
      },
      custom: {
        version: 1,
        runtime: "v1",
        entry: "src/App.tsx",
        capabilities: {
          datasets: ["customers"],
          ...(tables.length > 0 ? { tables: [...tables] } : {}),
        },
      },
    };
  }

  it("blocks sharing a custom app that combines pii reads with shared tables to groups without pii", async () => {
    const readOnly = await checkSharing(
      customAppWithPii([], "workspace"),
      piiCube.cube,
      accessNames,
    );
    expect(readOnly.problems).toEqual([]);
    expect(readOnly.restricted.length).toBeGreaterThan(0);

    const withTablesWorkspace = await checkSharing(
      customAppWithPii(["winback_notes"], "workspace"),
      piiCube.cube,
      accessNames,
    );
    expect(withTablesWorkspace.problems).toHaveLength(1);
    expect(withTablesWorkspace.problems[0]).toMatch(/shared tables.*customers\.email/i);

    const withTablesScopedGroup = await checkSharing(
      customAppWithPii(["winback_notes"], "restricted"),
      piiCube.cube,
      accessNames,
    );
    expect(withTablesScopedGroup.problems).toEqual([]);
    expect(withTablesScopedGroup.restricted).toEqual([]);
  });

  describe("where the owner can't see what the app reads", () => {
    const reads = /owner omar@acme\.com can't see/;
    const withOmar = (names: readonly string[]) => ({
      ...accessNames,
      people: new Map([...accessNames.people, ["omar@acme.com", names]]),
    });
    const app = customAppWithPii(["winback_notes"], "restricted");

    it("blocks sharing it with a group that can", async () => {
      const { problems } = await checkSharing(app, piiCube.cube, withOmar(["everyone"]));
      expect(problems).toHaveLength(1);
      expect(problems[0]).toMatch(reads);
      const fine = { problems: [], restricted: [] };
      expect(await checkSharing(app, piiCube.cube, withOmar(["everyone", "pii"]))).toEqual(fine);
      const readOnly = customAppWithPii([], "restricted");
      const review = await checkSharing(readOnly, piiCube.cube, withOmar(["everyone"]));
      expect(review.problems).toEqual([]);
    });

    it("refuses it in app.set, for sharing and for a new owner", async () => {
      const cube = await startFakeCube();
      cube.members.set("everyone", [
        { name: "customers.email", kind: "dimension", meta: { pii: true } },
      ]);
      const ACCESS = `people:
  - { email: maya@acme.com, role: editor, admin: true }
  - { email: omar@acme.com, role: editor }
  - { email: vera@acme.com, role: editor, groups: [support] }
groups:
  support: { about: Customer care, scopes: [pii] }
`;
      await writeFile(join(repo.repoDir, "access.yaml"), ACCESS);
      await git(repo.repoDir, ["commit", "--quiet", "--all", "--message", "Change access"]);
      const run = async (email: string, name: string, input: object) =>
        runCommand(
          name,
          { app: "crm", ...input },
          { ...repo.as("omar@acme.com"), person: findPerson(ACCESS, email), cube: cube.cube },
        );
      const created = await run("omar@acme.com", "app.custom.create", {
        title: "CRM",
        capabilities: { queries: ["customers.email"], tables: ["feedback_votes"] },
        files: { "src/App.tsx": APP_TSX, "tables/feedback_votes.yaml": VIEWER_WRITE_SCHEMA },
      });
      expect(created).toMatchObject({ ok: true });
      expect(await run("omar@acme.com", "app.publish", { version: 1 })).toMatchObject({ ok: true });

      const support = { visibility: "restricted", groups: ["support"] };
      const message: unknown = expect.stringMatching(reads);
      const refused = { ok: false, error: { message } };
      expect(await run("omar@acme.com", "app.set", support)).toMatchObject(refused);
      const toVera = { ...support, owner: "vera@acme.com" };
      expect(await run("maya@acme.com", "app.set", toVera)).toMatchObject({ ok: true });
      const toOmar = { owner: "omar@acme.com" };
      expect(await run("maya@acme.com", "app.set", toOmar)).toMatchObject(refused);
      const taken = { ...toOmar, visibility: "restricted" };
      expect(await run("maya@acme.com", "app.set", taken)).toMatchObject(refused);
      cube.close();
    });
  });

  describe("where the model flags the member as personal data, which everyone sees masked", () => {
    let flagged: FakeCube;

    beforeAll(async () => {
      flagged = await startFakeCube();
      flagged.members.set("everyone", [
        { name: "customers.count", kind: "measure" },
        { name: "customers.customer_key", kind: "dimension" },
        { name: "customers.email", kind: "dimension", meta: { pii: true } },
      ]);
    });

    afterAll(() => {
      flagged.close();
    });

    const review = async (tables: string[], visibility: "workspace" | "restricted") =>
      checkSharing(customAppWithPii(tables, visibility), flagged.cube, accessNames);

    it("blocks sharing it beside shared tables with people without pii", async () => {
      const { problems, restricted } = await review(["winback_notes"], "workspace");
      expect(problems).toHaveLength(1);
      expect(problems[0]).toMatch(/shared tables.*customers\.email/i);
      expect(restricted).toEqual([]);
    });

    it("allows a group that carries pii, and an app with no shared tables", async () => {
      const fine = { problems: [], restricted: [] };
      expect(await review(["winback_notes"], "restricted")).toEqual(fine);
      expect(await review([], "workspace")).toEqual(fine);
    });

    it("refuses it at publish as well", async () => {
      const context = { ...repo.as("omar@acme.com"), cube: flagged.cube };
      const app = customAppWithPii(["winback_notes"], "workspace");
      const problems = await appCubeProblems(context, app);
      expect(problems).toHaveLength(1);
      expect(problems[0]).toMatch(/shared tables.*customers\.email/i);
    });
  });
});
