import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { expect, test, vi } from "bun:test";
import impeccable, { type Events } from "../.pi/extensions/impeccable.ts";

type Host = Parameters<typeof impeccable>[0];

test("batches successful UI edits and returns guidance only when the scan finds something", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "dipper-impeccable-"));
  try {
    writeFileSync(join(cwd, "a.tsx"), "");
    writeFileSync(join(cwd, "b.css"), "");
    const exec = vi.fn<Host["exec"]>().mockResolvedValue({ code: 0, stdout: "[]", killed: false });
    const handlers: Partial<Events> = {};
    impeccable({
      on: (name, handler) => {
        handlers[name] = handler;
      },
      exec,
    });
    const ctx = { cwd, hasUI: false, ui: { notify: vi.fn() } };
    const end = async () => handlers.turn_end?.({ outcome: "completed", entries: [] }, ctx);
    const edit = (path: string, toolName = "edit", isError = false) =>
      handlers.tool_result?.({ toolName, input: { path }, isError }, ctx);

    edit("a.tsx", "read");
    edit("b.css", "write", true);
    edit("README.md");
    expect(await end()).toBeUndefined();
    expect(exec).not.toHaveBeenCalled();

    exec.mockResolvedValueOnce({
      code: 2,
      killed: false,
      stdout: JSON.stringify([
        {
          file: realpathSync(join(cwd, "a.tsx")),
          line: 3,
          antipattern: "gradient-text",
          snippet: "Gradient text",
        },
      ]),
    });
    edit("a.tsx");
    edit("./a.tsx", "write");
    edit("b.css");
    const result = await end();
    expect(result?.entries).toHaveLength(1);
    expect(result?.entries[0]).toMatchObject({
      type: "custom_message",
      content:
        "Impeccable design lint. Review these findings against the brief:\n- a.tsx:3 [gradient-text] Gradient text",
    });
    expect(exec).toHaveBeenCalledTimes(1);
    expect(exec.mock.calls[0]?.[1].slice(2).map((file) => basename(file))).toEqual([
      "a.tsx",
      "b.css",
    ]);
    expect(await end()).toBeUndefined();
    expect(exec).toHaveBeenCalledTimes(1);

    edit("b.css");
    expect(await end()).toBeUndefined();
    expect(exec).toHaveBeenCalledTimes(2);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});
