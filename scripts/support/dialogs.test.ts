import { expect, test } from "bun:test";
import { macDialogs } from "./dialogs.ts";

const target = { origin: "https://acme.example.org", email: "dev@acme.com" };

test("sends only reviewed text as data and identifies the account, workspace and action in the system prompt", async () => {
  const prompts: string[] = [];
  const dialogs = macDialogs(target, "gpt-6.2-sol", async (input) => {
    prompts.push(JSON.stringify(input));
    return Promise.resolve(true);
  });
  const untrusted = '$(exit 1) \n"; alert.runModal;';
  expect(await dialogs.approve(untrusted)).toBe(true);
  expect(await dialogs.approveDraft("app.create", untrusted)).toBe(true);
  for (const request of prompts) {
    expect(request).toContain(target.origin);
    expect(request).toContain(target.email);
    expect(request).toContain("$(exit 1)");
  }
  expect(prompts[0]).toContain("OpenAI");
  expect(prompts[0]).toContain("gpt-6.2-sol");
  expect(prompts[0]).toContain("this chat");
  expect(prompts[0]).toContain("follow-ups");
  expect(prompts[1]).toContain("app.create");
  expect(prompts[0]).not.toContain("TypeSafe");
  expect(await dialogs.approve("Selected text", true)).toBe(true);
  expect(prompts[2]).toContain("TypeSafe");
  expect(prompts[2]).toContain("opening text");
  expect(prompts[2]).not.toContain("Jev");
});

test("overlapping prompts and system dialog failures never grant permission", async () => {
  const pending = Promise.withResolvers<boolean>();
  const dialogs = macDialogs(target, "model", async () => pending.promise);
  const sending = dialogs.approve("Hello");
  expect(await dialogs.approveDraft("app.create", "{}")).toBe(false);
  pending.reject(new Error("closed"));
  expect(await sending).toBe(false);
});
