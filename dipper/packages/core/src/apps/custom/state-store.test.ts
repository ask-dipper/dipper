// Tests for custom app per-user preference and shared operational table stores (memory & SQL).
import { describe, expect, it } from "bun:test";
import type { Queries, Sql } from "../../db/sql.ts";
import { sqlCustomState } from "./state-sql.ts";
import {
  CUSTOM_RECORD_ANSWERS,
  playCustomRecords,
  playPreferences,
  PREFERENCE_ANSWERS,
} from "../../test/store-scenarios.ts";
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
});

it("copies, keeps, restores, and forgets draft records in memory", async () => {
  expect(await playCustomRecords(memoryCustomState())).toMatchObject(CUSTOM_RECORD_ANSWERS);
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

    const record = {
      appId: "crm",
      scope: "live",
      table: "notes",
      id: "r1",
      entityKey: "cust_1",
      data: { note: "hi" },
      person: "maya@acme.com",
      at: "2026-04-01T10:00:00.000Z",
    } as const;
    const edit = { ...record, data: { note: "edited" }, expectedVersion: 1 };
    expect((await store.insertRecord(record)).id).toBe("r1");
    expect(await store.updateRecord(edit)).toEqual({ status: "conflict" });
    existsOnSelect = false;
    expect(await store.updateRecord(edit)).toEqual({ status: "not_found" });

    await store.clearDraftScope("crm");
    expect(calls.some((c) => c.text.includes("DELETE FROM custom_apps.preference"))).toBe(true);
    expect(calls.some((c) => c.text.includes("DELETE FROM custom_apps.record"))).toBe(true);

    calls.length = 0;
    await store.clearApp("crm", "maya@acme.com");
    expect(calls[0]?.text).toBe("DELETE FROM custom_apps.preference WHERE app_id = $1");
    expect(calls[1]?.text).toStartWith("DELETE FROM custom_apps.record");
    expect(calls.map((c) => c.values)).toEqual([["crm"], ["crm", "maya@acme.com"]]);
  });
});

it("clears a person's preferences and keeps those of drafts under another name", async () => {
  expect(await playPreferences(memoryCustomState())).toEqual(PREFERENCE_ANSWERS);
});
