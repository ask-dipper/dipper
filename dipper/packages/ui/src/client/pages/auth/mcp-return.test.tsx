import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "bun:test";
import { StrictMode } from "react";
import { sampleSession } from "../../../../stories/sample.ts";
import { failing, fakeApi } from "../../../../test/client/fake-api.ts";
import { authPage } from "../../routes.tsx";
import type { Api } from "../../api.ts";

const PATH = "/connect/mcp";

afterEach(() => {
  window.history.replaceState(null, "", "/");
});

function open(query: string, api: Partial<Api> = {}, session = sampleSession()) {
  window.history.replaceState(null, "", `${PATH}${query}`);
  render(<StrictMode>{authPage(fakeApi(api), session, PATH)}</StrictMode>);
}

it("sends the provider's answer once, out of the address, and goes back to its page", async () => {
  const seen: string[] = [];
  const finishMcpSignIn = vi.fn<Api["finishMcpSignIn"]>(async () => {
    seen.push(window.location.href);
    return Promise.resolve({ server: "gmail", title: "Gmail", page: "mcp-servers" as const });
  });
  open("?state=s1&code=c1&iss=https%3A%2F%2Faccounts.acme.com&other=1", { finishMcpSignIn });
  await waitFor(() => {
    expect(window.location.pathname).toBe("/settings/mcp-servers");
  });
  expect(finishMcpSignIn.mock.calls).toEqual([
    [{ state: "s1", code: "c1", iss: "https://accounts.acme.com" }],
  ]);
  expect(seen.map((href) => new URL(href).search)).toEqual([""]);
});

it("says why a sign-in failed, with a way back", async () => {
  const finishMcpSignIn = vi.fn<Api["finishMcpSignIn"]>(
    failing("The sign-in was declined.", "upstream"),
  );
  open("?state=s1&error=access_denied", { finishMcpSignIn });
  expect((await screen.findByRole("alert")).textContent).toBe("The sign-in was declined.");
  expect(finishMcpSignIn.mock.calls).toEqual([[{ state: "s1", error: "access_denied" }]]);
  expect(screen.getByRole("link", { name: "Go to MCP sign-ins" }).getAttribute("href")).toBe(
    "/settings/mcp",
  );
  expect(window.location.search).toBe("");
});

it("sends nothing when the address holds no sign-in", async () => {
  open("");
  expect((await screen.findByRole("alert")).textContent).toContain("no sign-in to finish");
});

it("asks someone signed out to sign in to Dipper first, and keeps the answer for after", () => {
  const session = sampleSession({ current: null, signedIn: false }, null);
  open("?state=s1&error=access_denied", {}, session);
  expect(screen.getByRole("heading", { name: "Sign in to Dipper" })).toBeDefined();
  expect(screen.queryByRole("alert")).toBeNull();
  expect(window.location.search).toContain("state=s1");
});
