// The files and manifest app.create gives a new draft.
import { posix } from "node:path";
import { CUSTOM_APP_RUNTIME } from "@dipper/contracts";
import { stringify } from "yaml";
import { WRITTEN_OUT } from "../../repo/yaml-print.ts";
import type { CustomDraft } from "../drafts/schema.ts";
import type { CreateCustomInput } from "./input.ts";

function starterEntry(title: string): string {
  return `import { useEffect, useState } from "react";
import { dipper } from "@dipper/sdk";

export default function App() {
  const [viewer, setViewer] = useState("");

  useEffect(() => {
    let active = true;
    void dipper.user.current().then(
      (current) => {
        if (active) setViewer(\`\${current.name} (\${current.role})\`);
      },
      () => {},
    );
    return () => {
      active = false;
    };
  }, []);

  return (
    <main
      style={{
        minHeight: "100vh",
        padding: 24,
        background: "var(--theme-page)",
        color: "var(--theme-text)",
        fontFamily: "var(--theme-font)",
      }}
    >
      <section
        style={{
          maxWidth: 720,
          padding: 24,
          background: "var(--theme-card)",
          border: "1px solid var(--theme-border)",
          borderRadius: "var(--theme-radius-card)",
          boxShadow: "var(--theme-shadow-card)",
        }}
      >
        <h1 style={{ margin: "0 0 8px", fontSize: "var(--theme-size-headline)", fontWeight: 600, letterSpacing: "-0.02em" }}>
          {${JSON.stringify(title)}}
        </h1>
        <p style={{ margin: 0, fontSize: "var(--theme-size-body)", color: "var(--theme-text-2)" }}>
          Ask Dipper to build your custom interface, datasets, and shared tables.
        </p>
        {viewer === "" ? null : (
          <p style={{ margin: "12px 0 0", fontSize: "var(--theme-size-caption)", color: "var(--theme-text-3)" }}>
            Signed in as {viewer}
          </p>
        )}
      </section>
    </main>
  );
}
`;
}

/** Plain .js and .ts files cannot contain JSX. Keep the view in the matching JSX file. */
function starterFiles(entry: string, title: string): Record<string, string> {
  const source = starterEntry(title);
  if (entry.endsWith(".tsx") || entry.endsWith(".jsx")) {
    return { [entry]: source };
  }
  const view = entry.endsWith(".ts") ? "src/Starter.tsx" : "src/Starter.jsx";
  const path = posix.relative(posix.dirname(entry), view);
  const from = path.startsWith(".") ? path : `./${path}`;
  return { [entry]: `export { default } from "${from}";\n`, [view]: source };
}

export function starterPackage(
  input: CreateCustomInput,
  owner: string,
): Pick<CustomDraft, "appYaml" | "files"> {
  const entry = input.entry ?? "src/App.tsx";
  const files =
    input.files && Object.keys(input.files).length > 0
      ? { ...input.files }
      : starterFiles(entry, input.title);
  const hasDatasets = Object.keys(input.datasets ?? {}).length > 0;
  const doc = {
    id: input.app,
    title: input.title,
    owner,
    icon: "sparkles",
    ...(hasDatasets ? { datasets: input.datasets } : {}),
    custom: {
      version: 1,
      runtime: CUSTOM_APP_RUNTIME,
      entry,
      ...(input.fonts !== undefined && input.fonts.length > 0 ? { fonts: input.fonts } : {}),
      capabilities: input.capabilities ?? {},
    },
    layout: [],
  };
  return { appYaml: stringify(doc, { ...WRITTEN_OUT, lineWidth: 100 }), files };
}
