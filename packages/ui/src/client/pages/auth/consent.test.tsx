import { StrictMode } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "bun:test";
import { eventually } from "../../../../../../scripts/test/eventually.ts";
import { fakeApi } from "../../../../test/client/fake-api.ts";
import { ConsentPage, ResumeConnectPage, signedRequest } from "./consent.tsx";

/** An app's request as Better Auth signs it, with the client ID among the signed parameters. */
const REQUEST =
  "client_id=https%3A%2F%2Fclaude.ai%2Foauth%2Fclient.json&exp=1&ba_param=ba_param&ba_param=client_id&ba_param=exp&sig=abc";

/** The same request, asking for these scopes, which Better Auth signs too. */
const asking = (scope: string) =>
  `client_id=https%3A%2F%2Fclaude.ai%2Foauth%2Fclient.json&scope=${scope.replaceAll(" ", "+")}&ba_param=ba_param&ba_param=client_id&ba_param=scope&sig=abc`;

const assign = vi.fn();

beforeEach(() => {
  assign.mockClear();
  vi.spyOn(window.location, "assign").mockImplementation(assign);
});

test("keeps only the parameters Dipper signed", () => {
  expect(signedRequest(`?${REQUEST}&error=not_listed&as=sam%40acme.com`)).toBe(REQUEST);
});

test("carries on the app's request, then goes where the server says", async () => {
  window.history.replaceState(null, "", `/connect?${REQUEST}&error=x`);
  const resumeConnect = vi.fn(async () => Promise.resolve("/connect/allow?next"));
  render(<ResumeConnectPage api={fakeApi({ resumeConnect })} />);
  await eventually(() => {
    expect(assign).toHaveBeenCalledWith("/connect/allow?next");
  });
  expect(resumeConnect).toHaveBeenCalledWith(REQUEST);
});

test("consumes a signed request only once in Strict Mode", async () => {
  window.history.replaceState(null, "", `/connect?${REQUEST}`);
  const resumeConnect = vi.fn(async () => Promise.resolve("/connect/allow?next"));
  render(
    <StrictMode>
      <ResumeConnectPage api={fakeApi({ resumeConnect })} />
    </StrictMode>,
  );
  await eventually(() => {
    expect(assign).toHaveBeenCalledExactlyOnceWith("/connect/allow?next");
  });
  expect(resumeConnect).toHaveBeenCalledExactlyOnceWith(REQUEST);
});

test("cannot authorize an app with no valid client website", async () => {
  window.history.replaceState(null, "", `/connect/allow?${REQUEST}`);
  const mcpClient = vi.fn(async () => Promise.resolve({ client_id: "not-a-website" }));
  render(<ConsentPage api={fakeApi({ mcpClient })} />);
  expect((await screen.findByRole("alert")).textContent).toContain("connect Dipper again");
  expect(screen.queryByRole("button", { name: "Allow" })).toBeNull();
});

test("says to start again when the request has expired", async () => {
  window.history.replaceState(null, "", `/connect?${REQUEST}`);
  const resumeConnect = vi.fn(async () => Promise.reject(new Error("400")));
  render(<ResumeConnectPage api={fakeApi({ resumeConnect })} />);
  expect((await screen.findByRole("alert")).textContent).toBe(
    "That didn't work. Go back to the app and connect Dipper again.",
  );
});

test("names the app by its website first, and sends one answer back to the app", async () => {
  window.history.replaceState(null, "", `/connect/allow?${REQUEST}`);
  const mcpClient = vi.fn(async (clientId: string) =>
    Promise.resolve({ client_id: clientId, client_name: "Claude" }),
  );
  const answerApp = vi.fn<(request: string, allow: boolean, scope?: string) => Promise<string>>(
    async () => Promise.resolve("https://claude.ai/cb?code=1"),
  );
  render(<ConsentPage api={fakeApi({ mcpClient, answerApp })} />);
  expect((await screen.findByRole("heading")).textContent).toBe(
    "claude.ai wants to read Dipper as you",
  );
  expect(screen.getByText("It calls itself Claude.")).toBeDefined();
  expect(mcpClient).toHaveBeenCalledWith("https://claude.ai/oauth/client.json");

  fireEvent.click(screen.getByRole("button", { name: "Allow" }));
  fireEvent.click(screen.getByRole("button", { name: "Allow" }));
  await eventually(() => {
    expect(assign).toHaveBeenCalledWith("https://claude.ai/cb?code=1");
  });
  expect(answerApp.mock.calls).toEqual([[REQUEST, true]]);
});

test("sends a refusal back to the app", async () => {
  window.history.replaceState(null, "", `/connect/allow?${REQUEST}`);
  const mcpClient = async (clientId: string) => Promise.resolve({ client_id: clientId });
  const answerApp = vi.fn<(request: string, allow: boolean, scope?: string) => Promise<string>>(
    async () => Promise.resolve("https://claude.ai/cb?error=access_denied"),
  );
  render(<ConsentPage api={fakeApi({ mcpClient, answerApp })} />);
  fireEvent.click(await screen.findByRole("button", { name: "Don't allow" }));
  await eventually(() => {
    expect(assign).toHaveBeenCalledWith("https://claude.ai/cb?error=access_denied");
  });
  expect(answerApp).toHaveBeenCalledWith(REQUEST, false);
});

test("asks only to read when the app asks for nothing more", async () => {
  const request = asking("read offline_access");
  window.history.replaceState(null, "", `/connect/allow?${request}`);
  const mcpClient = async (clientId: string) => Promise.resolve({ client_id: clientId });
  render(<ConsentPage api={fakeApi({ mcpClient })} />);
  expect((await screen.findByRole("heading")).textContent).toBe(
    "claude.ai wants to read Dipper as you",
  );
  expect(screen.getByText(/customer names and emails/)).toBeDefined();
  expect(screen.queryByText(/If you allow changes/)).toBeNull();
  expect(screen.queryByRole("button", { name: "Allow reading and changes" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Allow reading only" })).toBeNull();
});

test("says plainly what an app that asks to write can change, and lets the person allow reading only", async () => {
  const request = asking("read write offline_access");
  window.history.replaceState(null, "", `/connect/allow?${request}`);
  const mcpClient = async (clientId: string) => Promise.resolve({ client_id: clientId });
  const answerApp = vi.fn<(request: string, allow: boolean, scope?: string) => Promise<string>>(
    async () => Promise.resolve("https://claude.ai/cb?code=1"),
  );
  render(<ConsentPage api={fakeApi({ mcpClient, answerApp })} />);
  expect((await screen.findByRole("heading")).textContent).toBe(
    "claude.ai wants to use Dipper as you",
  );
  expect(screen.getByText(/customer names and emails/)).toBeDefined();
  expect(screen.getByText(/If you allow changes/)).toBeDefined();
  expect(screen.getByText(/With reading only, the app can still read this data/)).toBeDefined();
  expect(screen.getByRole("button", { name: "Allow reading and changes" })).toBeDefined();
  fireEvent.click(screen.getByRole("button", { name: "Allow reading only" }));
  await eventually(() => {
    expect(assign).toHaveBeenCalledWith("https://claude.ai/cb?code=1");
  });
  expect(answerApp.mock.calls).toEqual([[request, true, "read offline_access"]]);
});
