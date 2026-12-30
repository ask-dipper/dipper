// Commands on a hosted Dipper: where they go, what they send, and what the CLI makes of the reply.
import { lstat, mkdtemp, readdir, readFile, stat, symlink, writeFile } from "node:fs/promises";
import type { ServerResponse } from "node:http";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "bun:test";
import { closeHosts, json, laptop, printed, startHost } from "../../test/fake-host.ts";

afterEach(closeHosts);

const CSV = 'day,revenue\n2026-03-01,"1,200"\n';

const ok = (result: unknown) => (_got: unknown, response: ServerResponse) => {
  json(response, { ok: true, result });
};

const token = (url: string) => ({ DIPPER_HOST_URL: url, DIPPER_TOKEN: "dipper_ci" });

const folder = async () => mkdtemp(join(tmpdir(), "dipper-out-"));

describe("a command on a hosted Dipper", () => {
  test("goes to its API as the sign-in, marked as the CLI's", async () => {
    const host = await startHost({
      "/api/commands/app.list": (_got, response) => {
        json(response, { ok: true, result: { apps: [] }, asOf: null });
      },
    });
    const { run } = await laptop(token(host.url));
    const listed = await run(["app.list", '{"search":"sales"}']);
    expect(listed.code).toBe(0);
    expect(printed(listed)).toEqual({ ok: true, result: { apps: [] }, asOf: null });
    expect(host.got[0]).toMatchObject({
      path: "/api/commands/app.list",
      headers: { authorization: "Bearer dipper_ci", "x-dipper-client": "cli" },
      body: { search: "sales" },
    });
  });

  test("prints the server's refusal as its envelope, even with a code this CLI doesn't know", async () => {
    const refusal = { ok: false, error: { code: "frozen", message: "This workspace is frozen." } };
    const host = await startHost({
      "/api/commands/app.set": (_got, response) => {
        json(response, refusal, 403);
      },
    });
    const { run } = await laptop(token(host.url));
    const set = await run(["app.set", "{}"]);
    expect(set.code).toBe(1);
    expect(printed(set)).toEqual(refusal);
  });

  test("only --confirm on this mcp.call supplies the CLI confirmation", async () => {
    const host = await startHost({ "/api/commands/mcp.call": ok({}) });
    const { run } = await laptop(token(host.url));
    const input = { server: "desk", tool: "reply" };
    expect((await run(["mcp.call", JSON.stringify(input), "--confirm"])).code).toBe(0);
    expect((await run(["mcp.call", JSON.stringify(input)])).code).toBe(0);
    expect(host.got.map(({ body }) => body)).toEqual([{ ...input, confirm: true }, input]);
    expect(printed(await run(["mcp.call", '{"confirm":true}']))).toMatchObject({
      ok: false,
      error: {
        code: "invalid_input",
        message: "Use --confirm for this call, not a field in the JSON.",
      },
    });
    expect((await run(["app.list", "--confirm"])).err).toContain("only for mcp.call");
    expect(host.got).toHaveLength(2);
  });

  test("ask refuses sign-in options before reading attachments or contacting the host", async () => {
    const host = await startHost({});
    const { run } = await laptop(token(host.url));
    const flags: readonly (readonly [string, ...string[]])[] = [
      ["--read-only"],
      ["--name", "alias"],
      ["--profile", "developer"],
    ];
    for (const flag of flags) {
      const answer = await run(["ask", "Hi", "--attach", "/no/such.png", ...flag]);
      expect(answer.err).toContain(`ask doesn't take ${flag[0]}`);
    }
    expect(host.got).toHaveLength(0);
  });

  test.each(["send", "wait"])(
    "a lost %s response says how to recover without resending",
    async (step) => {
      const host = await startHost({
        "/api/commands/conversation.send": ok({ conversation: "12", message: "m", cursor: 3 }),
        [`/api/commands/conversation.${step}`]: (_got, response) => {
          response.destroy();
        },
      });
      const { run } = await laptop(token(host.url));
      const answer = await run(["ask", "Hi", "--conversation", "12"]);
      expect(answer.code).toBe(1);
      expect(answer.err).toContain(step === "send" ? "may have reached" : "was sent");
      expect(answer.err).toContain(
        `dipper --host ${host.url} conversation.${step === "send" ? "get" : "wait"}`,
      );
      const input = step === "wait" ? { conversation: "12", after: 3 } : { conversation: "12" };
      expect(answer.err).toContain(JSON.stringify(input));
      expect(host.got.filter(({ path }) => path.endsWith(".send"))).toHaveLength(1);
    },
  );

  test.each([true, false])("ask recovers unprinted messages (json=%s)", async (asJson) => {
    let waits = 0;
    const host = await startHost({
      "/api/commands/conversation.send": ok({ conversation: "12", message: "m", cursor: 3 }),
      "/api/commands/conversation.wait": (_got, response) => {
        waits += 1;
        if (waits > 1) {
          response.destroy();
          return;
        }
        json(response, {
          ok: true,
          result: {
            conversation: "12",
            working: true,
            cursor: 4,
            questions: [],
            messages: [{ type: "agent", text: "Checking orders." }],
          },
        });
      },
    });
    const { run } = await laptop(token(host.url));
    const answer = await run(["ask", "Hi", "--conversation", "12", ...(asJson ? ["--json"] : [])]);
    expect(answer.code).toBe(1);
    const input = JSON.stringify({ conversation: "12", after: asJson ? 3 : 4 });
    const message = asJson ? JSON.stringify(printed(answer)) : answer.err;
    expect(message).toContain(asJson ? JSON.stringify(input).slice(1, -1) : input);
  });

  test("ask creates, sends and waits on the selected server", async () => {
    const host = await startHost({
      "/api/commands/conversation.create": ok({
        id: "12",
        title: "",
        createdAt: "",
        updatedAt: "",
        unread: false,
      }),
      "/api/commands/conversation.send": ok({ conversation: "12", message: "m", cursor: 3 }),
      "/api/commands/conversation.wait": ok({
        conversation: "12",
        working: false,
        cursor: 4,
        questions: [],
        messages: [{ type: "agent", text: "Four orders." }],
      }),
    });
    const { run } = await laptop(token(host.url));
    const answer = await run(["ask", "How many orders?"]);
    expect(answer.code).toBe(0);
    expect(answer.out).toContain("Four orders.");
    expect(answer.err).toContain(`dipper --host ${host.url} ask --conversation 12`);
    expect(host.got[1]?.body).toMatchObject({ conversation: "12", text: "How many orders?" });
    expect(host.got[2]?.body).toEqual({ conversation: "12", after: 3 });
  });

  test("takes its input from a file", async () => {
    const host = await startHost({ "/api/commands/app.edit": ok({}) });
    const { run } = await laptop(token(host.url));
    const file = join(await folder(), "input.json");
    await writeFile(file, '{"app":"weekly-sales"}');
    expect((await run(["app.edit", "--input-file", file])).code).toBe(0);
    expect(host.got[0]?.body).toEqual({ app: "weekly-sales" });
    expect((await run(["app.edit", "{}", "--input-file", file])).err).toContain(
      "Use inline JSON or --input-file, not both.",
    );
  });

  test("never follows a redirect, so the credential stays with its host", async () => {
    const other = await startHost({ "/api/commands/app.list": ok({}) });
    const host = await startHost({
      "/api/commands/app.list": (_got, response) => {
        response.writeHead(307, { location: `${other.url}/api/commands/app.list` }).end();
      },
    });
    const { run } = await laptop(token(host.url));
    const listed = await run(["app.list"]);
    expect(listed.code).toBe(1);
    expect(listed.err).toContain(`sent the CLI on to ${other.url}`);
    expect(other.got).toEqual([]);
  });

  test("says what to do when the credential is refused, without printing it", async () => {
    const host = await startHost({
      "/api/commands/app.list": (_got, response) => {
        json(response, { ok: false, error: { code: "forbidden", message: "Sign in first." } }, 401);
      },
    });
    const { run } = await laptop(token(host.url));
    const listed = await run(["app.list", "--json"]);
    expect(printed(listed)).toMatchObject({ ok: false, error: { code: "forbidden" } });
    expect(listed.out).toContain("doesn't accept the token in DIPPER_TOKEN");
    expect(listed.out + listed.err).not.toContain("dipper_ci");
  });

  test("a connection that breaks says the command may have run; one never made doesn't", async () => {
    const host = await startHost({
      "/api/commands/app.publish": (_got, response) => {
        response.destroy();
      },
    });
    const { run } = await laptop(token(host.url));
    expect((await run(["app.publish", "{}"])).err).toContain("check whether it did before");
    closeHosts();
    const gone = await run(["app.publish", "{}"]);
    expect(gone.err).toContain("Couldn't reach");
    expect(gone.err).not.toContain("check whether");
  });

  test("a proxy's error page isn't taken for a result", async () => {
    const host = await startHost({
      "/api/commands/app.list": (_got, response) => {
        response.writeHead(502, { "content-type": "text/html" }).end("<h1>Bad gateway</h1>");
      },
    });
    const { run } = await laptop(token(host.url));
    expect((await run(["app.list"])).err).toContain("answered 502 without a command's result");
  });
});

