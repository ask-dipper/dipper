import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "bun:test";
import { ConsentPage } from "./consent.tsx";

function ask(scope: string, client = "https://chat.example/client.json", canUseDeveloper = false) {
  const params = new URLSearchParams({ client_id: client, scope, sig: "example" });
  params.append("ba_param", "client_id");
  params.append("ba_param", "scope");
  const answerApp = vi.fn(async () => Promise.reject(new Error("Expired request")));
  render(
    <ConsentPage
      canUseDeveloper={canUseDeveloper}
      search={`?${params.toString()}&extra=ignored`}
      api={{
        mcpClient: async (client_id) => Promise.resolve({ client_id, client_name: "Example Chat" }),
        answerApp,
      }}
    />,
  );
  return { answerApp, request: params.toString() };
}

it("leads with the client's host and separates reading from optional changes", async () => {
  const { answerApp, request } = ask("read write offline_access");
  const title = await screen.findByRole("heading", { level: 1 });
  expect(title.textContent).toStartWith("chat.example");
  expect(screen.getByText(/Example Chat/)).toBeDefined();
  expect(screen.getByRole("heading", { name: "What it can read" })).toBeDefined();
  expect(screen.getByRole("heading", { name: "If you allow changes" })).toBeDefined();
  expect(screen.getByText(/run your alerts and send you email/i)).toBeDefined();
  expect(screen.getByText(/notes you can see, including your private drafts/)).toBeDefined();
  expect(screen.getByText(/publish notes to the workspace under your name/)).toBeDefined();
  expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual([
    "Allow reading and changes",
    "Allow reading only",
    "Don't allow",
  ]);
  fireEvent.click(screen.getByRole("button", { name: "Allow reading only" }));
  expect(answerApp).toHaveBeenCalledWith(request, true, "read offline_access");
  expect((await screen.findByRole("alert")).textContent).toContain("connect Dipper again");
  for (const button of screen.getAllByRole("button")) {
    expect(button.hasAttribute("disabled")).toBe(true);
  }
});

it("sends the complete request only when reading and changes are allowed", async () => {
  const { answerApp, request } = ask("read write offline_access");
  fireEvent.click(await screen.findByRole("button", { name: "Allow reading and changes" }));
  await screen.findByRole("alert");
  expect(answerApp).toHaveBeenCalledWith(request, true);
});

it("offers no changes for a read request and can decline it", async () => {
  const { answerApp, request } = ask("read");
  const decline = await screen.findByRole("button", { name: "Don't allow" });
  expect(screen.getByRole("button", { name: "Allow" })).toBeDefined();
  expect(screen.getAllByRole("button")).toHaveLength(2);
  expect(screen.queryByText("If you allow changes")).toBeNull();
  expect(screen.getByText(/notes you can see, including your private drafts/)).toBeDefined();
  expect(screen.queryByText(/publish notes/)).toBeNull();
  fireEvent.click(decline);
  await screen.findByRole("alert");
  expect(answerApp).toHaveBeenCalledWith(request, false);
});

const DEVELOPER_REQUEST = "read write developer offline_access";

it.each([
  ["Allow reading, app changes, and data-stack changes", undefined],
  ["Allow reading and app changes", "read write offline_access"],
  ["Allow reading only", "read offline_access"],
] as const)("only sends the developer's chosen access: %s", async (label, scope) => {
  const { answerApp, request } = ask(DEVELOPER_REQUEST, undefined, true);
  const button = await screen.findByRole("button", { name: label });
  expect(screen.getByRole("heading", { name: "If you allow data-stack changes" })).toBeDefined();
  expect(screen.getByText(/unmasked personal data/)).toBeDefined();
  fireEvent.click(button);
  await screen.findByRole("alert");
  const expected = scope === undefined ? [request, true] : [request, true, scope];
  expect(answerApp).toHaveBeenCalledTimes(1);
  expect(answerApp).toHaveBeenCalledWith(...expected);
});

it("removes developer access from the full choice for a non-developer", async () => {
  const { answerApp, request } = ask(DEVELOPER_REQUEST);
  const button = await screen.findByRole("button", { name: "Allow reading and changes" });
  expect(screen.queryByText(/data-stack changes/)).toBeNull();
  fireEvent.click(button);
  await screen.findByRole("alert");
  expect(answerApp).toHaveBeenCalledWith(request, true, "read write offline_access");
});

it("never offers approval for an insecure client address", async () => {
  ask("read write", "http://chat.example/client.json");
  await screen.findByRole("alert");
  expect(screen.queryByRole("button")).toBeNull();
});
