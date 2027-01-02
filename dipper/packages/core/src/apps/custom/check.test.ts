import { describe, expect, it } from "bun:test";
import type { App } from "@dipper/contracts";
import { customAppProblems, reviewCustomApp } from "./check.ts";

function baseCustomApp(overrides: Partial<App> = {}): App {
  return {
    id: "retention-crm",
    title: "Retention CRM",
    owner: "maya@acme.com",
    layout: [],
    datasets: {
      directory: { measures: ["orders.count"] },
    },
    custom: {
      version: 1,
      runtime: "v1",
      entry: "src/App.tsx",
      capabilities: {
        datasets: ["directory"],
        tables: ["notes"],
        functions: ["churn_score"],
        actions: ["app.create"],
      },
    },
    ...overrides,
  };
}

describe("customAppProblems", () => {
  it("refuses grid components, workbooks, or undeclared capability datasets", () => {
    expect(
      customAppProblems(
        baseCustomApp({
          layout: [{ id: "k1", type: "markdown", at: { x: 0, y: 0, w: 4, h: 4 }, text: "Hi" }],
        }),
      ),
    ).not.toEqual([]);

    expect(
      customAppProblems(
        baseCustomApp({
          custom: {
            version: 1,
            runtime: "v1",
            entry: "src/App.tsx",
            capabilities: { datasets: ["missing_dataset"] },
          },
        }),
      ),
    ).toEqual(["Custom app capability dataset missing_dataset isn't declared in datasets."]);
  });
});

describe("reviewCustomApp", () => {
  it("fails when the entry file, a declared table, or a declared function is missing", () => {
    const app = baseCustomApp();
    const result = reviewCustomApp({ app, files: {} });
    const joined = result.problems.join(" ");
    expect(joined).toContain("src/App.tsx");
    expect(joined).toContain("tables/notes.yaml");
    expect(joined).toContain("functions/churn_score.py");
  });

  it("refuses table schema files with mismatched names, duplicate columns, or reserved audit columns", () => {
    const app = baseCustomApp({
      custom: {
        version: 1,
        runtime: "v1",
        entry: "src/App.tsx",
        capabilities: { tables: ["notes"] },
      },
    });
    const badYaml = `name: wrong_name
columns:
  - name: updated_at
    type: timestamp
  - name: body
    type: text
  - name: body
    type: text
`;
    const result = reviewCustomApp({
      app,
      files: {
        "src/App.tsx": "export default function App() { return null; }",
        "tables/notes.yaml": badYaml,
      },
    });
    const joined = result.problems.join(" ");
    expect(joined).toContain("wrong_name");
    expect(joined).toContain("updated_at");
    expect(joined).toContain("body");
    expect(joined).not.toContain("is missing");
  });

  it("says which file is too large in the check that fails for it", () => {
    const { review } = reviewCustomApp({
      app: baseCustomApp(),
      files: { "src/App.tsx": "x".repeat(250_001) },
    });
    expect(review.checks[0]?.status).toBe("fail");
    expect(review.checks[0]?.detail).toStartWith("src/App.tsx exceeds");
  });

  it("says which table schema file has an alias it can't read", () => {
    const { problems } = reviewCustomApp({
      app: baseCustomApp(),
      files: {
        "src/App.tsx": "export default function App() { return null; }",
        "tables/notes.yaml": "name: notes\nwrite: *who\ncolumns:\n  - { name: body, type: text }\n",
      },
    });
    expect(problems.join(" ")).toMatch(/tables\/notes\.yaml: Unresolved alias .*who/);
  });
});
