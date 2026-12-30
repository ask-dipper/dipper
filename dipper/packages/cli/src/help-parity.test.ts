// Local and hosted `dipper help` share one printer and the same command.describe details.
import { afterEach, describe, expect, it } from "bun:test";
import { commandsOn, describeForHelp, isRecord } from "@dipper/core";
import { help } from "./help.ts";
import { closeHosts, json, laptop, startHost } from "../test/fake-host.ts";

afterEach(closeHosts);

const CLI_SURFACE = { name: "cli", via: "process", scope: "write" } as const;

const stringField = (body: unknown, key: string): string | undefined =>
  isRecord(body) && typeof body[key] === "string" ? body[key] : undefined;

async function hostedDescribe() {
  const all = commandsOn(CLI_SURFACE);
  return startHost({
    "/api/commands/command.describe": (got, response) => {
      const name = stringField(got.body, "name");
      const command = all.find((each) => each.name === name);
      if (command === undefined) {
        json(response, { ok: false, error: { code: "not_found", message: "Not found." } });
        return;
      }
      json(response, {
        ok: true,
        result: describeForHelp(all, command, {
          op: stringField(got.body, "op"),
          type: stringField(got.body, "type"),
          field: stringField(got.body, "field"),
        }),
      });
    },
  });
}

describe("local and hosted command help parity", () => {
  it("prints identical help (aside from --as <email>) for run-starting, admin, and example commands", async () => {
    const host = await hostedDescribe();
    const { run } = await laptop({ DIPPER_HOST_URL: host.url, DIPPER_TOKEN: "t" });

    for (const [name, expected] of [
      ["load.start", "[--wait]"],
      ["ai.key.set", "Admin account required."],
      ["usage.totals", "Example:"],
    ] as const) {
      const local = help(name);
      expect("text" in local).toBe(true);
      const localText = "text" in local ? local.text : "";
      const hosted = await run(["help", name]);
      expect(hosted.code).toBe(0);
      expect(localText).toContain(expected);
      expect(hosted.out).toContain(expected);
      expect(hosted.out.trim()).toBe(localText.replaceAll("dipper --as <email>", "dipper").trim());
    }
  });

  it("drills into app.edit identically with --op, --component, and --field", async () => {
    const host = await hostedDescribe();
    const { run } = await laptop({ DIPPER_HOST_URL: host.url, DIPPER_TOKEN: "t" });

    const cases: readonly (readonly [
      string[],
      { op?: string; component?: string; field?: string },
    ])[] = [
      [["--op", "component.add"], { op: "component.add" }],
      [["--op", "component.update"], { op: "component.update" }],
      [["--component", "map"], { component: "map" }],
      [["--component", "map", "--field", "metrics"], { component: "map", field: "metrics" }],
    ];

    for (const [flags, options] of cases) {
      const local = help("app.edit", false, undefined, options);
      expect("text" in local).toBe(true);
      const localText = "text" in local ? local.text : "";
      const hosted = await run(["help", "app.edit", ...flags]);
      expect(hosted.code).toBe(0);
      expect(hosted.out.trim()).toBe(localText.replaceAll("dipper --as <email>", "dipper").trim());
    }
  });

  it("still prints help when an older server returns fewer fields", async () => {
    const host = await startHost({
      "/api/commands/command.describe": (_got, response) => {
        json(response, {
          ok: true,
          result: {
            name: "legacy.read",
            description: "Reads legacy data.",
            effects: "read",
            role: "viewer",
            input: { type: "object", properties: {} },
          },
        });
      },
    });
    const { run } = await laptop({ DIPPER_HOST_URL: host.url, DIPPER_TOKEN: "t" });
    const hosted = await run(["help", "legacy.read"]);
    expect(hosted.code).toBe(0);
    expect(hosted.out).toContain("legacy.read  (read, viewer)");
    expect(hosted.out).toContain("Access: Minimum role: viewer.");
    expect(hosted.out).toContain("Input schema:");
  });
});
