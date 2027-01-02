// Signing in to a hosted Dipper with a device code, and the sign-ins kept on the person's computer.
import { readFile, stat } from "node:fs/promises";
import { hostname } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "bun:test";
import { deviceScope } from "@dipper/core";
import {
  closeHosts,
  deviceRoutes,
  json,
  laptop,
  printed,
  startHost,
} from "../../test/fake-host.ts";

afterEach(closeHosts);

const GRANTED = { scope: "write machine:sams-laptop" };

describe("dipper login", () => {
  test("waits for the approval, keeps the sign-in private, and never prints it", async () => {
    const host = await startHost(
      deviceRoutes([{ error: "authorization_pending" }, { error: "slow_down" }, GRANTED]),
    );
    const { run, opened, pauses, home } = await laptop();
    const login = await run(["login", host.url, "--name", "acme"]);
    expect(login.code).toBe(0);
    expect(printed(login)).toMatchObject({
      ok: true,
      result: { url: host.url, name: "acme", email: "sam@acme.com", scope: "write" },
    });
    const page = `${host.url}/connect/device?user_code=ABCD2345`;
    expect(login.err).toContain(page);
    expect(login.err).toContain("ABCD2345");
    expect(opened).toEqual([page]);
    // slow_down adds five seconds from then on.
    expect(pauses).toEqual([5000, 5000, 10_000]);
    expect(login.out + login.err).not.toContain("session-token");
    const file = join(home, ".config/dipper/credentials.json");
    expect(await readFile(file, "utf8")).toContain("session-token");
    expect((await stat(file)).mode & 0o777).toBe(0o600);
    const machine = { scope: "write", machine: hostname() } as const;
    expect(host.got[0]?.body).toEqual({ client_id: "dipper-cli", scope: deviceScope(machine) });
    expect(host.got[1]?.body).toEqual({
      grant_type: "urn:ietf:params:oauth:grant-type:device_code",
      device_code: "device-code",
      client_id: "dipper-cli",
    });
  });

  test("prints the address without opening a browser where nobody would see it", async () => {
    const host = await startHost(deviceRoutes([GRANTED]));
    const { run, opened } = await laptop({ SSH_CONNECTION: "10.0.0.1 1 10.0.0.2 22" });
    const login = await run(["login", host.url]);
    expect(login.code).toBe(0);
    expect(login.err).toContain("/connect/device?user_code=ABCD2345");
    expect(opened).toEqual([]);
  });

  test.each([
    ["access_denied", "The sign-in was denied in the browser."],
    ["expired_token", "The code expired before it was approved."],
    ["invalid_grant", "ended the sign-in. Run dipper login again."],
  ])("ends on %s and keeps nothing", async (error, message) => {
    const host = await startHost(deviceRoutes([{ error }]));
    const { run } = await laptop();
    const login = await run(["login", host.url]);
    expect(login.code).toBe(1);
    expect(login.err).toContain(message);
    expect(printed(await run(["hosts"]))).toEqual({ ok: true, result: { hosts: [] } });
  });

  test("--read-only asks for reading only, and refuses a sign-in that can do more", async () => {
    const reads = await startHost(deviceRoutes([{ scope: "read" }]));
    const { run } = await laptop();
    expect(printed(await run(["login", reads.url, "--read-only"]))).toMatchObject({
      result: { scope: "read" },
    });
    expect(reads.got[0]?.body).toMatchObject({
      scope: deviceScope({ scope: "read", machine: hostname() }),
    });
    const writes = await startHost(deviceRoutes([GRANTED]));
    const login = await run(["login", writes.url, "--read-only"]);
    expect(login.code).toBe(1);
    expect(login.err).toContain("not the read-only one asked for");
    // Nobody holds it now, so it mustn't live on at the server either.
    expect(writes.got.at(-1)).toMatchObject({
      path: "/api/auth/sign-out",
      headers: { authorization: "Bearer session-token" },
    });
  });

  test("ends a sign-in it can't keep, such as one the server already refuses", async () => {
    const host = await startHost({
      ...deviceRoutes([GRANTED]),
      "/api/commands/whoami": (_got, response) => {
        json(response, { ok: false, error: { code: "forbidden", message: "Sign in first." } }, 401);
      },
    });
    const { run } = await laptop();
    expect((await run(["login", host.url])).code).toBe(1);
    expect(host.got.at(-1)?.path).toBe("/api/auth/sign-out");
    expect(printed(await run(["hosts"]))).toEqual({ ok: true, result: { hosts: [] } });
  });

  test("never sends someone to approve on another site", async () => {
    const host = await startHost(deviceRoutes([GRANTED], "https://elsewhere.example/device"));
    const { run, opened } = await laptop();
    const login = await run(["login", host.url]);
    expect(login.code).toBe(1);
    expect(login.err).toContain("approve at https://elsewhere.example, so it stopped");
    expect(opened).toEqual([]);
  });

  test("refuses plain http except on this machine, and an address that isn't one", async () => {
    const { run } = await laptop();
    expect((await run(["login", "http://dipper.example"])).err).toContain("isn't https");
    expect((await run(["login", "https://sam:pw@dipper.example"])).err).toContain("password");
    expect((await run(["login", "not an address"])).err).toContain("isn't a web address");
    expect((await run(["login"])).err).toContain("Name the Dipper to sign in to");
  });

  test("says a host has no sign-in for the CLI", async () => {
    const host = await startHost({});
    const { run } = await laptop();
    expect((await run(["login", host.url])).err).toContain("has no sign-in for the CLI");
  });

  test("shows what a host says without letting it drive the terminal", async () => {
    const host = await startHost({
      "/api/auth/device/code": (_got, response) => {
        const said = "No\u001b]52;c;ZXZpbA==\u0007 sign-in\u009b2J";
        json(response, { error: "invalid_client", error_description: said }, 400);
      },
    });
    const { run } = await laptop();
    const login = await run(["login", host.url]);
    expect(login.err).toContain("No]52;c;ZXZpbA== sign-in2J");
    expect(login.err).not.toMatch(/(?!\n)\p{Cc}/u);
  });

  test("says when the host didn't end the earlier sign-in", async () => {
    const host = await startHost({
      ...deviceRoutes([GRANTED, GRANTED]),
      "/api/auth/sign-out": (_got, response) => {
        json(response, {}, 500);
      },
    });
    const { run } = await laptop();
    await run(["login", host.url]);
    const again = await run(["login", host.url]);
    expect(again.code).toBe(0);
    expect(again.err).toContain(`couldn't end a sign-in at ${host.url}`);
  });

  test("signing in again ends the earlier sign-in", async () => {
    const host = await startHost(deviceRoutes([GRANTED, GRANTED]));
    const { run } = await laptop();
    await run(["login", host.url, "--name", "acme"]);
    const again = await run(["login", host.url]);
    expect(printed(again)).toMatchObject({ result: { name: "acme" } });
    expect(host.got.at(-1)).toMatchObject({
      path: "/api/auth/sign-out",
      headers: { authorization: "Bearer session-token" },
    });
  });
});