describe("which Dipper a command goes to", () => {
  test("--as is refused with a named host, and nothing is sent", async () => {
    const host = await startHost({});
    const { run } = await laptop();
    const mixed = await run(["--host", host.url, "--as", "sam@acme.com", "app.list"]);
    expect(mixed.code).toBe(1);
    expect(mixed.err).toContain("--as is only for this machine's own stack");
    expect(host.got).toEqual([]);
    expect((await run(["--local", "--host", host.url, "app.list"])).err).toContain("not both");
  });

  test("a host with no sign-in says how to get one", async () => {
    const { run } = await laptop();
    expect((await run(["--host", "dipper.example", "app.list"])).err).toContain(
      "You aren't signed in to https://dipper.example. Run dipper login https://dipper.example",
    );
    expect((await run(["app.list"])).err).toContain("dipper login <address>");
  });
});

describe("--out", () => {
  test("streams a dataset's CSV to a file", async () => {
    const host = await startHost({
      "/api/downloads/dataset": (_got, response) => {
        response.writeHead(200, {
          "content-type": "text/csv; charset=utf-8",
          "content-disposition": 'attachment; filename="weekly-sales-days.csv"',
        });
        response.write(CSV.slice(0, 20));
        setTimeout(() => response.end(CSV.slice(20)), 5);
      },
    });
    const { run } = await laptop(token(host.url));
    const path = join(await folder(), "days.csv");
    const input = '{"app":"weekly-sales","dataset":"days"}';
    const saved = await run(["export.dataset", input, "--out", path]);
    expect(printed(saved)).toEqual({
      ok: true,
      result: { path, type: "text/csv", size: Buffer.byteLength(CSV) },
    });
    expect(await readFile(path, "utf8")).toBe(CSV);
    expect((await run(["export.dataset", input, "--out", "-"])).raw).toBe(CSV);
    expect(printed(await run(["export.dataset", input]))).toEqual({
      ok: true,
      result: { filename: "weekly-sales-days.csv", csv: CSV },
    });
  });

  test("streams a warehouse query's CSV from its own route", async () => {
    const host = await startHost({
      "/api/downloads/warehouse": (_got, response) => {
        response.writeHead(200, { "content-type": "text/csv; charset=utf-8" }).end(CSV);
      },
    });
    const { run } = await laptop(token(host.url));
    const input = '{"sql":"select 1 as n"}';
    expect((await run(["warehouse.export", input, "--out", "-"])).raw).toBe(CSV);
  });

  test("a download cut short leaves the earlier file and no partial one", async () => {
    const host = await startHost({
      "/api/downloads/dataset": (_got, response) => {
        response.writeHead(200, { "content-type": "text/csv" });
        response.write(CSV);
        setTimeout(() => response.destroy(), 20);
      },
    });
    const { run } = await laptop(token(host.url));
    const dir = await folder();
    const path = join(dir, "days.csv");
    await writeFile(path, "earlier");
    const saved = await run(["export.dataset", "{}", "--out", path]);
    expect(saved.code).toBe(1);
    expect(saved.err).toContain("was cut short");
    expect(await readFile(path, "utf8")).toBe("earlier");
    expect(await readdir(dir)).toEqual(["days.csv"]);
  });

  test("saves the file any command's result holds", async () => {
    const picture = Buffer.from("a picture");
    const base64 = picture.toString("base64");
    const host = await startHost({
      "/api/commands/view.screenshot": ok({ app: "weekly-sales", mimeType: "image/jpeg", base64 }),
      "/api/commands/conversation.answer.export": ok({ file: { type: "image/png", base64 } }),
      "/api/commands/app.list": ok({ apps: [] }),
    });
    const { run } = await laptop(token(host.url));
    const dir = await folder();
    const jpeg = join(dir, "sales.jpg");
    expect(printed(await run(["view.screenshot", "{}", "--out", jpeg]))).toEqual({
      ok: true,
      result: { path: jpeg, type: "image/jpeg", size: 9 },
    });
    expect(await readFile(jpeg)).toEqual(picture);
    const png = join(dir, "answer.png");
    expect((await run(["conversation.answer.export", "{}", "--out", png])).code).toBe(0);
    // The command has run by then, so what it returned, such as a new token, is still printed.
    const none = await run(["app.list", "--out", join(dir, "apps")]);
    expect(none.code).toBe(1);
    expect(none.err).toContain("app.list ran, but its result holds no file for --out.");
    expect(printed(none)).toEqual({ ok: true, result: { apps: [] } });
    expect((await run(["view.screenshot", "--out", join(dir, "no/folder.jpg")])).err).toContain(
      "Couldn't write",
    );
  });
});

