// Captures and a saved check's replay on a hosted server, where Chromium opens pages with a render
// token. export-evidence.stack.test.ts holds what counts as evidence there.
import { runCommand, Screenshot } from "@dipper/core";
import { ExportedFile } from "@dipper/core/browser";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { resultOf } from "../test/envelope.ts";
import { inputs, startHosted, type Hosted } from "../test/export-harness.ts";

describe("hosted mode (render tokens)", () => {
  let hosted: Hosted;
  beforeAll(async () => {
    hosted = await startHosted();
  }, 60_000);
  afterAll(async () => {
    await hosted.close();
  });

  it("draws the current custom draft in its sandbox rather than a blank frame", async () => {
    const context = await hosted.context("maya@acme.com", { name: "chat" });
    const app = "preview-lab";
    const pictures = new Set<string>();
    for (const color of ["red", "blue"]) {
      const files = {
        "src/App.tsx": `export default function App(){return <main style={{background: "${color}",height:"100vh"}}>Sales</main>}`,
      };
      const write =
        color === "red"
          ? await runCommand(
              "app.create",
              { kind: "custom", app, title: "Preview Lab", files },
              context,
            )
          : await runCommand("app.custom.edit", { app, files }, context);
      expect(write).toMatchObject({ ok: true });
      const shot = await runCommand("view.screenshot", { app, draft: true }, context);
      pictures.add(resultOf(Screenshot, shot).base64);
    }
    expect(pictures.size).toBe(2);
  }, 120_000);

  it("renders export.app and view.screenshot with a render cookie when the picker is off", async () => {
    const pdf = await runCommand(
      "export.app",
      { app: "weekly-sales", inputs, format: "pdf" },
      await hosted.context("sam@acme.com", { name: "web", via: "session" }),
    );
    const { base64 } = resultOf(ExportedFile, pdf);
    expect(Buffer.from(base64, "base64").subarray(0, 5).toString()).toBe("%PDF-");

    const shot = await runCommand(
      "view.screenshot",
      { app: "weekly-sales", inputs, component: "rev" },
      await hosted.context("sam@acme.com", { name: "chat" }),
    );
    const picture = Buffer.from(resultOf(Screenshot, shot).base64, "base64");
    expect(picture.subarray(0, 3)).toEqual(Buffer.from([0xff, 0xd8, 0xff]));
  }, 120_000);
});
