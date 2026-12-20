import { expect, it } from "bun:test";
import { commands } from "../registry.ts";
import { agentGuidesFor } from "./agent.ts";

const person = (role: "viewer" | "editor" | "developer") => ({
  person: { email: `${role}@acme.com`, role, admin: false, support: false as const, groups: [] },
  surface: { name: "chat" as const },
});

it("gives editors a guide for each kind of app they can build", async () => {
  const names = (await agentGuidesFor(person("editor"))).map(({ name }) => name);
  for (const guide of [
    "build-a-custom-app",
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
  for (const step of ["document: true", "document.block.add", "{{metric:", "position"]) {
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
