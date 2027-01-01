// usage.status and usage.limits.set: who sees which spend and limit, and how a change to the limits
// is written to dipper.config.yaml.
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import type { Context } from "../command.ts";
import { readClientConfig } from "../client-config/file.ts";
import { startFakeCube, type FakeCube } from "../cube/fake.ts";
import { runCommand } from "../registry.ts";
import { memoryLedger } from "../usage/memory.ts";
import { clientRepoWith, contextIn, failed } from "../test/client-repo.ts";

const CONFIG = `# Acme's settings.
timezone: America/New_York
# What AI may cost a month.
usage: { fair_use: 50, ceiling: 150 } # agreed in May
theme: ./themes/acme.yaml
`;

const MAYA = "maya@acme.com";
const SAM = "sam@acme.com";

let fake: FakeCube;

beforeAll(async () => {
  fake = await startFakeCube();
});

afterAll(() => {
  fake.close();
});

const repoWith = async (config: string, history = false) =>
  clientRepoWith("dipper.config.yaml", config, history);

const configIn = async (repoDir: string) => readFile(join(repoDir, "dipper.config.yaml"), "utf8");

/** The person's context, with this month's spend and the repo's own limits. */
async function as(repoDir: string, email: string, spent: Record<string, number> = {}) {
  const ledger = memoryLedger();
  for (const [person, costUsd] of Object.entries(spent)) {
    await ledger.add({
      at: "2026-11-10T12:00:00Z",
      month: "2026-11",
      person,
      surface: "chat",
      conversation: person,
      model: "test/model",
      inputTokens: 1,
      outputTokens: 1,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      costUsd,
      hostKey: false,
    });
  }
  const { caps } = await readClientConfig(repoDir);
  return { ...contextIn(repoDir, email, fake.cube), ledger, caps };
}

const set = async (context: Context, input: unknown) =>
  runCommand("usage.limits.set", input, context);

/** The config after an admin sets these limits. */
async function after(config: string, input: unknown): Promise<string> {
  const repoDir = await repoWith(config);
  expect(await set(await as(repoDir, MAYA), input)).toMatchObject({ ok: true });
  return configIn(repoDir);
}

describe("usage.status", () => {
  it("answers with a limit and no fair use, and with no limits at all", async () => {
    const only = await as(await repoWith("timezone: UTC\nusage: { ceiling: 0 }\n"), MAYA);
    expect(await runCommand("usage.status", {}, only)).toMatchObject({
      result: { fairUseUsd: null, ceilingUsd: 0, percentOfCeiling: 100, overageUsd: 0 },
    });
    const none = await as(await repoWith("timezone: UTC\n"), MAYA);
    expect(await runCommand("usage.status", {}, none)).toMatchObject({
      result: { ceilingUsd: null, percentOfCeiling: null, perPersonUsd: null, yourLimitUsd: null },
    });
  });

  it("names past spend of routines the workspace once owned, which nobody is listed for", async () => {
    const repo = await repoWith(CONFIG);
    const context = await as(repo, MAYA, { "routine:gone": 1 });
    const answer = await runCommand("usage.status", {}, context);
    expect(answer.ok && answer.result).toHaveProperty("people.0", {
      person: "routine:gone",
      routine: "A routine",
      costUsd: 1,
      runs: 1,
      limitUsd: null,
      ownLimit: false,
      listed: false,
    });
  });
});

describe("usage.limits.set", () => {
  it("takes limits away and leaves the rest", async () => {
    const config = `timezone: UTC
usage:
  # What the plan includes.
  fair_use: 50
  ceiling: 150
  per_person: 20
  people:
    Sam@acme.com: 40 # month end
    ana@acme.com: 5
`;
    expect(await after(config, { people: [{ email: "ana@acme.com", usd: null }] })).toBe(
      config.replace("    ana@acme.com: 5\n", ""),
    );
    // The name the file has for a person stays as it is written.
    expect(await after(config, { people: [{ email: SAM, usd: 41.5 }] })).toBe(
      config.replace("40 #", "41.5 #"),
    );
    expect(
      await after(config, {
        workspaceUsd: null,
        personUsd: null,
        people: [
          { email: SAM, usd: null },
          { email: "ana@acme.com", usd: null },
        ],
      }),
    ).toBe("timezone: UTC\nusage:\n  # What the plan includes.\n  fair_use: 50\n");
  });

  it("changes nothing for a limit already so, and forgets people who left", async () => {
    const odd = CONFIG.replace("ceiling: 150", "ceiling:   150");
    expect(await after(odd, { workspaceUsd: 150, personUsd: null })).toBe(odd);
    const gone = CONFIG.replace("150 }", `150, people: { gone@acme.com: 9, ${SAM}: 40 } }`);
    const text = await after(gone, { workspaceUsd: 151 });
    expect(text).toContain("people: { sam@acme.com: 40 }");
    expect(text).not.toContain("gone@acme.com");
  });

  it("keeps both of two changes made at once", async () => {
    const repoDir = await repoWith(CONFIG, true);
    const admin = await as(repoDir, MAYA);
    const answers = await Promise.all([
      set(admin, { people: [{ email: SAM, usd: 40 }] }),
      set(admin, { people: [{ email: "ana@acme.com", usd: 5 }] }),
      set(admin, { personUsd: 20 }),
    ]);
    expect(answers.map(({ ok }) => ok)).toEqual([true, true, true]);
    expect((await readClientConfig(repoDir)).caps).toEqual({
      fairUseUsd: 50,
      ceilingUsd: 150,
      perPersonUsd: 20,
      people: { [SAM]: 40, "ana@acme.com": 5 },
    });
  });

  it("refuses what it can't save, and leaves the file", async () => {
    const repoDir = await repoWith(CONFIG);
    const admin = await as(repoDir, MAYA);
    expect(await set(admin, { people: [{ email: "zoe@acme.com", usd: 4 }] })).toEqual(
      failed("invalid_input", "access.yaml doesn't list zoe@acme.com. Add them there first."),
    );
    const twice = [
      { email: SAM, usd: 4 },
      { email: "SAM@acme.com", usd: 5 },
    ];
    expect(await set(admin, { people: twice })).toEqual(
      failed("invalid_input", "Name each person once."),
    );
    for (const input of [{}, { workspaceUsd: -1 }, { personUsd: "20" }]) {
      expect(await set(admin, input)).toMatchObject({ error: { code: "invalid_input" } });
    }
    const { ledger: _ledger, ...uncounted } = admin;
    expect(await set(uncounted, { personUsd: 1 })).toMatchObject({ ok: false });
    expect(await set(await as(repoDir, SAM), { personUsd: 1 })).toMatchObject({
      error: { code: "forbidden" },
    });
    expect(await configIn(repoDir)).toBe(CONFIG);
  });

  it("refuses to edit a file Dipper can't read", async () => {
    const repoDir = await repoWith(CONFIG);
    const admin = await as(repoDir, MAYA);
    const broken = CONFIG.replace("150", "lots");
    await writeFile(join(repoDir, "dipper.config.yaml"), broken);
    expect(await set(admin, { workspaceUsd: 1 })).toMatchObject({
      error: { code: "invalid_file" },
    });
    expect(await configIn(repoDir)).toBe(broken);
  });
});
