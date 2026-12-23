// Tests for custom app personal preferences, shared operational tables, draft scratch isolation,
// chat-surface queries, and conservative PII sharing rules (concept/custom-apps.md).
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "bun:test";
import type { App } from "@dipper/contracts";
import { Value } from "typebox/value";
import {
  CustomRecord,
  memoryCustomState,
  type CustomAppStateStore,
} from "../apps/custom/state-store.ts";
import { checkSharing } from "../apps/validate.ts";
import type { Context } from "../command.ts";
import { startFakeCube, type FakeCube } from "../cube/fake.ts";
import { runCommand } from "../registry.ts";
import { draftsRepo, salesCube, type DraftsRepo } from "../test/drafts-repo.ts";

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

function ctxFor(email: string, surface?: Context["surface"]): Context {
  const base = repo.as(email);
  return {
    ...base,
    ...(surface === undefined ? {} : { surface }),
    customState,
  };
}

beforeEach(async () => {
  repo = await draftsRepo(fake.cube);
  customState = memoryCustomState();
  await repo.run("omar@acme.com", "app.custom.create", {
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
  const pub = await repo.run("omar@acme.com", "app.publish", { app: "retention-crm", version: 1 });
  if (!pub.ok) {
    throw new Error("Setup publish failed");
  }
  const shared = await repo.run("omar@acme.com", "app.set", {
    app: "retention-crm",
    visibility: "workspace",
  });
  if (!shared.ok) {
    throw new Error("Setup share failed");
  }
});

describe("app.custom.pref.*", () => {
  it("stores preferences per user, allows viewers to save their own, and isolates drafts", async () => {
    const empty = await runCommand(
      "app.custom.pref.get",
      { app: "retention-crm", key: "theme" },
      ctxFor("sam@acme.com"),
    );
    expect(empty).toEqual({ ok: true, result: { key: "theme", value: null } });

    const setSam = await runCommand(
      "app.custom.pref.set",
      { app: "retention-crm", key: "theme", value: { dark: true } },
      ctxFor("sam@acme.com"),
    );
    expect(setSam).toEqual({ ok: true, result: { key: "theme", value: { dark: true } } });

    const readOmar = await runCommand(
      "app.custom.pref.get",
      { app: "retention-crm", key: "theme" },
      ctxFor("omar@acme.com"),
    );
    expect(readOmar).toEqual({ ok: true, result: { key: "theme", value: null } });

    // Clearing with null removes the stored preference.
    await runCommand(
      "app.custom.pref.set",
      { app: "retention-crm", key: "theme", value: null },
      ctxFor("sam@acme.com"),
    );
    const cleared = await runCommand(
      "app.custom.pref.get",
      { app: "retention-crm", key: "theme" },
      ctxFor("sam@acme.com"),
    );
    expect(cleared).toEqual({ ok: true, result: { key: "theme", value: null } });
  });

  it("refuses preferences when capabilities.preferences is not enabled", async () => {
    await repo.run("omar@acme.com", "app.custom.create", {
      app: "stateless",
      title: "Stateless",
      capabilities: {},
      files: { "src/App.tsx": APP_TSX },
    });
    const res = await runCommand(
      "app.custom.pref.set",
      { app: "stateless", key: "theme", value: "dark", draft: true },
      ctxFor("omar@acme.com"),
    );
    expect(res).toMatchObject({ ok: false, error: { code: "forbidden" } });
  });
});

describe("app.table.*", () => {
  it("validates schemas, applies defaults, enforces optimistic concurrency, and supports chat queries", async () => {
    const bad = await runCommand(
      "app.table.insert",
      {
        app: "retention-crm",
        table: "winback_notes",
        record: { customer_key: "cust_1", stage: "invalid_stage", note: "Hello" },
      },
      ctxFor("omar@acme.com"),
    );
    expect(bad).toMatchObject({ ok: false, error: { code: "invalid_input" } });

    const inserted = await runCommand(
      "app.table.insert",
      {
        app: "retention-crm",
        table: "winback_notes",
        record: { customer_key: "cust_1", note: "Sent 15% winback offer" },
      },
      ctxFor("omar@acme.com"),
    );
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
    const found = await runCommand(
      "app.table.find",
      { app: "retention-crm", table: "winback_notes", filter: { customer_key: "cust_1" } },
      ctxFor("sam@acme.com", { name: "chat" }),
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
      await runCommand(
        "app.table.find",
        { app: "retention-crm", table: "winback_notes", filter: { customer_key: "cust_2" } },
        ctxFor("sam@acme.com"),
      ),
    ).toMatchObject({ ok: true, result: { records: [] } });

    // Stale version update returns conflict; matching version increments version and updates updatedBy.
    const stale = await runCommand(
      "app.table.update",
      {
        app: "retention-crm",
        table: "winback_notes",
        id: inserted.result.id,
        patch: { stage: "replied" },
        version: 99,
      },
      ctxFor("maya@acme.com"),
    );
    expect(stale).toMatchObject({ ok: false, error: { code: "conflict" } });

    const updated = await runCommand(
      "app.table.update",
      {
        app: "retention-crm",
        table: "winback_notes",
        id: inserted.result.id,
        patch: { stage: "replied", attempts: 2 },
        version: 1,
      },
      ctxFor("maya@acme.com"),
    );
    expect(updated).toMatchObject({
      ok: true,
      result: {
        version: 2,
        createdBy: "omar@acme.com",
        updatedBy: "maya@acme.com",
        data: { stage: "replied", attempts: 2 },
      },
    });

    const { id } = inserted.result;
    const remove = async () =>
      runCommand(
        "app.table.delete",
        { app: "retention-crm", table: "winback_notes", id },
        ctxFor("omar@acme.com"),
      );
    expect(await remove()).toEqual({ ok: true, result: { deleted: true, id } });
    expect(await remove()).toMatchObject({ ok: false, error: { code: "not_found" } });
  });

  it("enforces table write policies (viewers vs editors vs owner)", async () => {
    const viewerBlocked = await runCommand(
      "app.table.insert",
      {
        app: "retention-crm",
        table: "winback_notes",
        record: { customer_key: "cust_2", note: "Should fail" },
      },
      ctxFor("sam@acme.com"),
    );
    expect(viewerBlocked).toMatchObject({ ok: false, error: { code: "forbidden" } });

    const viewerAllowed = await runCommand(
      "app.table.insert",
      { app: "retention-crm", table: "feedback_votes", record: { topic: "dark-mode" } },
      ctxFor("sam@acme.com"),
    );
    expect(viewerAllowed.ok).toBe(true);

    // li@acme.com is a non-admin editor, not the owner (omar@acme.com).
    const nonOwnerBlocked = await runCommand(
      "app.table.insert",
      {
        app: "retention-crm",
        table: "executive_targets",
        record: { quarter: "Q4", goal: 500_000 },
      },
      ctxFor("li@acme.com"),
    );
    expect(nonOwnerBlocked).toMatchObject({ ok: false, error: { code: "forbidden" } });

    // Admin (maya@acme.com) and owner (omar@acme.com) can both write to owner-only tables.
    const adminAllowed = await runCommand(
      "app.table.insert",
      {
        app: "retention-crm",
        table: "executive_targets",
        record: { quarter: "Q3", goal: 400_000 },
      },
      ctxFor("maya@acme.com"),
    );
    expect(adminAllowed.ok).toBe(true);

    const ownerAllowed = await runCommand(
      "app.table.insert",
      {
        app: "retention-crm",
        table: "executive_targets",
        record: { quarter: "Q4", goal: 500_000 },
      },
      ctxFor("omar@acme.com"),
    );
    expect(ownerAllowed.ok).toBe(true);
  });

  it("isolates draft scratch records from live records and clears them on app.discard", async () => {
    await runCommand(
      "app.table.insert",
      {
        app: "retention-crm",
        table: "winback_notes",
        record: { customer_key: "cust_live", note: "Live note" },
      },
      ctxFor("omar@acme.com"),
    );

    await repo.run("omar@acme.com", "app.custom.edit", {
      app: "retention-crm",
      files: { "src/App.tsx": "export default function App() { return <main>v2</main>; }\n" },
    });

    await runCommand(
      "app.table.insert",
      {
        app: "retention-crm",
        table: "winback_notes",
        record: { customer_key: "cust_draft", note: "Scratch note" },
        draft: true,
      },
      ctxFor("omar@acme.com"),
    );

    const live = await runCommand(
      "app.table.find",
      { app: "retention-crm", table: "winback_notes" },
      ctxFor("omar@acme.com"),
    );
    expect(live).toMatchObject({
      ok: true,
      result: { scope: "live", records: [{ data: { customer_key: "cust_live" } }] },
    });

    const discarded = await runCommand(
      "app.discard",
      { app: "retention-crm" },
      ctxFor("omar@acme.com"),
    );
    expect(discarded.ok).toBe(true);

    // Start a fresh draft and confirm the discarded scratch rows were cleared while live stays intact.
    await repo.run("omar@acme.com", "app.custom.edit", {
      app: "retention-crm",
      files: { "src/App.tsx": "export default function App() { return <main>v3</main>; }\n" },
    });
    const draftAfter = await runCommand(
      "app.table.find",
      { app: "retention-crm", table: "winback_notes", draft: true },
      ctxFor("omar@acme.com"),
    );
    expect(draftAfter).toMatchObject({ ok: true, result: { scope: "draft", records: [] } });
    const liveAfter = await runCommand(
      "app.table.find",
      { app: "retention-crm", table: "winback_notes" },
      ctxFor("omar@acme.com"),
    );
    expect(liveAfter).toMatchObject({
      ok: true,
      result: { scope: "live", records: [{ data: { customer_key: "cust_live" } }] },
    });
  });

  it("clears draft scratch state on app.publish and clears all app state on app.remove", async () => {
    await runCommand(
      "app.custom.pref.set",
      { app: "retention-crm", key: "theme", value: "dark" },
      ctxFor("omar@acme.com"),
    );
    await runCommand(
      "app.table.insert",
      {
        app: "retention-crm",
        table: "winback_notes",
        record: { customer_key: "cust_live", note: "Persisted live note" },
      },
      ctxFor("omar@acme.com"),
    );

    await repo.run("omar@acme.com", "app.custom.edit", {
      app: "retention-crm",
      files: { "src/App.tsx": "export default function App() { return <main>v2</main>; }\n" },
    });
    await runCommand(
      "app.table.insert",
      {
        app: "retention-crm",
        table: "winback_notes",
        record: { customer_key: "cust_scratch", note: "Draft only" },
        draft: true,
      },
      ctxFor("omar@acme.com"),
    );
    const pub = await runCommand("app.publish", { app: "retention-crm" }, ctxFor("omar@acme.com"));
    expect(pub.ok).toBe(true);

    // Next draft starts with empty scratch state, while live state stayed intact.
    await repo.run("omar@acme.com", "app.custom.edit", {
      app: "retention-crm",
      files: { "src/App.tsx": "export default function App() { return <main>v3</main>; }\n" },
    });
    expect(
      await runCommand(
        "app.table.find",
        { app: "retention-crm", table: "winback_notes", draft: true },
        ctxFor("omar@acme.com"),
      ),
    ).toMatchObject({ ok: true, result: { records: [] } });
    await runCommand("app.discard", { app: "retention-crm" }, ctxFor("omar@acme.com"));

    // Removing the app wipes live preferences & records so a recreated app with the same id starts clean.
    const removed = await runCommand(
      "app.remove",
      { app: "retention-crm", confirm: true },
      ctxFor("omar@acme.com"),
    );
    expect(removed.ok).toBe(true);

    await repo.run("omar@acme.com", "app.custom.create", {
      app: "retention-crm",
      title: "Fresh Retention CRM",
      capabilities: { preferences: true, tables: ["winback_notes"] },
      files: { "src/App.tsx": APP_TSX, "tables/winback_notes.yaml": NOTES_SCHEMA },
    });
    await runCommand("app.publish", { app: "retention-crm" }, ctxFor("omar@acme.com"));
    expect(
      await runCommand(
        "app.custom.pref.get",
        { app: "retention-crm", key: "theme" },
        ctxFor("omar@acme.com"),
      ),
    ).toEqual({ ok: true, result: { key: "theme", value: null } });
    expect(
      await runCommand(
        "app.table.find",
        { app: "retention-crm", table: "winback_notes" },
        ctxFor("omar@acme.com"),
      ),
    ).toMatchObject({ ok: true, result: { records: [] } });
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
});
