import { fileURLToPath } from "node:url";
import { describe, expect, it } from "bun:test";
import { findPerson } from "../access/access.ts";
import type { Context } from "../command.ts";
import { commands } from "../registry.ts";
import { callLine, doneLine, fakeSandbox, type RunSide } from "../sandbox/fake.ts";
import { testContext } from "../test/context.ts";

const repoDir = fileURLToPath(new URL("../../../../fixtures/client", import.meta.url));
const codeRun = commands.find(({ name }) => name === "code.run");

function chat(parts: Partial<Context> = {}): Context {
  return testContext({
    person: findPerson("people:\n  - { email: sam@acme.com, role: viewer }\n", "sam@acme.com"),
    cube: { apiUrl: "http://localhost:1", secret: "test" },
    repoDir,
    surface: { name: "chat" },
    ...parts,
  });
}

/** Each call the run makes, with Dipper's answer, then the run's last line. */
async function calling(run: RunSide, names: readonly string[], done: Record<string, unknown>) {
  await run.read();
  const answers: unknown[] = [];
  for (const name of names) {
    run.write(callLine(name));
    answers.push(JSON.parse((await run.read()) ?? "null"));
  }
  run.write(doneLine({ ...done, printed: JSON.stringify(answers) }));
}

describe("code.run", () => {
  it("is for the in-app agent alone, and says so where there is no sandbox", async () => {
    expect(codeRun).toMatchObject({ effects: "write", role: "viewer", mcp: false, chatOnly: true });
    expect(await codeRun?.execute({ code: "print(1)" }, chat())).toEqual({
      ok: false,
      error: { code: "not_set_up", message: "Code runs aren't set up here." },
    });
  });

  it("runs the script's calls as the person on the sandbox surface, with their role", async () => {
    const sandbox = fakeSandbox(async (run) =>
      calling(run, ["theme.get", "app.create", "code.run", "token.list"], {
        answer: "Two colors.",
        table: { columns: [{ name: "a", title: "a", type: "number" }], rows: [{ a: 1 }] },
      }),
    );
    const envelope = await codeRun?.execute({ code: "..." }, chat({ sandbox }));
    expect(envelope).toMatchObject({
      ok: true,
      result: {
        label: "Analysis",
        answer: "Two colors.",
        table: { rows: [{ a: 1 }] },
        calls: [
          { command: "theme.get", ok: true },
          { command: "app.create", ok: false },
          { command: "code.run", ok: false },
          { command: "token.list", ok: false },
        ],
      },
    });
    const printed = envelope?.ok === true ? JSON.stringify(envelope.result) : "";
    expect(printed).toContain("app.create needs the editor role or higher.");
    expect(printed).toContain("A code run has no command named code.run.");
    expect(printed).toContain("A code run has no command named token.list.");
  });

  it("refuses web reads before reaching the reader", async () => {
    let reads = 0;
    const web = {
      read: async (url: string) => {
        reads += 1;
        return Promise.resolve({ url, text: "page" });
      },
    };
    const sandbox = fakeSandbox(async (run) => {
      await run.read();
      run.write(callLine("web.read", { url: "https://example.com/" }));
      run.write(doneLine({ printed: await run.read() }));
    });
    const result = await codeRun?.execute({ code: "..." }, chat({ sandbox, web }));
    expect(reads).toBe(0);
    expect(result).toMatchObject({
      ok: true,
      result: { calls: [{ command: "web.read", ok: false }] },
    });
    expect(JSON.stringify(result)).toContain("A code run has no command named web.read");
  });

  it("hands back the script's error with what it printed", async () => {
    const sandbox = fakeSandbox(async (run) => {
      await run.read();
      run.write(doneLine({ printed: "step 1\n", error: "ZeroDivisionError: division by zero" }));
    });
    expect(await codeRun?.execute({ code: "1/0" }, chat({ sandbox }))).toEqual({
      ok: false,
      error: {
        code: "invalid_input",
        message:
          "The script stopped with an error:\nZeroDivisionError: division by zero\nIt printed, before that:\nstep 1\n",
      },
    });
  });
});
