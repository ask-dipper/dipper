// The build-app skill's recipe works as written (#404): every command input it shows passes that
// command's schema, and its minimal app goes from a new draft through publish to opening, with no
// input corrected along the way.
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import Type from "typebox";
import { Value } from "typebox/value";
import { beforeEach, describe, expect, it } from "vitest";
import { commands } from "../registry.ts";
import { draftsRepo, salesCube } from "../test/drafts-repo.ts";

const SKILL = fileURLToPath(new URL("built-in/build-app/SKILL.md", import.meta.url));

/** The inputs the skill writes as `command`: { ... }, by command, in order. */
function inlineInputs(text: string): [string, unknown][] {
  const flat = text.replaceAll(/\s+/g, " ");
  return [...flat.matchAll(/`([a-z_.]+)`(?:, whose input is exactly| with|:) (\{[^{}]*\})/g)].map(
    ([, name = "", json]) => [name, JSON.parse(json ?? "null")],
  );
}

/** The minimal app's app.edit input, the indented block, with Acme's members in place. */
function exampleEdit(text: string): unknown {
  // The example is the skill's last paragraph.
  const block = text
    .trimEnd()
    .slice(text.trimEnd().lastIndexOf("\n\n"))
    .replaceAll("TIME_DIMENSION", "orders.ordered_at")
    .replaceAll("MEASURE", "orders.count");
  return JSON.parse(block);
}

const fake = salesCube();

beforeEach(() => {
  fake.members.set("everyone", [
    { name: "orders.count", kind: "measure" },
    { name: "orders.ordered_at", kind: "dimension", type: "time", granularities: ["week"] },
  ]);
});

describe("the build-app skill", () => {
  it("writes each command's input as its schema takes it", async () => {
    const shown = inlineInputs(await readFile(SKILL, "utf8"));
    expect(shown.map(([name]) => name)).toEqual([
      "command.describe",
      "command.list",
      "app.create",
      "app.check",
      "app.draft.get",
      "app.publish",
      "view.open",
      "view.screenshot",
    ]);
    const wrong = shown.filter(([name, input]) => {
      const command = commands.find((each) => each.name === name);
      return command === undefined || !Value.Check(command.input, input);
    });
    expect(wrong).toEqual([]);
  });

  it("builds, publishes, and opens its minimal app as written", async () => {
    const text = await readFile(SKILL, "utf8");
    const repo = await draftsRepo(fake.cube);
    const run = async (name: string, input: unknown) => repo.run("li@acme.com", name, input);
    const app = "the-app-id";
    await expect(run("command.describe", { name: "app.edit" })).resolves.toMatchObject({
      ok: true,
    });
    await expect(run("app.create", { app, title: "The app's title" })).resolves.toMatchObject({
      ok: true,
    });
    await expect(run("app.edit", exampleEdit(text))).resolves.toMatchObject({
      ok: true,
      result: { problems: [] },
    });
    const draft = await run("app.draft.get", { app });
    expect(draft).toMatchObject({ ok: true, result: { problems: [] } });
    const version = draft.ok ? Value.Parse(versionOf, draft.result).version : -1;
    await expect(run("app.publish", { app, version })).resolves.toMatchObject({
      ok: true,
      result: { app: { id: app, components: ["Purchases", "Weekly purchases"] } },
    });
    await expect(run("view.open", { page: "app", app })).resolves.toMatchObject({ ok: true });
  });
});

const versionOf = Type.Object({ version: Type.Integer() });
