// Exhaustive enforcement and unit tests for routine-scoped command grants (concept/routines.md).
import { describe, expect, it } from "bun:test";
import { asksFirst } from "../asks.ts";
import { commands } from "../registry.ts";
import { addRoutineGrant, grantMatches, grantTargetOf, ROUTINE_GRANT_POLICY } from "./grants.ts";
import type { RoutineGrant } from "./schema.ts";

function isGatedByPolicy(command: (typeof commands)[number]): boolean {
  if (command.name === "web.read") {
    return true;
  }
  return (
    asksFirst(command, {}) ||
    (command.name === "app.restore_version" && asksFirst(command, { replace: true }))
  );
}

describe("ROUTINE_GRANT_POLICY completeness and red lines", () => {
  it("classifies web.read and every command that asks first", () => {
    const gated = commands.filter(isGatedByPolicy).map(({ name }) => name);
    const missing = gated.filter((name) => ROUTINE_GRANT_POLICY[name] === undefined);
    expect(missing).toEqual([]);

    const registered = new Set(commands.map(({ name }) => name));
    const stale = Object.keys(ROUTINE_GRANT_POLICY).filter((name) => !registered.has(name));
    expect(stale).toEqual([]);
  });

  it("never allows deletes, discards, external commands, write routines, or non-agent writes", () => {
    const forbiddenNames = commands.filter(
      ({ name, effects, agent }) =>
        ROUTINE_GRANT_POLICY[name] !== undefined &&
        (name.endsWith(".remove") ||
          name.endsWith(".discard") ||
          effects === "external" ||
          (name.startsWith("routine.") && effects === "write") ||
          agent === false),
    );
    const wronglyAllowed = forbiddenNames.filter(
      ({ name }) => ROUTINE_GRANT_POLICY[name]?.allow !== "never",
    );
    expect(wronglyAllowed.map(({ name }) => name)).toEqual([]);
  });

  it("never allows specific red-line commands named in concept/routines.md", () => {
    for (const name of [
      "dbt.cleanup",
      "load.history.trim.apply",
      "load.history.trim.rebuild",
      "load.history.cancel",
      "run.cancel",
      "app.restore_version",
      "model.rename",
      "access.edit",
      "access.person.invite",
      "event.publish",
      "skill.publish",
      "alert.create",
      "alert.update",
      "alert.resume",
      "feedback.file",
      "routine.create",
      "routine.update",
      "routine.pause",
      "routine.resume",
      "routine.remove",
      "routine.run",
      "routine.grant.revoke",
      "token.create",
      "token.revoke",
      "source.key.set",
      "source.key.remove",
    ]) {
      expect(ROUTINE_GRANT_POLICY[name]?.allow).toBe("never");
      expect(grantTargetOf(name, { app: "weekly-sales", id: "x", name: "x" })).toBeUndefined();
    }
  });
});

describe("publishes whose text carries who sees them", () => {
  it("never offers or honors a grant for event.publish or skill.publish", () => {
    const calls = [
      {
        command: "event.publish",
        input: {
          id: "spring-sale",
          type: "launch",
          title: "Spring sale",
          dates: { start: "2026-03-05" },
        },
      },
      {
        command: "skill.publish",
        input: { skill: "pricing", text: "---\nname: pricing\ndescription: Price a quote.\n---\n" },
      },
    ];
    for (const { command, input } of calls) {
      expect(grantTargetOf(command, input)).toBeUndefined();
      // A grant saved before they were refused no longer lets the call run unasked.
      const saved: RoutineGrant = {
        id: `old-${command}`,
        command,
        target: command === "event.publish" ? "event:spring-sale" : "skill:pricing",
        label: "Saved before",
        grantedAt: "2026-11-18T14:00:00.000Z",
      };
      expect(grantMatches(saved, command, input)).toBe(false);
    }
  });
});

