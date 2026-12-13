import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "bun:test";
import { libraryFixture } from "../test/library.ts";
import { answer } from "../test/result.ts";
import { ACCESS } from "./client-repo.ts";
import { RequestPreview, RequestView } from "../discover/request-schema.ts";

const dependency = "Inventory";
it("names the recipients first and keeps a single durable request across retries, chat and Library", async () => {
  const { call } = await libraryFixture();
  const plan = answer(RequestPreview, await call("sam", "request.preview", { dependency }));
  expect(plan.developers).toEqual(["omar@acme.com"]);
  expect(plan.request).toBeUndefined();
  const send = { dependency, audience: plan.audience };
  const [one, two] = await Promise.all([
    call("sam", "request.send", send),
    call("sam", "request.send", send),
  ]);
  expect(one).toEqual(two);
  const row = answer(RequestView, one);
  expect(row.status).toBe("Waiting on developer");
  const { id } = row;
  expect(await call("omar", "catalogue.list", { library: "For review" })).toMatchObject({
    ok: true,
    result: [{ id }],
  });
  expect(await call("sam", "request.get", { id }, { surface: { name: "chat" } })).toMatchObject({
    ok: true,
    result: { id, canReview: false },
  });
  expect(await call("maya", "catalogue.list", { library: "For review" })).toEqual({
    ok: true,
    result: [],
  });
  const finish = { id, version: row.version, evidence: "Ready in the stock model." };
  for (const who of ["li", "maya", "ana"]) {
    expect(await call(who, "request.get", { id })).toMatchObject({
      ok: false,
      error: { code: "not_found" },
    });
    expect(await call(who, "request.fulfil", finish)).toMatchObject({ ok: false });
    expect(await call(who, "request.cancel", { id, version: row.version })).toMatchObject({
      ok: false,
    });
    expect(await call(who, "catalogue.get", { id })).toMatchObject({ ok: false });
  }
  expect(await call("omar", "request.fulfil", finish)).toMatchObject({
    ok: true,
    result: { status: "Fulfilled", evidence: finish.evidence },
  });
  expect(await call("omar", "catalogue.list", { library: "For review" })).toEqual({
    ok: true,
    result: [],
  });
  const result = await call("sam", "request.send", send);
  expect(result).toMatchObject({ ok: true, result: { id, status: "Fulfilled", canReview: false } });
  expect(JSON.stringify(result)).not.toMatch(/verified/iu);
});
it("rechecks a changing audience on send, listing, detail and review and excludes support accounts", async () => {
  const { repoDir, call } = await libraryFixture();
  const preview = async () =>
    answer(RequestPreview, await call("sam", "request.preview", { dependency }));
  const original = await preview();
  const access = async (text: string) => writeFile(join(repoDir, "access.yaml"), text);
  const none = ACCESS.replace("role: developer", "role: developer, support: true");
  await access(none);
  expect((await preview()).developers).toEqual([]);
  expect((await preview()).instruction).toMatch(/admin/i);
  const send = { dependency, audience: original.audience };
  expect(await call("sam", "request.send", send)).toMatchObject({ ok: false });
  await access(ACCESS);
  const { id, version } = answer(RequestView, await call("sam", "request.send", send));
  await access(
    ACCESS.replace("role: developer", "role: viewer").replace(
      "ana@acme.com, role: editor",
      "ana@acme.com, role: developer",
    ),
  );
  expect(await call("omar", "request.get", { id })).toMatchObject({ ok: false });
  expect(await call("omar", "request.fulfil", { id, version, evidence: "Ready" })).toMatchObject({
    ok: false,
  });
  expect(await call("omar", "catalogue.list", { library: "For review" })).toEqual({
    ok: true,
    result: [],
  });
  expect(await call("ana", "request.get", { id })).toMatchObject({ ok: false });
  const next = await preview();
  expect(next.developers).toEqual(["ana@acme.com"]);
  expect(next.request?.reroute).toBe(true);
  expect(await call("sam", "request.send", send)).toMatchObject({ ok: false });
  const newer = answer(
    RequestView,
    await call("sam", "request.send", { dependency, audience: next.audience }),
  );
  expect(newer.id).toBe(id);
  expect(await call("sam", "request.cancel", { id, version: newer.version })).toMatchObject({
    ok: true,
    result: { status: "Cancelled" },
  });
});
