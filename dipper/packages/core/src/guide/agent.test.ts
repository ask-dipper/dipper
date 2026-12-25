import { join } from "node:path";
import { Value } from "typebox/value";
import { expect, it } from "bun:test";
import { declaredOptions } from "../apps/components/review.ts";
import { commands, everyCommand } from "../registry.ts";
import { problemsIn } from "../workflows/check.ts";
import { aroundOf } from "../workflows/files.ts";
import { NamedWorkflow } from "../workflows/schema.ts";
import { agentGuidesFor } from "./agent.ts";

const person = (role: "viewer" | "editor" | "developer") => ({
  person: { email: `${role}@acme.com`, role, admin: false, support: false as const, groups: [] },
  surface: { name: "chat" as const },
});

it("gives editors a guide for each kind of app they can build", async () => {
  const names = (await agentGuidesFor(person("editor"))).map(({ name }) => name);
  for (const guide of [
    "build-a-custom-app",
    "build-a-custom-component",
    "build-a-dashboard",
    "build-a-document",
    "build-a-driver-tree",
    "build-a-spreadsheet",
  ]) {
    expect(names).toContain(guide);
  }
  const forViewers = (await agentGuidesFor(person("viewer"))).map(({ name }) => name);
  expect(forViewers).not.toContain("build-a-document");
  expect(forViewers).not.toContain("build-a-custom-app");
});

it("names only commands that exist", async () => {
  const known = new Set(commands.map(({ name }) => name));
  const guides = await agentGuidesFor(person("developer"));
  const unknown = guides.flatMap((guide) =>
    guide.commands.filter((name) => !known.has(name)).map((name) => `${guide.name}: ${name}`),
  );
  expect(unknown).toEqual([]);
});

it("teaches the document steps the chat prompt no longer carries", async () => {
  const guides = await agentGuidesFor(person("editor"));
  const document = guides.find(({ name }) => name === "build-a-document")?.instructions ?? "";
  for (const step of [
    "document: true",
    "document.block.add",
    "{{metric:",
    "position",
    "dataset.run",
  ]) {
    expect(document).toContain(step);
  }
  const custom = guides.find(({ name }) => name === "build-a-custom-app")?.instructions ?? "";
  for (const step of [
    "def run(input)",
    "dipper.actions.request",
    "customer_key",
    "app.restore_version",
  ]) {
    expect(custom).toContain(step);
  }
});

it("offers the custom app guide to an external assistant only where it can write the code", async () => {
  const over = async (profile: "analyst" | "developer"): Promise<string[]> => {
    const surface = { name: "mcp" as const, profile, scope: "write" as const };
    const guides = await agentGuidesFor({ ...person("developer"), surface });
    return guides.map(({ name }) => name);
  };
  expect(await over("analyst")).toContain("build-a-document");
  expect(await over("analyst")).not.toContain("build-a-custom-app");
  expect(await over("analyst")).not.toContain("build-a-workflow");
  expect(await over("developer")).toContain("build-a-custom-app");
  expect(await over("developer")).not.toContain("build-a-pipeline");
});

it("shows a workflow that can run", async () => {
  const guides = await agentGuidesFor(person("editor"));
  const guide = guides.find(({ name }) => name === "build-a-workflow")?.instructions ?? "";
  const example: unknown = JSON.parse(/```json\n([\s\S]*?)```/u.exec(guide)?.[1] ?? "");
  if (!Value.Check(NamedWorkflow, example)) {
    throw new Error("The guide's example isn't a workflow.");
  }
  const { name: _name, ...flow } = example;
  const repo = join(import.meta.dirname, "no-such-client");
  expect(await problemsIn(flow, aroundOf(repo, everyCommand))).toEqual([]);
});

it("shows a custom component's settings as the check takes them", async () => {
  const guides = await agentGuidesFor(person("editor"));
  const guide = guides.find(({ name }) => name === "build-a-custom-component")?.instructions ?? "";
  const settings = /## Settings[\s\S]*?```json\n([\s\S]*?)```/u.exec(guide)?.[1] ?? "";
  expect(declaredOptions({ "options.json": settings })).toHaveProperty("options.target");
});

it("teaches arranging Home to everyone, but not where Home can't be changed", async () => {
  const guides = await agentGuidesFor(person("viewer"));
  const home = guides.find(({ name }) => name === "arrange-home");
  expect(home?.instructions).toContain("home.layout.edit");
  const surface = { name: "mcp" as const, profile: "developer" as const, scope: "write" as const };
  const over = await agentGuidesFor({ ...person("developer"), surface });
  expect(over.map(({ name }) => name)).not.toContain("arrange-home");
});
