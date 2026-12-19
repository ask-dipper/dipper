import { describe, expect, it } from "bun:test";
import { createCustomBundler } from "./custom-bundler.ts";

describe("createCustomBundler", () => {
  const bundle = createCustomBundler();

  it("compiles a bespoke React + TypeScript + CSS app with @dipper/app-sdk and lucide-react", async () => {
    const out = await bundle({
      id: "bfcm-lab",
      entry: "src/App.tsx",
      files: {
        "src/styles.css": ".lab-root { background: #0b0d11; color: #f4f1ea; }",
        "src/App.tsx": `
import { useState } from "react";
import { SparklesIcon } from "lucide-react";
import { dipper } from "@dipper/app-sdk";
import "./styles.css";

export default function App() {
  const [discount, setDiscount] = useState(15);
  return (
    <div className="lab-root">
      <SparklesIcon />
      <button onClick={() => setDiscount(discount + 5)}>Discount: {discount}%</button>
      <span>{typeof dipper.dataset}</span>
    </div>
  );
}
`,
      },
    });
    expect(out.code.length).toBeGreaterThan(1000);
    expect(out.code).not.toContain("jsxDEV");
    expect(out.css).toContain(".lab-root");
    expect(out.css).toContain("#0b0d11");
    expect(out.hash).toMatch(/^[a-f0-9]{64}$/);
  });

  it("returns cached output for identical files without recompiling", async () => {
    const input = {
      id: "cached-app",
      entry: "src/App.tsx",
      files: { "src/App.tsx": "export default function App() { return <div>Cached</div>; }" },
    };
    const first = await bundle(input);
    const second = await bundle(input);
    expect(second).toBe(first);
  });

  it("rejects imports outside the curated catalog and path traversal outside the app", async () => {
    const pkgErr = await bundle({
      id: "evil-pkg",
      entry: "src/App.tsx",
      files: { "src/App.tsx": `import fs from "node:fs"; export default () => String(fs);` },
    }).catch((error: unknown) => error);
    expect(pkgErr).toBeInstanceOf(Error);
    expect(String(pkgErr)).toMatch(/curated catalog/i);

    const pathErr = await bundle({
      id: "evil-path",
      entry: "src/App.tsx",
      files: {
        "src/App.tsx": `import secret from "../../../package.json"; export default () => String(secret);`,
      },
    }).catch((error: unknown) => error);
    expect(pathErr).toBeInstanceOf(Error);
    expect(String(pathErr)).toMatch(/outside/i);
  });
});
