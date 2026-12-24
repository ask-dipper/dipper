// The surface a call's credential puts it on: what a CLI may do never comes from what it says.
import { afterEach, describe, expect, it } from "bun:test";
import { call } from "../test/http-harness.ts";
import { closeServers, startTestServer } from "../test/server-harness.ts";
import { surfaceOf } from "./commands.ts";

afterEach(closeServers);

const email = "sam@acme.com";
const said = { cli: true, signsIn: true };
const silent = { cli: false, signsIn: true };

describe("surfaceOf", () => {
  it("takes a CLI's reach from its credential, with or without the CLI's header", () => {
    for (const from of [said, silent]) {
      expect(surfaceOf({ via: "signin", email, scope: "read" }, from)).toEqual({
        name: "cli",
        via: "signin",
        scope: "read",
      });
      expect(surfaceOf({ via: "operator", email }, from)).toEqual({
        name: "cli",
        via: "operator",
        scope: "write",
      });
    }
  });

  it("keeps a personal token to reading, and a browser's session on the web", () => {
    expect(surfaceOf({ via: "token", email }, said)).toEqual({
      name: "cli",
      via: "token",
      scope: "read",
    });
    expect(surfaceOf({ via: "token", email }, silent)).toEqual({ name: "web", via: "token" });
    expect(surfaceOf({ via: "session", email }, said)).toEqual({ name: "web", via: "session" });
  });

  it("lets the CLI pick a person only where nobody signs in", () => {
    const picked = { via: "picker", email } as const;
    expect(surfaceOf(picked, said)).toEqual({ name: "web", via: "picker" });
    expect(surfaceOf(picked, { cli: true, signsIn: false })).toEqual({
      name: "cli",
      via: "operator",
      scope: "write",
    });
    expect(surfaceOf(picked, { cli: false, signsIn: false })).toEqual({
      name: "web",
      via: "picker",
    });
  });
});

it("offers the chat's own commands to the CLI's calls, and not to the page's", async () => {
  const { port } = await startTestServer();
  const describeIt = async (headers: Record<string, string>) =>
    call(port, "/api/commands/command.describe?as=dev@acme.com", {
      body: { name: "feedback.file" },
      headers,
    });
  expect((await describeIt({ "x-dipper-client": "cli" })).body).toContain('"ok":true');
  expect((await describeIt({})).body).toContain('"ok":false');
});

it("takes a file a CLI sends as a command's input, past what a page may send elsewhere", async () => {
  const { port } = await startTestServer();
  const send = async (path: string) =>
    call(port, `${path}?as=dev@acme.com`, { body: { text: "x".repeat(2 * 1024 * 1024) } });
  expect((await send("/api/commands/theme.get")).body).toContain("invalid_input");
  expect((await send("/api/downloads/dataset")).status).toBe(413);
});