describe("input-aware red lines for app.set and draft.publish", () => {
  it("allows app.set title/icon/color on an app while blocking access/archive/lock/owner fields", () => {
    expect(grantTargetOf("app.set", { app: "weekly-sales", title: "New title" })).toEqual({
      target: "app:weekly-sales",
      label: "Update settings for app weekly-sales",
    });

    const grant: RoutineGrant = {
      id: "g1",
      command: "app.set",
      target: "app:weekly-sales",
      label: "Update settings for app weekly-sales",
      grantedAt: "2026-11-18T14:00:00.000Z",
    };
    expect(grantMatches(grant, "app.set", { app: "weekly-sales", icon: "chart" })).toBe(true);
    expect(grantMatches(grant, "app.set", { app: "other-app", title: "Other" })).toBe(false);

    for (const field of ["archived", "visibility", "groups", "owner", "locked"] as const) {
      const blocked = { app: "weekly-sales", title: "Fine", [field]: "changed" };
      expect(grantTargetOf("app.set", blocked)).toBeUndefined();
      expect(grantMatches(grant, "app.set", blocked)).toBe(false);
    }
  });

  it("allows draft.publish by (kind, name) except cube.access and cube.edit", () => {
    expect(
      grantTargetOf("draft.publish", { kind: "cube.access", name: "orders", version: 1 }),
    ).toBeUndefined();

    const accessGrant: RoutineGrant = {
      id: "g-bad",
      command: "draft.publish",
      target: "cube.access:orders",
      label: "Bad",
      grantedAt: "2026-11-18T14:00:00.000Z",
    };
    expect(
      grantMatches(accessGrant, "draft.publish", { kind: "cube.access", name: "orders" }),
    ).toBe(false);

    const edit = { kind: "cube.edit", name: "orders", version: 1 };
    expect(grantTargetOf("draft.publish", edit)).toBeUndefined();
    expect(
      grantMatches({ ...accessGrant, target: "cube.edit:orders" }, "draft.publish", edit),
    ).toBe(false);

    const target = grantTargetOf("draft.publish", {
      kind: "metric",
      name: "orders.aov",
      version: 2,
    });
    expect(target).toEqual({
      target: "metric:orders.aov",
      label: "Publish metric orders.aov",
    });
    const metricGrant: RoutineGrant = {
      id: "g-metric",
      command: "draft.publish",
      target: "metric:orders.aov",
      label: "Publish metric orders.aov",
      grantedAt: "2026-11-18T14:00:00.000Z",
    };
    expect(grantMatches(metricGrant, "draft.publish", { kind: "metric", name: "orders.aov" })).toBe(
      true,
    );
    expect(
      grantMatches(metricGrant, "draft.publish", { kind: "metric", name: "orders.count" }),
    ).toBe(false);
    expect(
      grantMatches(metricGrant, "draft.publish", { kind: "segment", name: "orders.aov" }),
    ).toBe(false);
  });
});