describe("DIPPER_TOKEN", () => {
  test("is refused before it is sent when it can't be a token, such as with a line break", async () => {
    const host = await startHost({});
    const { run } = await laptop({ DIPPER_HOST_URL: host.url, DIPPER_TOKEN: "ci-token\n" });
    const answer = await run(["whoami"]);
    expect(answer.code).toBe(1);
    expect(answer.err).toContain("DIPPER_TOKEN holds a space or a line break");
    expect(answer.err).not.toContain("ci-token");
    expect(host.got).toEqual([]);
  });

  test("goes only to the Dipper DIPPER_HOST_URL names, never to another picked with --host", async () => {
    const mine = await startHost(deviceRoutes([GRANTED]));
    const other = await startHost(deviceRoutes([GRANTED]));
    const { run, home } = await laptop();
    await run(["login", mine.url, "--name", "mine"]);
    const env = { HOME: home, DIPPER_HOST_URL: other.url, DIPPER_TOKEN: "other-token" };
    await run(["--host", "mine", "whoami"], { env });
    expect(mine.got.at(-1)?.headers.authorization).toBe("Bearer session-token");
    await run(["whoami"], { env });
    expect(other.got.at(-1)?.headers.authorization).toBe("Bearer other-token");
    await run(["--host", other.url, "whoami"], { env });
    expect(other.got.at(-1)?.headers.authorization).toBe("Bearer other-token");
    // With no host of its own, the token goes to the one the call names.
    const alone = { HOME: home, DIPPER_TOKEN: "ci-token" };
    await run(["--host", "mine", "whoami"], { env: alone });
    expect(mine.got.at(-1)?.headers.authorization).toBe("Bearer ci-token");
  });
});

