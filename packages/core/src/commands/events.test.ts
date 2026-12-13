// event.list, event.preview, event.publish, and event.remove over made-up client repos.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "bun:test";
import { git } from "../repo/git.ts";
import { eventsBetween } from "../events/file.ts";
import { findPerson } from "../access/access.ts";
import { runCommand } from "../registry.ts";
import { ACCESS, clientRepo, clientRepoWith, failed, logOf } from "./client-repo.ts";
import { fakeCube } from "../test/fake-cube.ts";

const EVENTS = `# Acme's events.
- id: bfcm-2025
  type: promotion
  title: Black Friday sale
  dates: { start: 2025-11-28, end: 2025-12-01 }
  added: { by: maya@acme.com, at: 2025-11-20 }
- id: secret-launch
  type: launch
  title: Unannounced launch
  dates: { start: 2026-03-02 }
  access: { groups: [marketing] }
  added: { by: ana@acme.com, at: 2026-02-10 }
`;

const BFCM = `- id: bfcm-2025
  type: promotion
  title: Black Friday sale
  dates: { start: 2025-11-28, end: 2025-12-01 }
  added: { by: maya@acme.com, at: 2025-11-20 }
`;

const TEASER = `- id: spring-teaser
  type: launch
  title: Spring teaser
  dates: { start: 2026-02-20 }
  added: { by: li@acme.com, at: 2026-02-01 }
`;

const TRADE_SHOW = `- id: trade-show
  type: launch
  title: Trade show
  dates: { start: 2026-04-10 }
  added: { by: li@acme.com, at: 2026-02-01 }
`;

/** A file with a comment at its top and one above its second event. */
const COMMENTED = `# Acme's events.\n${BFCM}# Planned launch, not confirmed yet.\n${TEASER}${TRADE_SHOW}`;

const fake = fakeCube();

beforeEach(() => {
  fake.members.set("everyone", [
    { name: "orders.count", kind: "measure" },
    { name: "orders.sales_channel", kind: "dimension", type: "string" },
    { name: "orders.ordered_at", kind: "dimension", type: "time" },
  ]);
});

/** A client repo with EVENTS, committed when it has history. */
const repoWithEvents = async (history: boolean, events = EVENTS): Promise<string> =>
  clientRepoWith("events.yaml", events, history);

const { as } = fake;
const eventsIn = async (repoDir: string) => readFile(join(repoDir, "events.yaml"), "utf8");

const LAUNCH = {
  id: "spring-launch",
  type: "launch",
  title: "Spring collection launch",
  dates: { start: "2026-03-05" },
  link: "https://acme.com/spring",
};

describe("event.list", () => {
  it("still checks a scope named in an older event's access", async () => {
    const repoDir = await repoWithEvents(false, EVENTS.replace("[marketing]", "[pii]"));
    const sam = as("sam@acme.com", repoDir);
    expect(await runCommand("event.list", {}, sam)).toMatchObject({
      ok: true,
      result: [{ id: "bfcm-2025" }],
    });
    const scoped = { ...sam, person: { ...sam.person, scopes: ["pii"] } };
    expect(await runCommand("event.list", {}, scoped)).toMatchObject({
      ok: true,
      result: [{ id: "bfcm-2025" }, { id: "secret-launch" }],
    });
  });

  it("lists the events a person's groups allow, by start day", async () => {
    const repoDir = await repoWithEvents(false);
    const sam = await runCommand("event.list", {}, as("sam@acme.com", repoDir));
    expect(sam).toMatchObject({ ok: true, result: [{ id: "bfcm-2025" }] });
    const omar = await runCommand("event.list", {}, as("omar@acme.com", repoDir));
    expect(omar).toMatchObject({
      ok: true,
      result: [{ id: "bfcm-2025" }, { id: "secret-launch" }],
    });
  });

  it("keeps events with a day in the range, of the types named", async () => {
    const repoDir = await repoWithEvents(false);
    const omar = as("omar@acme.com", repoDir);
    const ids = async (input: object) => {
      const reply = await runCommand("event.list", input, omar);
      return reply.ok && Array.isArray(reply.result)
        ? reply.result.map((e: { id: string }) => e.id)
        : reply;
    };
    expect(await ids({ from: "2025-12-01", to: "2025-12-31" })).toEqual(["bfcm-2025"]);
    expect(await ids({ from: "2025-12-02" })).toEqual(["secret-launch"]);
    expect(await ids({ to: "2025-11-27" })).toEqual([]);
    expect(await ids({ types: ["launch"] })).toEqual(["secret-launch"]);
  });

  it("lists nothing when the repo has no events.yaml", async () => {
    const repoDir = await clientRepo(false);
    expect(await runCommand("event.list", {}, as("sam@acme.com", repoDir))).toEqual({
      ok: true,
      result: [],
    });
  });

  it("reads the days as text, so no time zone moves them", async () => {
    const repoDir = await repoWithEvents(false);
    const events = await eventsBetween({ person: findPerson(ACCESS, "sam@acme.com"), repoDir }, {});
    expect(events[0]?.dates).toStrictEqual({ start: "2025-11-28", end: "2025-12-01" });
  });
});

