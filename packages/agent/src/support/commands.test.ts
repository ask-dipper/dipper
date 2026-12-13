// Only the local developer can approve a draft. Even a tool call crafted by the model
// cannot reach unrelated commands via the signed-in browser.
import { expect, test } from "bun:test";
import { supportCommand, type Workspace } from "./commands.ts";

function fixture() {
  const changes: string[] = [];
  const sent: string[] = [];
  const control = { allowed: false, active: true, result: { ok: true, result: {} } };
  const workspace: Workspace = {
    check: async () => {
      if (!control.active) {
        throw new Error("Signed out");
      }
      return Promise.resolve();
    },
    approveDraft: async (name, input) => {
      changes.push(`${name} ${input}`);
      return Promise.resolve(control.allowed);
    },
    post: async (name, input) => {
      sent.push(`${name} ${JSON.stringify(input)}`);
      return Promise.resolve(control.result);
    },
  };
  return { workspace, control, changes, sent };
}

const draft = { app: "sales", title: "Sales" };

test("refuses credentials, other surfaces, live changes and automation locally", async () => {
  const { workspace, changes, sent } = fixture();
  for (const name of [
    "token.create",
    "access.edit",
    "routine.run",
    "report_gap",
    "app.publish",
    "load.start",
    "warehouse.query",
    "web.read",
    "../auth",
    "constructor",
  ]) {
    expect((await supportCommand(workspace, name, {})).ok).toBe(false);
    expect((await supportCommand(workspace, "command.describe", { name })).ok).toBe(false);
  }
  expect((await supportCommand(workspace, "app.create", { ...draft, extra: 1 })).ok).toBe(false);
  expect(sent).toEqual([]);
  expect(changes).toEqual([]);
});

test("only submits the exact draft after local approval and a fresh identity check", async () => {
  const { workspace, control, changes, sent } = fixture();
  expect((await supportCommand(workspace, "app.create", draft)).ok).toBe(false);
  expect(changes).toEqual(['app.create {"app":"sales","title":"Sales"}']);
  expect(sent).toEqual([]);
  control.allowed = true;
  await supportCommand(workspace, "app.create", draft);
  expect(sent).toEqual(changes.slice(0, 1));
  const signOut = async () => {
    control.active = false;
    return Promise.resolve(true);
  };
  expect(
    (await supportCommand({ ...workspace, approveDraft: signOut }, "app.create", draft)).ok,
  ).toBe(false);
  expect(sent).toHaveLength(1);
});

test("returns server denials and masks contact details in both answers and errors", async () => {
  const { workspace, control, changes, sent } = fixture();
  control.result = { ok: true, result: { apps: [{ title: "Look up guest@example.org" }] } };
  const answer = await supportCommand(workspace, "app.list", {});
  expect(JSON.stringify(answer)).toContain("Look up [email]");
  const failed = await supportCommand(
    {
      ...workspace,
      post: async () =>
        Promise.resolve({
          ok: false,
          error: { code: "forbidden", message: "No access for customer@example.org" },
        }),
    },
    "app.list",
    {},
  );
  expect(failed).toEqual({
    ok: false,
    error: { code: "forbidden", message: "No access for [email]" },
  });
  expect(changes).toEqual([]);
  expect(sent).toEqual(["app.list {}"]);
});

test("refuses unrecognised workspace replies and network errors without leaking request data", async () => {
  const { workspace } = fixture();
  for (const post of [
    async () => Promise.resolve({ ok: true, other: "private" }),
    async () => Promise.reject(new Error("private")),
  ]) {
    const answer = await supportCommand({ ...workspace, post }, "metric.list", {});
    expect(answer.ok).toBe(false);
    expect(JSON.stringify(answer)).not.toContain("private");
  }
});
