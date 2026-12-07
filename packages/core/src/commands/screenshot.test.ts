// view.screenshot's checks and what it returns, with a stand-in for Chromium. render.stack.test.ts
// drives the real one.
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Context } from "../command.ts";
import { contextFor } from "../context.ts";
import { runCommand } from "../registry.ts";
import type { Capture } from "../apps/render.ts";
import { verifyRenderToken } from "../apps/render-token.ts";
import { fixtureRepo } from "./client-repo.ts";
import { MAX_SCREENSHOT_BYTES } from "./screenshot.ts";
import { fakeCube } from "../test/fake-cube.ts";

const WEB = "http://127.0.0.1:5173";
/** The first bytes of a JPEG, which is all the stand-in returns. */
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);

const fake = fakeCube();
let repoDir: string;
let captures: Capture[];
let bytes: Buffer;

beforeAll(async () => {
  repoDir = await fixtureRepo();
});

beforeEach(() => {
  captures = [];
  bytes = JPEG;
});

async function contextAs(email: string, surface: Context["surface"]): Promise<Context> {
  const context = await contextFor({ repoDir, cube: fake.cube }, email, surface);
  return {
    ...context,
    webUrl: WEB,
    capture: async (capture) => {
      captures.push(capture);
      return Promise.resolve(bytes);
    },
  };
}

async function shoot(input: unknown, surface: Context["surface"] = { name: "chat" }) {
  return runCommand("view.screenshot", input, await contextAs("sam@acme.com", surface));
}

describe("view.screenshot", () => {
  it("captures the app as the person sees it, as a JPEG, with their input values", async () => {
    const inputs = { channel: "web" };
    await expect(shoot({ app: "weekly-sales", inputs })).resolves.toEqual({
      ok: true,
      result: {
        app: "weekly-sales",
        inputs,
        mimeType: "image/jpeg",
        base64: JPEG.toString("base64"),
      },
    });
    expect(captures).toEqual([
      { url: `${WEB}/apps/weekly-sales?channel=web&as=sam%40acme.com`, format: "jpeg" },
    ]);
  });

  it("captures one component", async () => {
    await expect(shoot({ app: "weekly-sales", component: "rev" })).resolves.toMatchObject({
      ok: true,
      result: { app: "weekly-sales", component: "rev", inputs: {} },
    });
    expect(captures).toEqual([
      { url: `${WEB}/apps/weekly-sales?as=sam%40acme.com`, format: "jpeg", component: "rev" },
    ]);
  });

  it("refuses a missing app, a missing component, and bad input values before capturing", async () => {
    await expect(shoot({ app: "margins" })).resolves.toEqual({
      ok: false,
      error: { code: "not_found", message: "There is no app margins." },
    });
    await expect(shoot({ app: "weekly-sales", component: "nope" })).resolves.toEqual({
      ok: false,
      error: { code: "not_found", message: "App weekly-sales has no component nope." },
    });
    await expect(
      shoot({ app: "weekly-sales", inputs: { channel: "retail" } }),
    ).resolves.toMatchObject({ ok: false, error: { code: "invalid_input" } });
    expect(captures).toEqual([]);
  });

  it("refuses a picture too large to send to the AI model", async () => {
    bytes = Buffer.alloc(MAX_SCREENSHOT_BYTES + 1);
    await expect(shoot({ app: "weekly-sales" })).resolves.toEqual({
      ok: false,
      error: {
        code: "invalid_input",
        message: "The picture is too large to send to the AI model. Capture one component instead.",
      },
    });
  });

  it("says so where Dipper's web server isn't on this machine", async () => {
    const context = await contextFor({ repoDir, cube: fake.cube }, "sam@acme.com", {
      name: "chat",
    });
    await expect(runCommand("view.screenshot", { app: "weekly-sales" }, context)).resolves.toEqual({
      ok: false,
      error: {
        code: "upstream",
        message:
          "Screenshots need Dipper's web server on this machine (DIPPER_WEB_URL), so they don't work here yet.",
      },
    });
  });

  it("uses a render token instead of ?as= on hosted deployments with sign-in", async () => {
    const secret = "a-secret-with-at-least-thirty-two-characters";
    const context = await contextFor(
      {
        repoDir,
        cube: fake.cube,
        webUrl: WEB,
        publicUrl: "https://acme.dipper.example",
        auth: { secret, databaseUrl: "postgres://localhost/test" },
      },
      "sam@acme.com",
      { name: "chat" },
    );
    await expect(
      runCommand(
        "view.screenshot",
        { app: "weekly-sales", inputs: { channel: "web" } },
        {
          ...context,
          capture: async (capture) => {
            captures.push(capture);
            return Promise.resolve(bytes);
          },
        },
      ),
    ).resolves.toMatchObject({ ok: true, result: { app: "weekly-sales", mimeType: "image/jpeg" } });
    expect(captures).toHaveLength(1);
    expect(captures[0]?.url).toBe(`${WEB}/apps/weekly-sales?channel=web`);
    expect(captures[0]?.renderToken).toBeDefined();
    expect(verifyRenderToken(secret, captures[0]?.renderToken ?? "")).toEqual({
      email: "sam@acme.com",
      scope: { kind: "app", app: "weekly-sales" },
    });
  });

  it("is left out of the external MCP", async () => {
    await expect(shoot({ app: "weekly-sales" }, { name: "mcp" })).resolves.toMatchObject({
      ok: false,
      error: { code: "unknown_command" },
    });
  });
});