describe("--out to a path that is already there", () => {
  const saved = async (path: string) => {
    const host = await startHost({
      "/api/downloads/dataset": (_got, response) => {
        response.writeHead(200, { "content-type": "text/csv" }).end(CSV);
      },
    });
    const { run } = await laptop(token(host.url));
    return run(["export.dataset", "{}", "--out", path]);
  };

  test("writes through a link, and keeps who may read the file", async () => {
    const dir = await folder();
    const file = join(dir, "private.csv");
    await writeFile(file, "earlier", { mode: 0o600 });
    const link = join(dir, "link.csv");
    await symlink(file, link);
    expect((await saved(link)).code).toBe(0);
    expect((await lstat(link)).isSymbolicLink()).toBe(true);
    expect(await readFile(file, "utf8")).toBe(CSV);
    expect((await stat(file)).mode & 0o777).toBe(0o600);
  });

  test("never puts a file in place of something else, such as a device or a socket", async () => {
    const path = join(await folder(), "socket");
    const listening = createServer();
    await new Promise<void>((resolve) => listening.listen(path, resolve));
    expect((await saved(path)).err).toContain("Couldn't write");
    expect((await stat(path)).isSocket()).toBe(true);
    listening.close();
  });
});

describe("--wait", () => {
  const runAt = (status: string) => ({
    id: "run-1",
    job: "orders",
    about: "the load of Orders",
    status,
    queuedAt: "2026-03-01T09:00:00Z",
  });

  test("refuses --wait before running a command that starts nothing", async () => {
    const host = await startHost({
      "/api/commands/command.describe": ok({
        name: "app.remove",
        description: "Deletes an app.",
        effects: "write",
        role: "editor",
      }),
      "/api/commands/app.remove": ok({}),
    });
    const { run } = await laptop(token(host.url));
    const answer = await run(["app.remove", '{"app":"sales"}', "--wait"]);
    expect(answer.code).toBe(1);
    expect(answer.err).toContain("app.remove starts none");
    expect(host.got.map(({ path }) => path)).toEqual(["/api/commands/command.describe"]);
  });

  test("reads the run on the server until it ends, through a restart", async () => {
    let reads = 0;
    const host = await startHost({
      "/api/commands/command.describe": ok({
        name: "load.start",
        description: "Starts a load.",
        effects: "write",
        role: "viewer",
        starts: "run",
      }),
      "/api/commands/load.start": ok({ run: { id: "run-1" } }),
      "/api/commands/run.get": (_got, response) => {
        reads += 1;
        if (reads === 2) {
          response.writeHead(502).end();
        } else {
          json(response, { ok: true, result: runAt(reads < 3 ? "running" : "failed") });
        }
      },
    });
    const { run, pauses } = await laptop(token(host.url));
    const started = await run(["load.start", '{"load":"orders"}', "--wait"]);
    expect(started.code).toBe(1);
    expect(printed(started)).toMatchObject({
      ok: true,
      runs: [{ status: "failed", line: "The load of Orders failed." }],
    });
    expect(pauses).toEqual([15_000, 15_000]);
    expect(host.got.map(({ body }) => body)).toEqual([
      { name: "load.start" },
      { load: "orders" },
      { run: "run-1" },
      { run: "run-1" },
      { run: "run-1" },
    ]);
  });
});