describe("event.preview", () => {
  it("returns the event as it would be saved, and writes nothing", async () => {
    const repoDir = await repoWithEvents(true);
    const previewed = await runCommand("event.preview", LAUNCH, as("li@acme.com", repoDir));
    expect(previewed).toEqual({
      ok: true,
      result: {
        event: { ...LAUNCH, added: { by: "li@acme.com", at: "2026-11-18" } },
        replaces: null,
      },
    });
    expect(await eventsIn(repoDir)).toBe(EVENTS);
  });

  it("refuses a range that ends before it starts, a link that isn't http, and an unknown group", async () => {
    const repoDir = await repoWithEvents(false);
    const draft = {
      ...LAUNCH,
      dates: { start: "2026-03-05", end: "2026-03-01" },
      link: "https://acme.com/x",
      access: { groups: ["finance", "board"] },
    };
    expect(await runCommand("event.preview", draft, as("li@acme.com", repoDir))).toEqual(
      failed(
        "invalid_input",
        "The event spring-launch ends before it starts. The event spring-launch names the group board, which access.yaml doesn't have.",
      ),
    );
    const javascript = { ...LAUNCH, link: "javascript:alert(1)" };
    expect(await runCommand("event.preview", javascript, as("li@acme.com", repoDir))).toMatchObject(
      { ok: false, error: { code: "invalid_input" } },
    );
    const bare = { ...LAUNCH, link: "https://" };
    expect(await runCommand("event.preview", bare, as("li@acme.com", repoDir))).toEqual(
      failed("invalid_input", '/link must match pattern "^https?://[^\\s/]+"'),
    );
  });

  it("checks the scope's dimensions and values in Cube", async () => {
    const repoDir = await repoWithEvents(false);
    fake.replies.push({
      annotation: {
        measures: {},
        dimensions: { "orders.sales_channel": { title: "Channel", type: "string" } },
        timeDimensions: {},
      },
      data: [{ "orders.sales_channel": "web" }],
    });
    const draft = { ...LAUNCH, scope: { sales_channel: ["web", "wholesale"], region: ["US"] } };
    expect(await runCommand("event.preview", draft, as("li@acme.com", repoDir))).toEqual(
      failed(
        "invalid_input",
        "The event spring-launch is scoped to sales_channel wholesale, which has no data. The event spring-launch is scoped to region, which isn't a dimension in the model.",
      ),
    );
    expect(fake.queries).toContainEqual(
      expect.objectContaining({
        dimensions: ["orders.sales_channel"],
        filters: [
          { member: "orders.sales_channel", operator: "equals", values: ["web", "wholesale"] },
        ],
        limit: 2,
      }),
    );
  });

  it("won't say what a hidden event with the same id holds", async () => {
    const repoDir = await repoWithEvents(false);
    const draft = { ...LAUNCH, id: "secret-launch" };
    expect(await runCommand("event.preview", draft, as("li@acme.com", repoDir))).toEqual(
      failed("invalid_input", "The id secret-launch is taken. Choose another."),
    );
  });
});

