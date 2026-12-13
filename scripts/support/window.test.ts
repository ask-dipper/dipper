import { setImmediate } from "node:timers/promises";
import { expect, test, onTestFinished } from "bun:test";
import { scriptedSupport } from "@dipper/agent/testing";
import { supportSession } from "./window.ts";
import { extensionFiles } from "./extension.ts";
import { supportTarget } from "./site.ts";

const target = supportTarget("https://acme.example.org", "dev@acme.example.org");
const developer = {
  signedIn: true,
  picked: false,
  current: target.email,
  role: "developer",
  admin: true,
};
const page = { type: "page", id: "1", data: { method: "GET", path: "/api/chat" } };

test("only the verified isolated-world session can start developer chat", async () => {
  const replies: object[] = [];
  let ready = Promise.withResolvers<object>();
  const session = await supportSession(
    target,
    scriptedSupport([]),
    {
      approve: async () => Promise.resolve(false),
      approveDraft: async () => Promise.resolve(false),
    },
    (message) => {
      replies.push(message);
      if (!("type" in message && message.type === "ready")) {
        ready.resolve(message);
      }
    },
  );
  onTestFinished(session.close);
  const reply = async (facts: unknown) => {
    const read = await ready.promise;
    if (!("id" in read)) {
      throw new Error("No read.");
    }
    expect(read).toMatchObject({ type: "workspace" });
    ready = Promise.withResolvers<object>();
    session.receive({ type: "reply", id: read.id, value: facts });
    const response = await ready.promise;
    ready = Promise.withResolvers<object>();
    return response;
  };
  session.receive(page);
  session.receive({ type: "reply", id: "invented", value: developer });
  expect(await reply({ ...developer, picked: true })).toMatchObject({
    type: "result",
    value: { ok: false },
  });
  session.receive(page);
  expect(await reply(developer)).toMatchObject({
    type: "result",
    value: { ok: true, result: { available: true } },
  });
  session.receive(page);
  expect(await reply({ ...developer, current: "viewer@acme.example.org" })).toEqual({
    type: "end",
  });
  await setImmediate();
  expect(replies.at(-1)).toEqual({ type: "end" });
  expect(replies.filter((x) => "type" in x && x.type === "workspace")).toHaveLength(3);
});

test("install only grants access to the named workspace and private Chrome native port", () => {
  const files = extensionFiles(target.origin, "test.key", "dev.dipper.test");
  expect(files["manifest.json"]).toBeDefined();
  const manifest: unknown = JSON.parse(files["manifest.json"]);
  expect(manifest).toMatchObject({
    manifest_version: 3,
    permissions: ["nativeMessaging", "declarativeNetRequestWithHostAccess"],
    host_permissions: [`${target.origin}/*`],
    content_scripts: [
      { world: "ISOLATED", matches: [`${target.origin}/*`] },
      { world: "MAIN", matches: [`${target.origin}/*`] },
    ],
  });
  expect(JSON.stringify(files)).not.toContain(target.email);
});
