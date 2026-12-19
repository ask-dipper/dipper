// Tests for custom app per-user preference and shared operational table stores (memory & SQL).
import { describe, expect, it } from "bun:test";
import type { Queries, Sql } from "../../db/sql.ts";
import { sqlCustomState } from "./state-sql.ts";
import { memoryCustomState } from "./state-store.ts";

describe("memoryCustomState", () => {
  it("isolates preferences by person and by live vs draft scope", async () => {
    const store = memoryCustomState();
    const mayaLive = {
      appId: "crm",
      scope: "live",
      person: "maya@acme.com",
      key: "theme",
    } as const;
    const samLive = { appId: "crm", scope: "live", person: "sam@acme.com", key: "theme" } as const;
    const mayaDraft = {
      appId: "crm",
      scope: "draft",
      person: "maya@acme.com",
      key: "theme",
    } as const;

    expect(await store.getPreference(mayaLive)).toBeNull();
    await store.setPreference(mayaLive, { dark: true }, "2026-04-01T10:00:00.000Z");
    await store.setPreference(mayaDraft, { dark: false }, "2026-04-01T10:01:00.000Z");

    expect(await store.getPreference(mayaLive)).toEqual({ dark: true });
    expect(await store.getPreference(samLive)).toBeNull();
    expect(await store.getPreference(mayaDraft)).toEqual({ dark: false });

    await store.clearDraftScope("crm");
    expect(await store.getPreference(mayaDraft)).toBeNull();
    expect(await store.getPreference(mayaLive)).toEqual({ dark: true });
  });

  it("supports insert, exact-match find, optimistic concurrency update, delete, and draft isolation", async () => {
    const store = memoryCustomState();
    const first = await store.insertRecord({
      appId: "crm",
      scope: "live",
      table: "notes",
      id: "n1",
      entityKey: "cust_1",
      data: { customer_key: "cust_1", stage: "outreach", note: "Called" },
      person: "maya@acme.com",
      at: "2026-04-01T10:00:00.000Z",
    });
    const draft = await store.insertRecord({
      appId: "crm",
      scope: "draft",
      table: "notes",
      id: "d1",
      entityKey: "cust_1",
      data: { customer_key: "cust_1", stage: "new", note: "Draft scratch" },
      person: "maya@acme.com",
      at: "2026-04-01T10:05:00.000Z",
    });
    expect(first.version).toBe(1);
    expect(draft.id).toBe("d1");

    const liveRows = await store.findRecords({
      appId: "crm",
      scope: "live",
      table: "notes",
      filter: { stage: "outreach" },
      limit: 50,
    });
    expect(liveRows).toHaveLength(1);
    expect(liveRows[0]?.id).toBe("n1");

    const conflict = await store.updateRecord({
      appId: "crm",
      scope: "live",
      table: "notes",
      id: "n1",
      entityKey: "cust_1",
      data: { customer_key: "cust_1", stage: "replied", note: "Updated" },
      person: "sam@acme.com",
      at: "2026-04-01T10:10:00.000Z",
      expectedVersion: 99,
    });
    expect(conflict).toEqual({ status: "conflict" });

    const updated = await store.updateRecord({
      appId: "crm",
      scope: "live",
      table: "notes",
      id: "n1",
      entityKey: "cust_1",
      data: { customer_key: "cust_1", stage: "replied", note: "Updated" },
      person: "sam@acme.com",
      at: "2026-04-01T10:10:00.000Z",
      expectedVersion: 1,
    });
    expect(updated).toMatchObject({
      status: "ok",
      record: {
        version: 2,
        updatedBy: "sam@acme.com",
        createdBy: "maya@acme.com",
      },
    });

    await store.clearDraftScope("crm");
    expect(
      await store.findRecords({ appId: "crm", scope: "draft", table: "notes", limit: 10 }),
    ).toEqual([]);
    expect(
      await store.deleteRecord({ appId: "crm", scope: "live", table: "notes", id: "n1" }),
    ).toBe(true);
    expect(
      await store.deleteRecord({ appId: "crm", scope: "live", table: "notes", id: "n1" }),
    ).toBe(false);
  });
});

describe("sqlCustomState", () => {
  it("queries custom_apps schema with JSONB parameters and distinguishes conflict vs not_found", async () => {
    const calls: { readonly text: string; readonly values?: readonly unknown[] }[] = [];
    let existsOnSelect = true;
    const query: Queries["query"] = async (text, values) => {
      calls.push({ text, ...(values === undefined ? {} : { values }) });
      if (text.includes("FROM custom_apps.preference")) {
        return Promise.resolve({ rows: [{ value: { discount: 15 } }] });
      }
      if (text.startsWith("INSERT INTO custom_apps.record")) {
        return Promise.resolve({
          rows: [
            {
              id: "r1",
              version: 1,
              data: { note: "hi" },
              createdBy: "maya@acme.com",
              createdAt: "2026-04-01T10:00:00.000Z",
              updatedBy: "maya@acme.com",
              updatedAt: "2026-04-01T10:00:00.000Z",
            },
          ],
        });
      }
      if (text.startsWith("UPDATE custom_apps.record")) {
        return Promise.resolve({ rows: [] });
      }
      if (text.startsWith("SELECT id FROM custom_apps.record")) {
        return Promise.resolve({ rows: existsOnSelect ? [{ id: "r1" }] : [] });
      }
      return Promise.resolve({ rows: [] });
    };
    const sql: Sql = { query, transaction: async (work) => work({ query }) };
    const store = sqlCustomState(sql);

    expect(
      await store.getPreference({
        appId: "crm",
        scope: "live",
        person: "maya@acme.com",
        key: "defaults",
      }),
    ).toEqual({ discount: 15 });

    const inserted = await store.insertRecord({
      appId: "crm",
      scope: "live",
      table: "notes",
      id: "r1",
      entityKey: "cust_1",
      data: { note: "hi" },
      person: "maya@acme.com",
      at: "2026-04-01T10:00:00.000Z",
    });
    expect(inserted.id).toBe("r1");

    const conflict = await store.updateRecord({
      appId: "crm",
      scope: "live",
      table: "notes",
      id: "r1",
      entityKey: "cust_1",
      data: { note: "edited" },
      person: "maya@acme.com",
      at: "2026-04-01T10:01:00.000Z",
      expectedVersion: 1,
    });
    expect(conflict).toEqual({ status: "conflict" });

    existsOnSelect = false;
    const missing = await store.updateRecord({
      appId: "crm",
      scope: "live",
      table: "notes",
      id: "r1",
      entityKey: "cust_1",
      data: { note: "edited" },
      person: "maya@acme.com",
      at: "2026-04-01T10:01:00.000Z",
      expectedVersion: 1,
    });
    expect(missing).toEqual({ status: "not_found" });

    await store.clearDraftScope("crm");
    expect(calls.some((c) => c.text.includes("DELETE FROM custom_apps.preference"))).toBe(true);
    expect(calls.some((c) => c.text.includes("DELETE FROM custom_apps.record"))).toBe(true);

    calls.length = 0;
    await store.clearApp("crm");
    expect(calls.map((c) => c.text)).toEqual([
      "DELETE FROM custom_apps.preference WHERE app_id = $1",
      "DELETE FROM custom_apps.record WHERE app_id = $1",
    ]);
  });
});
