// A code run edits drafts, and keeps a change that would ask the person first for one question
// after the run (concept/sandbox.md).
import { beforeEach, describe, expect, it } from "vitest";
import { runCommand } from "../registry.ts";
import { callLine, doneLine, fakeSandbox, type RunSide } from "../sandbox/fake.ts";
import { draftsRepo, salesCube, type DraftsRepo } from "../test/drafts-repo.ts";

const fake = salesCube();
let repo: DraftsRepo;

beforeEach(async () => {
  repo = await draftsRepo(fake.cube);
});

/** Each call the run makes, with Dipper's answer, then the run's last line. */
async function calling(run: RunSide, calls: readonly [string, unknown][], error?: string) {
  await run.read();
  const answers: unknown[] = [];
  for (const [name, input] of calls) {
    run.write(callLine(name, input));
    answers.push(JSON.parse((await run.read()) ?? "null"));
  }
  run.write(
    doneLine({ printed: JSON.stringify(answers), ...(error === undefined ? {} : { error }) }),
  );
}

/** Runs a script that makes these calls, as Omar in the chat. */
async function codeRun(calls: readonly [string, unknown][], error?: string) {
  const sandbox = fakeSandbox(async (run) => calling(run, calls, error));
  const as = { ...repo.as("omar@acme.com"), surface: { name: "chat" as const }, sandbox };
  return runCommand("code.run", { code: "..." }, as);
}

const resize = { app: "sales", ops: [{ op: "layout.resize", id: "orders", w: 4 }] };

describe("code.run and drafts", () => {
  it("edits a draft as the person", async () => {
    const ran = await codeRun([["app.edit", resize]]);
    expect(ran).toMatchObject({ ok: true, result: { calls: [{ command: "app.edit", ok: true }] } });
    expect(ran.ok ? JSON.stringify(ran.result) : "").not.toContain("asks");
    await expect(
      repo.run("omar@acme.com", "app.draft.get", { app: "sales" }),
    ).resolves.toMatchObject({ ok: true, result: { changed: ["orders"] } });
  });

  it("keeps a change that would ask first, unrun, and lists it", async () => {
    const publish = { app: "sales", version: 1 };
    const ran = await codeRun([
      ["app.edit", resize],
      ["app.publish", publish],
    ]);
    expect(ran).toMatchObject({
      ok: true,
      result: {
        calls: [
          { command: "app.edit", ok: true },
          { command: "app.publish", ok: true },
        ],
        asks: [{ command: "app.publish", input: publish }],
      },
    });
    expect(ran.ok ? JSON.stringify(ran.result) : "").toContain('\\"asked\\":true');
    // Nothing was published: the draft is still there.
    await expect(
      repo.run("omar@acme.com", "app.draft.get", { app: "sales" }),
    ).resolves.toMatchObject({ ok: true, result: { changed: ["orders"] } });
  });

  it("refuses inside the run a change it couldn't ask about", async () => {
    const publish = { app: "sales", version: 1 };
    const ran = await codeRun([
      ["app.publish", { app: "sales" }],
      ["app.set", { nope: 1 }],
      ["app.publish", publish],
      ["app.discard", { app: "sales" }],
      ["app.discard", { app: "sales", version: 1 }],
    ]);
    const printed = ran.ok ? JSON.stringify(ran.result) : "";
    expect(printed).toContain("Publish needs the draft's version.");
    expect(printed).toContain("Discarding a draft's changes needs the draft's version.");
    expect(printed).toContain("Read the draft with app.draft.get");
    expect(printed).toContain("invalid_input");
    expect(ran).toMatchObject({
      ok: true,
      result: { asks: [{ command: "app.publish", input: publish }, { command: "app.discard" }] },
    });
  });

  it("runs none of the changes it asked for when the script fails", async () => {
    const ran = await codeRun([["app.discard", { app: "sales", version: 0 }]], "ValueError: no");
    expect(ran).toMatchObject({ ok: false, error: { code: "invalid_input" } });
    expect(ran.ok ? "" : ran.error.message).toContain("None of the changes it asked for were run.");
  });
});
