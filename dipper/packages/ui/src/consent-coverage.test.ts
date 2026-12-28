// The consent page (client/pages/auth/consent.tsx) tells a person what an app that asks to write
// can change. This fails when the external MCP gains a write command the page doesn't describe.
import { commandsOn } from "@dipper/core";
import { expect, test } from "bun:test";

/** The kinds of thing the page says a writing app can change or start: apps, hubs, events, terms, the brand context, loads, alerts, long-running tasks, scripts, and notes. */
const DESCRIBED = new Set([
  "app",
  "hub",
  "event",
  "term",
  "context",
  "load",
  // Only alerts on this profile (core's routines/calls.ts).
  "routine",
  // Only long-running tasks (core's commands/work.ts).
  "run",
  "code",
  "note",
  "skill",
]);

/** Additional write command groups described in DeveloperDisclosure for the developer MCP scope. */
const DEVELOPER_DESCRIBED = new Set([
  ...DESCRIBED,
  "access",
  "ai",
  "cube",
  "dbt",
  "dimension",
  "draft",
  "function",
  "home",
  "metric",
  "model",
  "analysis",
  "person",
  "run",
  "schedule",
  "segment",
  "settings",
  "skill",
  "source",
  "stack",
  "theme",
  "usage",
]);

test("the consent page describes every kind of write command the external MCP offers", () => {
  const writes = commandsOn({ name: "mcp" }).filter(({ effects }) => effects === "write");
  const missing = writes.map(({ name }) => name).filter((name) => !DESCRIBED.has(groupOf(name)));
  expect(
    missing,
    "The consent page doesn't say an app can do these. Say so in packages/ui/src/client/pages/auth/consent.tsx, then add the group to DESCRIBED.",
  ).toEqual([]);
});

test("the developer consent disclosure describes every kind of write command on the developer MCP profile", () => {
  const writes = commandsOn({ name: "mcp", profile: "developer" }).filter(
    ({ effects }) => effects === "write",
  );
  const missing = writes
    .map(({ name }) => name)
    .filter((name) => !DEVELOPER_DESCRIBED.has(groupOf(name)));
  expect(
    missing,
    "The developer consent disclosure doesn't say an app can do these. Say so in DeveloperDisclosure in packages/ui/src/client/pages/auth/consent.tsx, then add the group to DEVELOPER_DESCRIBED.",
  ).toEqual([]);
});

/** The part of a command's name before its first dot, such as app in app.publish. */
function groupOf(name: string): string {
  return name.split(".", 1)[0] ?? name;
}