describe("hosts, status and logout", () => {
  test("hosts lists each sign-in without its credential, and use picks one", async () => {
    const one = await startHost(deviceRoutes([GRANTED]));
    const two = await startHost(deviceRoutes([GRANTED]));
    const { run } = await laptop();
    await run(["login", one.url, "--name", "one"]);
    await run(["login", two.url, "--name", "two"]);
    const used = await run(["hosts", "use", "one"]);
    expect(printed(used)).toMatchObject({
      result: {
        hosts: [
          { url: one.url, name: "one", current: true },
          { url: two.url, name: "two", current: false },
        ],
      },
    });
    expect(used.out).not.toContain("session-token");
    expect((await run(["hosts", "use", "https://three.example"])).err).toContain(
      "You aren't signed in to https://three.example.",
    );
  });

  test("status proves the sign-in works, and says when it has ended", async () => {
    let ended = false;
    const host = await startHost({
      ...deviceRoutes([GRANTED]),
      "/version": (_got, response) => {
        response.writeHead(200, { "content-type": "text/plain" }).end("9.9.9");
      },
      "/api/commands/command.list": (_got, response) => {
        if (ended) {
          json(
            response,
            { ok: false, error: { code: "forbidden", message: "Sign in first." } },
            401,
          );
        } else {
          json(response, { ok: true, result: { groups: [] } });
        }
      },
    });
    const { run } = await laptop();
    await run(["login", host.url]);
    expect(printed(await run(["status"]))).toMatchObject({
      ok: true,
      result: { url: host.url, email: "sam@acme.com", scope: "write", serverVersion: "9.9.9" },
    });
    ended = true;
    const status = await run(["status"]);
    expect(status.code).toBe(1);
    expect(status.err).toContain(`Your sign-in to ${host.url} has ended.`);
  });

  test("logout ends the sign-in on the server and forgets it here", async () => {
    const host = await startHost(deviceRoutes([GRANTED]));
    const { run } = await laptop();
    await run(["login", host.url]);
    expect(printed(await run(["logout"]))).toEqual({
      ok: true,
      result: { url: host.url, signedOut: true, endedOnServer: true },
    });
    expect(host.got.at(-1)?.path).toBe("/api/auth/sign-out");
    expect((await run(["logout"])).err).toContain("You aren't signed in to a Dipper.");
  });

  test("logout takes one address, and ends nothing when given two", async () => {
    const host = await startHost(deviceRoutes([GRANTED]));
    const { run } = await laptop();
    await run(["login", host.url, "--name", "one"]);
    for (const args of [
      ["logout", "one", "two"],
      ["logout", "one", "--host", "two"],
    ]) {
      const answer = await run(args);
      expect(answer.code).toBe(1);
      expect(answer.err).toContain("dipper logout takes one address or name");
    }
    expect(host.got.map(({ path }) => path)).not.toContain("/api/auth/sign-out");
  });

  test("logout forgets the sign-in even when the server is gone, and says so", async () => {
    const host = await startHost(deviceRoutes([GRANTED]));
    const { run } = await laptop();
    await run(["login", host.url]);
    closeHosts();
    const out = await run(["logout"]);
    expect(printed(out)).toMatchObject({ result: { endedOnServer: false } });
    expect(out.err).toContain("the server didn't confirm that it ended");
    expect(printed(await run(["hosts", "list"]))).toEqual({ ok: true, result: { hosts: [] } });
  });
});