test("goes on with a command Dipper is still checking, and prints how it ended", async () => {
  let calls = 0;
  const host = await startHost({
    "/api/commands/routine.create": (_got, response) => {
      calls += 1;
      const error = { code: "still_checking", message: "Dipper is still checking." };
      json(response, calls < 3 ? { ok: false, error } : { ok: true, result: { id: "a" } });
    },
  });
  const { run, pauses } = await laptop(token(host.url));
  const made = await run(["routine.create", '{"name":"Ads"}']);
  expect(made.code).toBe(0);
  expect(printed(made)).toEqual({ ok: true, result: { id: "a" } });
  expect(made.err.match(/still checking/g)).toHaveLength(1);
  expect(pauses).toEqual([1000, 1000]);
});

describe("help", () => {
  const groups = { groups: [{ group: "tide", about: "Read the tides." }] };
  const describeTide = {
    name: "tide.next",
    description: "Says when the next tide is.",
    effects: "read",
    role: "viewer",
    input: { type: "object", properties: { port: { type: "string" } } },
  };

  test("comes from the server's catalog, with commands this CLI has never heard of", async () => {
    const host = await startHost({
      "/api/commands/command.list": ({ body }, response) => {
        const commands = [{ name: "tide.next", about: "Says when.", effects: "read" }];
        const grouped = JSON.stringify(body) === '{"group":"tide"}';
        json(response, { ok: true, result: grouped ? { commands } : groups });
      },
      "/api/commands/command.describe": ({ body }, response) => {
        const known = JSON.stringify(body) === '{"name":"tide.next"}';
        const missing = { code: "not_found", message: "There is no such command." };
        json(response, known ? { ok: true, result: describeTide } : { ok: false, error: missing });
      },
    });
    const { run } = await laptop(token(host.url));
    const index = await run(["help"]);
    expect(index.out).toContain(`Commands you can use on ${host.url}`);
    expect(index.out).toContain("tide  Read the tides.");
    expect((await run(["help", "tide"])).out).toBe("  tide.next  (read)\n    Says when.");
    expect((await run(["help", "--all"])).out).toBe("  tide.next  (read)\n    Says when.");
    const command = await run(["tide.next", "--help"]);
    expect(command.out).toContain("Says when the next tide is.");
    expect(command.out).toContain('"port"');
    const missing = await run(["help", "app.get"]);
    expect(missing.code).toBe(1);
    expect(missing.err).toBe("dipper: There is no such command.");
  });
});
