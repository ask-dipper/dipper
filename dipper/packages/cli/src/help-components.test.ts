// app.edit takes any kind of card, so its help names the kinds and says how to read one, in place
// of every kind's whole schema.
import { expect, it } from "bun:test";
import { isRecord } from "@dipper/core";
import { help, type HelpOptions } from "./help.ts";
import { laptop } from "../test/fake-host.ts";

function textOf(options: HelpOptions = {}, all = false, name = "app.edit"): string {
  const shown = help(name, all, undefined, options);
  if ("error" in shown) {
    throw new Error(shown.error);
  }
  return shown.text;
}

it("names every kind of component and how to read one, instead of all their schemas", () => {
  const text = textOf({ op: "component.add" });
  expect(text.length).toBeLessThan(8_000);
  const kinds =
    /^Component kinds: (?<kinds>.+)$/mu.exec(text)?.groups?.["kinds"]?.split(", ") ?? [];
  for (const kind of ["kpi", "line", "stacked_area", "table", "custom"]) {
    expect(kinds).toContain(kind);
  }
  for (const component of kinds) {
    expect(textOf({ component })).toContain("Settings:");
  }
  expect(text).toContain("dipper help app.edit --component <kind>");
  expect(text).toContain("dipper help app.edit --op component.add --all");
  // The rest of the op's own fields stay.
  expect(text).toContain('"fill"');
});

it("prints every kind's whole schema with --all", async () => {
  const text = textOf({ op: "component.add" }, true);
  expect(text.length).toBeGreaterThan(100_000);
  expect(text).toContain("5-digit FIPS");
  const { run } = await laptop();
  const flags = ["help", "app.edit", "--op", "component.add", "--all"];
  expect((await run(flags)).out).toBe(text);
});

it("takes --all with a command only for an op", async () => {
  const { run } = await laptop();
  for (const flags of [[], ["--component", "line"], ["--op", "component.add", "--field", "y"]]) {
    const refused = await run(["help", "app.edit", "--all", ...flags]);
    expect(refused).toMatchObject({ code: 1 });
    expect(refused.err).toContain("Use --all on its own, or with a command and --op");
  }
});

it("makes --op, --component and --field easy to find", async () => {
  const { run } = await laptop();
  const index = (await run(["--help"])).out;
  expect(index).toContain("dipper help <command> --op <op> [--all]");
  expect(index).toContain("dipper help app.edit --component <kind> [--field <field>]");
  const command = textOf();
  expect(command).toContain("dipper help app.edit --op <op>");
  expect(command).toContain("dipper help app.edit --component <kind>");
  expect(textOf({ component: "line" })).toContain(
    "dipper help app.edit --component line --field <field>",
  );
  expect(textOf({ op: "component.update" })).toContain(
    "dipper help app.edit --op component.update --component <kind>",
  );
  expect(textOf({}, false, "home.layout.edit")).toContain("dipper help home.layout.edit --op <op>");
  expect(textOf({}, false, "home.layout.edit")).not.toContain("--component");
  expect(textOf({}, false, "query.run")).not.toContain("--op");
});

it("leaves the schema itself readable as JSON", () => {
  const text = textOf({ op: "component.add" });
  const schema: unknown = JSON.parse(text.slice(text.indexOf("Input schema:") + 13));
  expect(isRecord(schema)).toBe(true);
});
