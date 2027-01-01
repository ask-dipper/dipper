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

it("never offers approval for an insecure client address", async () => {
  ask("read write", "http://chat.example/client.json");
  await screen.findByRole("alert");
  expect(screen.queryByRole("button")).toBeNull();
});
