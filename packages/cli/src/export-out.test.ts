import { mkdtempSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "bun:test";
import { main } from "./cli.ts";
import { writeExportFile } from "./export-out.ts";

/** Minimal valid PNG header with IHDR chunk for 320x180 pixels. */
function fakePng(width: number, height: number): Buffer {
  const buf = Buffer.alloc(24);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0);
  buf.writeUInt32BE(13, 8);
  buf.write("IHDR", 12, "ascii");
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  return buf;
}

describe("export.app --out", () => {
  it("writes a decoded PNG and reports path, type, size, and pixel dimensions", () => {
    const dir = mkdtempSync(join(tmpdir(), "dipper-out-"));
    const outPath = join(dir, "tree.png");
    const png = fakePng(800, 600);
    const saved = writeExportFile(outPath, {
      ok: true,
      result: { filename: "tree.png", type: "image/png", base64: png.toString("base64") },
    });
    expect(saved).toEqual({
      ok: true,
      written: { path: outPath, type: "image/png", size: 24, width: 800, height: 600 },
    });
    expect(readFileSync(outPath).equals(png)).toBe(true);
  });

  it("writes a decoded PDF and reports page count", () => {
    const dir = mkdtempSync(join(tmpdir(), "dipper-out-"));
    const outPath = join(dir, "report.pdf");
    const pdf = Buffer.from(
      "%PDF-1.4\n1 0 obj << /Type /Pages >> endobj\n2 0 obj << /Type /Page >> endobj\n3 0 obj << /Type /Page >> endobj\n",
    );
    const saved = writeExportFile(outPath, {
      ok: true,
      result: { filename: "report.pdf", type: "application/pdf", base64: pdf.toString("base64") },
    });
    expect(saved).toEqual({
      ok: true,
      written: { path: outPath, type: "application/pdf", size: pdf.byteLength, pages: 2 },
    });
    expect(readFileSync(outPath).equals(pdf)).toBe(true);
  });

  it("returns an error when the output path cannot be written", () => {
    const saved = writeExportFile("/nonexistent-dir-dipper-test/tree.png", {
      ok: true,
      result: {
        filename: "tree.png",
        type: "image/png",
        base64: fakePng(10, 10).toString("base64"),
      },
    });
    expect(saved.ok).toBe(false);
    expect(JSON.stringify(saved)).toContain("Couldn't write");
  });

  it("documents --out with an example in dipper help export.app", async () => {
    const stdout: string[] = [];
    const stderr: string[] = [];
    const code = await main(["help", "export.app"], {
      out: (line) => stdout.push(line),
      err: (line) => stderr.push(line),
    });
    expect(code).toBe(0);
    const text = stdout.join("\n");
    expect(text).toContain("--out <path>");
    expect(text).toContain("--out weekly-sales.png");
  });

  it("rejects --out on commands other than export.app", async () => {
    const stdout: string[] = [];
    const stderr: string[] = [];
    const code = await main(["--as", "sam@acme.com", "app.list", "--out", "x.png"], {
      out: (line) => stdout.push(line),
      err: (line) => stderr.push(line),
    });
    expect(code).toBe(1);
    expect(stderr.join("\n")).toContain("--out is only for export.app.");
  });

  it("exits non-zero without writing a file when export.app fails to render", async () => {
    const dir = mkdtempSync(join(tmpdir(), "dipper-out-"));
    const outPath = join(dir, "fail.png");
    const stdout: string[] = [];
    const stderr: string[] = [];
    const code = await main(
      [
        "--as",
        "sam@acme.com",
        "export.app",
        '{"app":"weekly-sales","format":"png"}',
        "--out",
        outPath,
      ],
      {
        env: {
          DIPPER_REPO: join(process.cwd(), "fixtures/client"),
          CUBE_API_URL: "http://127.0.0.1:4000",
          CUBE_API_SECRET: "test-secret",
        },
        out: (line) => stdout.push(line),
        err: (line) => stderr.push(line),
      },
    );
    expect(code).toBe(1);
    expect(existsSync(outPath)).toBe(false);
  });
});