describe("event.publish", () => {
  it("adds the event and commits as the person, keeping the file's other lines", async () => {
    const repoDir = await repoWithEvents(true);
    const published = await runCommand("event.publish", LAUNCH, as("li@acme.com", repoDir));
    expect(published).toMatchObject({ ok: true, result: { id: "spring-launch" } });
    expect(await eventsIn(repoDir)).toBe(
      `${EVENTS}- id: spring-launch
  type: launch
  title: Spring collection launch
  dates: { start: 2026-03-05 }
  link: https://acme.com/spring
  added: { by: li@acme.com, at: 2026-11-18 }
`,
    );
    expect(await logOf(repoDir)).toEqual([
      'li@acme.com: Add event "Spring collection launch"',
      "setup@acme.com: Add events",
      "setup@acme.com: Start",
    ]);
    expect(await git(repoDir, ["status", "--porcelain"])).toBe("");
  });

  it("changes an event in place, keeping who added it", async () => {
    const repoDir = await repoWithEvents(true);
    const change = {
      id: "bfcm-2025",
      type: "promotion",
      title: "Black Friday sale, 25% off",
      dates: { start: "2025-11-28", end: "2025-12-01" },
      scope: { sales_channel: ["web"] },
    };
    fake.replies.push({
      annotation: {
        measures: {},
        dimensions: { "orders.sales_channel": { title: "Channel", type: "string" } },
        timeDimensions: {},
      },
      data: [{ "orders.sales_channel": "web" }],
    });
    const published = await runCommand("event.publish", change, as("li@acme.com", repoDir));
    expect(published).toMatchObject({
      ok: true,
      result: { added: { by: "maya@acme.com", at: "2025-11-20" } },
    });
    const text = await eventsIn(repoDir);
    expect(text).toContain("  scope: { sales_channel: [web] }\n");
    expect(text).toContain("- id: secret-launch\n");
    expect(text.startsWith("# Acme's events.\n- id: bfcm-2025\n")).toBe(true);
    expect(await logOf(repoDir)).toContain(
      'li@acme.com: Change event "Black Friday sale, 25% off"',
    );
  });

  it("starts events.yaml when the repo has none", async () => {
    const repoDir = await clientRepo(true);
    await runCommand("event.publish", LAUNCH, as("li@acme.com", repoDir));
    expect(await eventsIn(repoDir)).toMatch(/^- id: spring-launch\n/);
    expect(await logOf(repoDir)).toHaveLength(2);
  });

  it("refuses an event the person couldn't see once it's saved", async () => {
    const repoDir = await repoWithEvents(false);
    const hidden = { ...LAUNCH, access: { groups: ["marketing"] } };
    expect(await runCommand("event.publish", hidden, as("li@acme.com", repoDir))).toEqual(
      failed(
        "invalid_input",
        "Name at least one of your own groups in access, or you couldn't see the event.",
      ),
    );
  });
});

describe("event.remove", () => {
  it("removes the event and commits as the person", async () => {
    const repoDir = await repoWithEvents(true);
    const removed = await runCommand(
      "event.remove",
      { id: "bfcm-2025" },
      as("li@acme.com", repoDir),
    );
    expect(removed).toMatchObject({ ok: true, result: { id: "bfcm-2025" } });
    const text = await eventsIn(repoDir);
    expect(text).not.toContain("bfcm-2025");
    expect(text).toContain("secret-launch");
    expect(await logOf(repoDir)).toContain('li@acme.com: Remove event "Black Friday sale"');
  });

  it("keeps the file's first comment when the first event goes, above the next event's own", async () => {
    const repoDir = await repoWithEvents(true, COMMENTED);
    await runCommand("event.remove", { id: "bfcm-2025" }, as("li@acme.com", repoDir));
    expect(await eventsIn(repoDir)).toBe(
      `# Acme's events.\n# Planned launch, not confirmed yet.\n${TEASER}${TRADE_SHOW}`,
    );
  });

  it("keeps the file's first comment when its only event goes", async () => {
    const repoDir = await repoWithEvents(true, `# Acme's events.\n${BFCM}`);
    await runCommand("event.remove", { id: "bfcm-2025" }, as("li@acme.com", repoDir));
    expect(await eventsIn(repoDir)).toBe("# Acme's events.\n[]\n");
  });

  it("removes a later event's comment with it", async () => {
    const repoDir = await repoWithEvents(true, COMMENTED);
    await runCommand("event.remove", { id: "spring-teaser" }, as("li@acme.com", repoDir));
    expect(await eventsIn(repoDir)).toBe(`# Acme's events.\n${BFCM}${TRADE_SHOW}`);
  });

  it("finds no event the person's groups can't see", async () => {
    const repoDir = await repoWithEvents(false);
    const input = { id: "secret-launch" };
    expect(await runCommand("event.remove", input, as("li@acme.com", repoDir))).toEqual(
      failed("not_found", "There is no event secret-launch."),
    );
    expect(await eventsIn(repoDir)).toBe(EVENTS);
  });
});
