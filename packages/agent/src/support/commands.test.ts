// Only the local developer can approve a draft. Even a tool call crafted by the model
// cannot reach unrelated commands via the signed-in browser.
import { expect, test } from "bun:test";
import { commandsOn } from "@dipper/core";
import { supportCommand, supportCommands, type Workspace } from "./commands.ts";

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

test("developer chat takes its entire catalog from Ask, including browser and chat-only commands", () => {
  expect(supportCommands.map(({ name }) => name)).toEqual(
    commandsOn({ name: "chat" }).map(({ name }) => name),
  );
});

test("the signed-in browser can describe and run view actions without changing external MCP", async () => {
  const { workspace, changes, sent } = fixture();
  const profile = commandsOn({ name: "mcp", profile: "developer", scope: "write" });
  expect(profile.some(({ name }) => name === "view.set")).toBe(false);
  for (const name of ["view.set", "view.open"]) {
    expect((await supportCommand(workspace, "command.describe", { name })).ok).toBe(true);
  }
  expect((await supportCommand(workspace, "view.set", { mode: "light", accent: "ocean" })).ok).toBe(
    true,
  );
  expect(
    (await supportCommand(workspace, "view.open", { page: "app", app: "weekly-sales" })).ok,
  ).toBe(true);
  expect(
    (await supportCommand(workspace, "view.open", { page: "app", path: "https://example.org" })).ok,
  ).toBe(false);
  expect((await supportCommand(workspace, "view.set", { mode: "unknown" })).ok).toBe(false);
  expect(sent).toEqual([
    'command.describe {"name":"view.set"}',
    'command.describe {"name":"view.open"}',
    'view.set {"mode":"light","accent":"ocean"}',
    'view.open {"page":"app","app":"weekly-sales"}',
  ]);
  expect(changes).toEqual([]);
});

test("even an approved routine can only start in a new workspace chat", async () => {
  const { workspace, sent } = fixture();
  const input = { name: "Follow up", prompt: "Compare orders.", runAt: "2030-01-01T14:00:00Z" };
  const options = { confirmed: true, conversation: "local" };
  const here = await supportCommand(
    workspace,
    "routine.create",
    { ...input, conversation: "current" },
    options,
  );
  expect(here).toMatchObject({ ok: false, error: { code: "invalid_input" } });
  expect(sent).toEqual([]);
  expect((await supportCommand(workspace, "routine.create", input, options)).ok).toBe(true);
  expect(sent).toEqual([`routine.create ${JSON.stringify(input)}`]);
});

test("refuses credentials, non-chat surfaces and unconfirmed changes locally", async () => {
  const { workspace, changes, sent } = fixture();
  for (const name of [
    "token.create",
    "source.key.set",
    "report_gap",
    "source.raw.look",
    "../auth",
    "constructor",
  ]) {
    expect((await supportCommand(workspace, name, {})).ok).toBe(false);
    expect((await supportCommand(workspace, "command.describe", { name })).ok).toBe(false);
  }
  for (const [name, input] of [
    ["app.publish", { app: "sales", version: 1 }],
    ["pin.add", { app: "sales" }],
    ["web.read", { url: "https://example.org/" }],
  ] as const) {
    expect((await supportCommand(workspace, name, input)).ok).toBe(false);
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

test("keeps the workspace's exact script inputs separate from the masked reply", async () => {
  const { workspace, control } = fixture();
  const command = "access.person.invite";
  const codeAsks = [{ command, input: { email: "new@example.org" } }];
  const result = {
    label: "Analysis",
    printed: "",
    ms: 1,
    calls: [{ command, ok: true }],
    asks: [{ command, input: { email: "[email]" } }],
  };
  const reply = { ok: true, result, codeAsks };
  control.result = reply;
  const kept: unknown[] = [];
  const answer = await supportCommand(workspace, "code.run", { code: "..." }, {}, (asks) => {
    kept.push(...asks);
  });
  expect(kept).toEqual(codeAsks);
  expect(answer).toEqual({ ok: true, result });
  control.result = { ok: true, result };
  expect((await supportCommand(workspace, "code.run", { code: "..." })).ok).toBe(false);
});
