// Each failure anyone can meet keeps to its level, and only a person reading Dipper's own pages at
// a level below technical gets the everyday words.
import { wordingProblems } from "@dipper/wording";
import { beforeAll, describe, expect, it } from "bun:test";
import { findPerson } from "./access/access.ts";
import { readAccessFile } from "./access/file.ts";
import { memoryFluency, type FluencyStore } from "./access/fluency.ts";
import type { Surface } from "./calls/caller.ts";
import { CommandError, required } from "./errors.ts";
import { FAILURES, said } from "./failure-words.ts";
import { runCommand } from "./registry.ts";
import { fixtureRepo } from "./test/client-repo.ts";
import { testContext } from "./test/context.ts";

const SESSION: Surface = { name: "web", via: "session" };
const EXACT = "Loads aren't set up here. Set DIPPER_DAGSTER_URL.";
const PLAIN = "Dipper isn't set up to bring data in here. Whoever hosts Dipper can set this up.";

let repoDir: string;
let access: string;

beforeAll(async () => {
  repoDir = await fixtureRepo();
  access = await readAccessFile(repoDir);
});

/** What load.list says where there is no Dagster, which any viewer may ask. */
async function whyNoLoads(surface: Surface, fluency?: FluencyStore): Promise<unknown> {
  const context = testContext({
    person: findPerson(access, "sam@acme.com"),
    cube: { apiUrl: "http://127.0.0.1:1", secret: "test" },
    repoDir,
    surface,
    ...(fluency === undefined ? {} : { fluency }),
  });
  const reply = await runCommand("load.list", {}, context);
  return reply.ok ? undefined : reply.error;
}

it("keeps every failure's words to their level", () => {
  expect(wordingProblems(FAILURES)).toEqual([]);
});

describe("said", () => {
  it("fills the values in as they are, whatever characters they hold", () => {
    const message = "Can't find {orders.id} in '{{ ref('x') }}' <b>";
    expect(said("cubeFailed", { status: "500", message }).message).toBe(
      `Cube failed (500): ${message}`,
    );
    expect(said("cubeRefusedQuery", { message }).message).toBe(message);
  });

  it("gives an error exact words as its message, with the everyday ones beside them", () => {
    expect(() => required<unknown>(undefined, said("noLoads"))).toThrow(EXACT);
    expect(new CommandError("not_set_up", said("noLoads")).plain).toBe(PLAIN);
  });
});

describe("a failed command", () => {
  it("answers a page in everyday words until the person picks a technical level", async () => {
    const fluency = memoryFluency();
    const plainly = { code: "not_set_up", message: PLAIN };
    expect(await whyNoLoads(SESSION, fluency)).toEqual(plainly);
    await fluency.set("sam@acme.com", "data");
    expect(await whyNoLoads(SESSION, fluency)).toEqual(plainly);
    await fluency.set("sam@acme.com", "technical");
    expect(await whyNoLoads(SESSION, fluency)).toEqual({ code: "not_set_up", message: EXACT });
  });

  it("answers agents, the CLI and programs in exact words, whatever the person's level", async () => {
    const surfaces: Surface[] = [
      { name: "chat" },
      { name: "mcp" },
      { name: "cli", via: "signin", scope: "write" },
      { name: "web", via: "token" },
      { name: "web", via: "render" },
    ];
    for (const surface of surfaces) {
      expect(await whyNoLoads(surface, memoryFluency())).toEqual({
        code: "not_set_up",
        message: EXACT,
      });
    }
  });

  it("still answers when the person's level can't be read", async () => {
    const down: FluencyStore = {
      get: async () => Promise.reject(new Error("The database is down.")),
      set: async () => Promise.resolve(),
      forgetPerson: async () => Promise.resolve(),
    };
    expect(await whyNoLoads(SESSION, down)).toEqual({ code: "not_set_up", message: PLAIN });
  });

  it("names the role someone needs without naming the command", async () => {
    const context = testContext({
      person: findPerson(access, "sam@acme.com"),
      cube: { apiUrl: "http://127.0.0.1:1", secret: "test" },
      repoDir,
      surface: SESSION,
    });
    expect(await runCommand("load.start", { load: "x" }, context)).toEqual({
      ok: false,
      error: {
        code: "forbidden",
        message:
          "You can't do this. It needs the developer role or higher. Ask an admin if you should have it.",
      },
    });
  });
});
