import { describe, expect, it } from "vitest";
import { libraryFixture } from "../test/library.ts";
import { NoteDetail, type NoteInput } from "../notes/schema.ts";
import { answer } from "../test/result.ts";
import { NOW } from "./client-repo.ts";

const personal: NoteInput = {
  home: "personal",
  type: "Preference",
  title: "Trading report",
  body: "**Start** with exceptions.",
  inclusion: "Always include",
  days: 30,
  onChange: false,
};
const brand: NoteInput = {
  ...personal,
  title: "Refund date",
  type: "Decision",
  body: "Count refunds when processed.",
  home: "standalone",
  inclusion: "Reference",
};
const missing = { ok: false, error: { code: "not_found" } };

describe("Context notes", () => {
  it("keeps personal Markdown, evidence, history, discovery and exports private, including from admins", async () => {
    const { call } = await libraryFixture();
    const note = answer(NoteDetail, await call("sam", "note.save", personal));
    expect(note).toMatchObject({
      status: "Unverified",
      version: 1,
      revision: 1,
      createdBy: "sam@acme.com",
      createdAt: NOW,
      approvedBy: "sam@acme.com",
    });
    const { id, version } = note;
    await expect(
      call("sam", "note.list", { text: "ExcepTions", visibility: "Personal", type: "Preference" }),
    ).resolves.toMatchObject({ ok: true, result: { notes: [{ id }] } });
    await expect(call("sam", "note.export", { id })).resolves.toMatchObject({
      ok: true,
      result: { markdown: personal.body },
    });
    await expect(call("sam", "note.export", {})).resolves.toMatchObject({
      ok: true,
      result: { markdown: "" },
    });
    for (const who of ["li", "maya", "omar"]) {
      await expect(call(who, "note.list")).resolves.toMatchObject({
        ok: true,
        result: { notes: [] },
      });
      for (const [name, input] of Object.entries({
        get: { id },
        export: { id },
        remove: { id, version },
        save: { ...brand, id, version },
        verify: { id, version, evidence: "Reviewed" },
        dispute: { id, version, evidence: "Wrong" },
      })) {
        await expect(call(who, `note.${name}`, input)).resolves.toMatchObject(missing);
      }
    }
  });
  it("limits workspace edits, moves only after review, and keeps formerly private revisions private", async () => {
    const { call } = await libraryFixture();
    await expect(call("li", "note.save", brand)).resolves.toMatchObject({
      ok: false,
      error: { code: "forbidden" },
    });
    const first = answer(
      NoteDetail,
      await call("omar", "note.save", { ...brand, home: "personal", body: "Personal draft" }),
    );
    const move = { ...brand, id: first.id, version: first.version };
    await expect(call("omar", "note.save", move)).resolves.toMatchObject({
      ok: false,
      error: { code: "invalid_input" },
    });
    const shared = answer(
      NoteDetail,
      await call("omar", "note.save", { ...move, confirmMove: true }),
    );
    expect(shared.history).toHaveLength(1);
    const read = answer(NoteDetail, await call("sam", "note.get", { id: first.id }));
    expect(read).toMatchObject({
      home: "standalone",
      canEdit: false,
      history: [],
      body: brand.body,
    });
    const target = { id: shared.id, version: shared.version };
    await expect(call("sam", "note.remove", target)).resolves.toMatchObject({
      ok: false,
      error: { code: "forbidden" },
    });
    await expect(call("maya", "note.remove", target)).resolves.toMatchObject({ ok: true });
    await expect(call("omar", "note.get", { id: first.id })).resolves.toMatchObject(missing);
  });
  it.each([7, 30, 90, 180, 17])("expires verification exactly after %i days", async (days) => {
    const { call } = await libraryFixture();
    const { id, version } = answer(NoteDetail, await call("maya", "note.save", { ...brand, days }));
    const verified = answer(
      NoteDetail,
      await call("maya", "note.verify", { id, version, evidence: "Matched the payout report." }),
    );
    const expiry = Date.parse(NOW) + days * 86400000;
    expect(verified).toMatchObject({
      status: "Verified",
      revision: 1,
      checks: [{ by: "maya@acme.com", expiresAt: new Date(expiry).toISOString() }],
    });
    for (const [ms, status] of [
      [-1, "Verified"],
      [0, "Stale"],
    ] as const) {
      await expect(
        call("sam", "note.list", { status }, { now: () => new Date(expiry + ms) }),
      ).resolves.toMatchObject({ ok: true, result: { notes: [{ id, status }] } });
    }
  });
  it("retains the checked claim after a dispute and a correction, and rejects a lost update", async () => {
    const { call } = await libraryFixture();
    const { id, version } = answer(NoteDetail, await call("maya", "note.save", brand));
    await expect(
      call("maya", "note.verify", { id, version, evidence: " " }),
    ).resolves.toMatchObject({ ok: false });
    const verified = answer(
      NoteDetail,
      await call("maya", "note.verify", { id, version, evidence: "January ledger" }),
    );
    const disputed = answer(
      NoteDetail,
      await call("omar", "note.dispute", {
        id,
        version: verified.version,
        evidence: "A later ledger contradicts this.",
      }),
    );
    expect(disputed.status).toBe("Disputed");
    const revised = {
      ...brand,
      id,
      version: disputed.version,
      body: "Reconcile on the payout date.",
    };
    const saved = answer(NoteDetail, await call("maya", "note.save", revised));
    expect(saved).toMatchObject({
      status: "Unverified",
      revision: 2,
      checks: [],
      history: [
        { body: brand.body, checks: [{ evidence: "January ledger" }, { kind: "Disputed" }] },
      ],
    });
    await expect(call("omar", "note.save", revised)).resolves.toMatchObject({
      ok: false,
      error: { code: "conflict" },
    });
  });
  it("refuses custom types, permanent verification and shared preferences", async () => {
    const { call } = await libraryFixture();
    for (const patch of [
      { days: 181 },
      { days: "forever" },
      { days: 0 },
      { days: 0.5 },
      { type: "Custom" },
      { type: "Preference" },
    ]) {
      await expect(call("maya", "note.save", { ...brand, ...patch })).resolves.toMatchObject({
        ok: false,
        error: { code: "invalid_input" },
      });
    }
  });
});
