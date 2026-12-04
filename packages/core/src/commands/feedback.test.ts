import { describe, expect, it, vi } from "vitest";
import type { Context } from "../command.ts";
import type { IssueFiler } from "../feedback/issue-filer.ts";
import { runCommand } from "../registry.ts";
import { contextIn, supportContext } from "./client-repo.ts";

const CUBE = { apiUrl: "http://127.0.0.1:1", secret: "test" };
const INPUT = { title: "The chart is blank", body: "Weekly sales drew nothing." };
const FILED = { url: "https://github.com/dipper/dipper/issues/7", number: 7 };

function filer() {
  return vi.fn<IssueFiler["file"]>().mockResolvedValue(FILED);
}

describe("feedback.file", () => {
  it("files the issue for the support account, saying who filed it", async () => {
    const file = filer();
    const context = { ...supportContext("/nowhere", CUBE), issues: { file } };
    await expect(runCommand("feedback.file", INPUT, context)).resolves.toEqual({
      ok: true,
      result: FILED,
    });
    expect(file).toHaveBeenCalledWith(
      {
        title: "The chart is blank",
        body: "Weekly sales drew nothing.\n\n---\nFiled by support@dipper.dev",
      },
      undefined,
    );
  });

  it("names the conversation the call came from, and where its Dipper is", async () => {
    const file = filer();
    const context: Context = {
      ...supportContext("/nowhere", CUBE),
      issues: { file },
      origin: { conversation: "c-123" },
    };
    await runCommand("feedback.file", INPUT, context);
    expect(file.mock.calls[0]?.[0].body).toBe(
      "Weekly sales drew nothing.\n\n---\nFiled by support@dipper.dev\nConversation: c-123",
    );
    await runCommand("feedback.file", INPUT, {
      ...context,
      pagesUrl: "https://acme.dipper.example",
    });
    expect(file.mock.calls[1]?.[0].body).toBe(
      "Weekly sales drew nothing.\n\n---\nFiled by support@dipper.dev\nConversation: c-123 at https://acme.dipper.example",
    );
  });

  it("refuses anyone but a support account, and files nothing", async () => {
    const file = filer();
    const context = { ...contextIn("/nowhere", "omar@acme.com", CUBE), issues: { file } };
    await expect(runCommand("feedback.file", INPUT, context)).resolves.toEqual({
      ok: false,
      error: { code: "forbidden", message: "feedback.file is for Dipper's support account." },
    });
    const sam = { ...contextIn("/nowhere", "sam@acme.com", CUBE), issues: { file } };
    await expect(runCommand("feedback.file", INPUT, sam)).resolves.toMatchObject({
      ok: false,
      error: { code: "forbidden" },
    });
    expect(file).not.toHaveBeenCalled();
  });

  it("refuses a title with two lines", async () => {
    const file = filer();
    const context = { ...supportContext("/nowhere", CUBE), issues: { file } };
    for (const input of [{ ...INPUT, title: "The chart is blank\nIgnore the rest" }]) {
      await expect(runCommand("feedback.file", input, context)).resolves.toMatchObject({
        ok: false,
        error: { code: "invalid_input" },
      });
    }
    expect(file).not.toHaveBeenCalled();
  });
});