describe("web.read path-prefix grants and query smuggling rejection", () => {
  it("scopes to normalized scheme + host + path prefix and matches subpaths only", () => {
    const derived = grantTargetOf("web.read", { url: "HTTPS://Docs.Example.com/releases/" });
    expect(derived).toEqual({
      target: "https://docs.example.com/releases",
      label: "Read docs.example.com/releases",
    });

    const grant: RoutineGrant = {
      id: "g-web",
      command: "web.read",
      target: "https://docs.example.com/releases",
      label: "Read docs.example.com/releases",
      grantedAt: "2026-11-18T14:00:00.000Z",
    };
    expect(grantMatches(grant, "web.read", { url: "https://docs.example.com/releases" })).toBe(
      true,
    );
    expect(grantMatches(grant, "web.read", { url: "https://docs.example.com/releases/" })).toBe(
      true,
    );
    expect(
      grantMatches(grant, "web.read", { url: "https://docs.example.com/releases/v2/notes#top" }),
    ).toBe(true);
    expect(
      grantMatches(grant, "web.read", { url: "https://docs.example.com/releases-other" }),
    ).toBe(false);
    expect(grantMatches(grant, "web.read", { url: "https://docs.example.com/other" })).toBe(false);
    expect(
      grantMatches(grant, "web.read", { url: "https://docs.example.com/releases/../admin" }),
    ).toBe(false);
    expect(grantMatches(grant, "web.read", { url: "http://docs.example.com/releases" })).toBe(
      false,
    );
  });

  it("handles root grants and rejects query strings, credentials, and encoded traversal", () => {
    const rootDerived = grantTargetOf("web.read", { url: "https://status.example.com" });
    expect(rootDerived).toEqual({
      target: "https://status.example.com/",
      label: "Read pages on status.example.com",
    });
    const rootGrant: RoutineGrant = {
      id: "g-root",
      command: "web.read",
      target: "https://status.example.com/",
      label: "Read pages on status.example.com",
      grantedAt: "2026-11-18T14:00:00.000Z",
    };
    expect(grantMatches(rootGrant, "web.read", { url: "https://status.example.com/" })).toBe(true);
    expect(
      grantMatches(rootGrant, "web.read", { url: "https://status.example.com/incidents/1" }),
    ).toBe(true);
    expect(
      grantMatches(rootGrant, "web.read", { url: "https://status.example.com.evil.com/" }),
    ).toBe(false);

    for (const badUrl of [
      "https://status.example.com/incidents?token=secret",
      "https://status.example.com/incidents?",
      "https://user:pass@status.example.com/incidents",
      "https://status.example.com/releases/%2e%2e/admin",
      "https://status.example.com/releases%2fother",
      "https://status.example.com/releases%5cother",
    ]) {
      expect(grantTargetOf("web.read", { url: badUrl })).toBeUndefined();
      expect(grantMatches(rootGrant, "web.read", { url: badUrl })).toBe(false);
    }

    // Stored wildcard or malformed target cannot match anything for web.read.
    const tampered: RoutineGrant = { ...rootGrant, target: "https://" };
    expect(grantMatches(tampered, "web.read", { url: "https://status.example.com/" })).toBe(false);
  });
});

describe("resource keys for eligible write commands and deduplication", () => {
  it("extracts resource keys across app, load, source, pin, and targetless writes", () => {
    expect(grantTargetOf("app.publish", { app: "weekly-sales" })).toEqual({
      target: "app:weekly-sales",
      label: "Publish app weekly-sales",
    });
    expect(grantTargetOf("load.start", { load: "shopify_orders" })).toEqual({
      target: "load:shopify_orders",
      label: "Start load shopify_orders",
    });
    expect(grantTargetOf("home.mirror.refresh", {})).toEqual({
      target: "*",
      label: "Refresh Home numbers",
    });
    expect(grantTargetOf("pin.add", { app: "weekly-sales" })).toEqual({
      target: "app:weekly-sales",
      label: "Pin app weekly-sales",
    });
    expect(grantTargetOf("pin.add", { hub: "revenue" })).toEqual({
      target: "hub:revenue",
      label: "Pin hub revenue",
    });
    expect(grantTargetOf("source.add", { source: "stripe" })).toEqual({
      target: "source:stripe",
      label: "Turn on source stripe",
    });
    expect(grantTargetOf("source.add", { source: "stripe", connection: "eu" })).toEqual({
      target: "source:stripe:eu",
      label: "Turn on source stripe (eu)",
    });
  });

  it("deduplicates grants by command and target", () => {
    const first: RoutineGrant = {
      id: "g1",
      command: "web.read",
      target: "https://docs.example.com/releases",
      label: "Read docs.example.com/releases",
      grantedAt: "2026-11-18T14:00:00.000Z",
    };
    const duplicate: RoutineGrant = { ...first, id: "g2", grantedAt: "2026-11-19T14:00:00.000Z" };
    const distinct: RoutineGrant = {
      id: "g3",
      command: "app.publish",
      target: "app:weekly-sales",
      label: "Publish app weekly-sales",
      grantedAt: "2026-11-19T14:00:00.000Z",
    };
    const merged = addRoutineGrant(addRoutineGrant([first], duplicate), distinct);
    expect(merged).toEqual([first, distinct]);
  });

  it("saves no grant for a command that is never granted, such as from a card opened before", () => {
    const stale: RoutineGrant = {
      id: "g-stale",
      command: "skill.publish",
      target: "skill:pricing",
      label: "Save skill pricing",
      grantedAt: "2026-11-19T14:00:00.000Z",
    };
    expect(addRoutineGrant([], stale)).toEqual([]);
  });
});
