import { APP_PACKAGES, packageOf, suppliedBy } from "@dipper/core";
import { expect, it } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import Type from "typebox";
import { Value } from "typebox/value";
import { createCustomBundler } from "./custom-bundler.ts";
import { besideOf, SUPPLIED } from "./custom-packages.ts";

const Manifest = Type.Object({ dependencies: Type.Record(Type.String(), Type.String()) });

function manifest(): Record<string, string> {
  const text = readFileSync(join(SUPPLIED, "../package.json"), "utf8");
  return Value.Parse(Manifest, JSON.parse(text)).dependencies;
}

it("installs every package on the list, and none that isn't", () => {
  const installed = Object.keys(manifest()).filter(
    (name) => !name.startsWith("@types/") && !name.startsWith("@dipper/"),
  );
  expect(installed.toSorted()).toEqual(APP_PACKAGES.map(({ name }) => name).toSorted());
});

it("finds the packages that come with another", () => {
  for (const { name, members = [] } of APP_PACKAGES) {
    for (const member of members) {
      expect([member, existsSync(join(besideOf(name), member))]).toEqual([member, true]);
      expect(suppliedBy(member)).toBe(name);
    }
  }
});

it("finds each stylesheet a package needs", () => {
  const sheets = APP_PACKAGES.flatMap(({ name, styles }) =>
    styles === undefined ? [] : [{ name, styles }],
  );
  for (const { name, styles } of sheets) {
    expect(packageOf(styles)).toBe(name);
    expect([styles, existsSync(join(SUPPLIED, styles))]).toEqual([styles, true]);
  }
});

/** What each package is usually imported for, where importing it whole isn't how it is used. */
const FILES: Readonly<Record<string, string>> = {
  motion: "motion/react",
  "us-atlas": "us-atlas/states-10m.json",
  "world-atlas": "world-atlas/countries-110m.json",
};
// Whole, these icon sets take seconds to compile. Code imports single icons from them.
const ICONS =
  'import { IconStar } from "@tabler/icons-react"; import { siMeta } from "simple-icons";';

it("compiles every package for both kinds of code", async () => {
  const names = APP_PACKAGES.flatMap(({ name, members = [] }) => [name, ...members]).filter(
    (name) => name !== "@tabler/icons-react" && name !== "simple-icons",
  );
  const imports = names.map(
    (name, index) => `import * as p${String(index)} from "${FILES[name] ?? name}";`,
  );
  const styles = APP_PACKAGES.flatMap(({ styles: file }) =>
    file === undefined ? [] : [`import "${file}";`],
  );
  const used = names.map((_, index) => `Object.keys(p${String(index)}).length`).join(" + ");
  const { code, css } = await createCustomBundler()({
    kind: "app",
    id: "everything",
    entry: "src/App.tsx",
    files: {
      "src/App.tsx": `${[ICONS, ...imports, ...styles].join("\n")}
export default () => <p title={siMeta.title}><IconStar />{${used}}</p>;`,
    },
  });
  expect(code).not.toMatch(/\brequire\("/u);
  expect(css).toContain(".react-flow");
}, 60_000);

it("refuses a path out of a package", async () => {
  for (const specifier of ["d3/../../../package.json", "d3/package.json?raw"]) {
    const error = await createCustomBundler()({
      kind: "app",
      id: "escape",
      entry: "src/App.tsx",
      files: { "src/App.tsx": `import x from "${specifier}"; export default () => String(x);` },
    }).catch((caught: unknown) => caught);
    expect(String(error)).toMatch(/Name the package/);
  }
});
