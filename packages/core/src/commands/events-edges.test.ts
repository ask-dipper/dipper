// Edges of the event commands: a broken events.yaml, a slow Cube, a hand-written empty file, and a
// first commit that git refuses.
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { git } from "../repo/git.ts";
import { runCommand } from "../registry.ts";
import { clientRepo, clientRepoWith, failed } from "./client-repo.ts";
import { fakeCube } from "../test/fake-cube.ts";

/** Two events with one id, the second hidden from everyone but marketing. */
const BROKEN = `- { id: sale, type: promotion, title: Sale, dates: { start: 2026-03-01 }, added: { by: maya@acme.com, at: 2026-02-01 } }
- id: sale
  type: launch
  title: Secret launch
  dates: { start: 2026-03-02 }
  link: https://acme.com/secret
  access: { groups: [marketing] }
  added: { by: ana@acme.com, at: 2026-02-10 }
`;

const SALE = `- id: sale
  type: promotion
  title: Sale
  dates: { start: 2026-03-01 }
  added: { by: maya@acme.com, at: 2026-02-01 }
`;

const LAUNCH = {
  id: "spring-launch",
  type: "launch",
  title: "Spring collection launch",
  dates: { start: "2026-03-05" },
};

const fake = fakeCube();

beforeEach(() => {
  fake.members.set("everyone", [
    { name: "orders.sales_channel", kind: "dimension", type: "string" },
  ]);
});

const { as } = fake;
const eventsIn = async (repoDir: string) => readFile(join(repoDir, "events.yaml"), "utf8");

const repoWith = async (events: string, history = false): Promise<string> =>
  clientRepoWith("events.yaml", events, history);

describe("a broken events.yaml", () => {
  it("is reported without the problems, which can name events the person can't see", async () => {
    const repoDir = await repoWith(BROKEN);
    await expect(runCommand("event.list", {}, as("sam@acme.com", repoDir))).resolves.toEqual(
      failed(
        "invalid_file",
        "events.yaml has problems, so Dipper can't read its events. Run dipper validate.",
      ),
    );
    await expect(runCommand("event.publish", LAUNCH, as("li@acme.com", repoDir))).resolves.toEqual(
      failed(
        "invalid_file",
        "events.yaml has problems, so Dipper can't change it. Run dipper validate.",
      ),
    );
  });
});

describe("event.publish", () => {
  it("asks Cube about the scope before it locks the repo, so others' changes go on meanwhile", async () => {
    const repoDir = await repoWith(SALE, true);
    fake.replies.push({
      delayMs: 1500,
      annotation: {
        measures: {},
        dimensions: { "orders.sales_channel": { title: "Channel", type: "string" } },
        timeDimensions: {},
      },
      data: [{ "orders.sales_channel": "web" }],
    });
    const finished: string[] = [];
    const scoped = { ...LAUNCH, scope: { sales_channel: ["web"] } };
    const publish = runCommand("event.publish", scoped, as("li@acme.com", repoDir)).then(
      (reply) => {
        finished.push("publish");
        return reply;
      },
    );
    // The publish is now waiting on Cube. A change that needs no Cube goes first.
    await new Promise((resolve) => setTimeout(resolve, 300));
    const removed = await runCommand("event.remove", { id: "sale" }, as("li@acme.com", repoDir));
    finished.push("remove");
    expect(removed).toMatchObject({ ok: true });
    await expect(publish).resolves.toMatchObject({ ok: true });
    expect(finished).toEqual(["remove", "publish"]);
    const text = await eventsIn(repoDir);
    expect(text).not.toContain("id: sale\n");
    expect(text).toContain("id: spring-launch\n");
  });

  it("writes a hand-written [] file's first event as a block", async () => {
    const repoDir = await repoWith("[]\n");
    await runCommand("event.publish", LAUNCH, as("li@acme.com", repoDir));
    await expect(eventsIn(repoDir)).resolves.toMatch(/^- id: spring-launch\n {2}type: launch\n/);
  });

  it("leaves git's index clean when the first commit of events.yaml fails", async () => {
    const repoDir = await clientRepo(true);
    const hooks = join(repoDir, ".git", "hooks");
    await mkdir(hooks, { recursive: true });
    await writeFile(join(hooks, "pre-commit"), "#!/bin/sh\nexit 1\n");
    await chmod(join(hooks, "pre-commit"), 0o755);
    await expect(runCommand("event.publish", LAUNCH, as("li@acme.com", repoDir))).resolves.toEqual(
      failed("upstream", "Git couldn't commit the change to events.yaml, so Dipper undid it."),
    );
    await expect(git(repoDir, ["status", "--porcelain"])).resolves.toBe("");
  });
});
