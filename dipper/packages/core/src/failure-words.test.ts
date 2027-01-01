// Each failure anyone can meet keeps to its level, and only a person reading Dipper's own pages at
// a level below technical gets the everyday words.
import { wordingProblems } from "@dipper/wording";
import { beforeAll, describe, expect, it } from "bun:test";
import { findPerson } from "./access/access.ts";
import { readAccessFile } from "./access/file.ts";
import type { FluencyStore } from "./access/fluency.ts";
import type { Surface } from "./calls/caller.ts";
import { FAILURES, said } from "./failure-words.ts";
import { runCommand } from "./registry.ts";
import { fixtureRepo } from "./test/client-repo.ts";
import { testContext } from "./test/context.ts";

const SESSION: Surface = { name: "web", via: "session" };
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
});

describe("a failed command", () => {
  it("still answers when the person's level can't be read", async () => {
    const down: FluencyStore = {
      get: async () => Promise.reject(new Error("The database is down.")),
      set: async () => Promise.resolve(),
      forgetPerson: async () => Promise.resolve(),
    };
    expect(await whyNoLoads(SESSION, down)).toEqual({ code: "not_set_up", message: PLAIN });
  });
});
