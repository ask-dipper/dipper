import { act, render, screen } from "@testing-library/react";
import { expect, test, vi } from "bun:test";
import { spyOnGetter, stubGlobal } from "../../../../scripts/test/stubs.ts";
import { sampleSession } from "../../stories/sample.ts";
import { api } from "./api.ts";
import { Root } from "./main.tsx";
import { navigate } from "./navigation/router.tsx";

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile/15E148 Safari/604.1";
const ANDROID = "Mozilla/5.0 (Linux; Android 10; K) Chrome/133.0.0.0 Mobile Safari/537.36";
const signedOut = sampleSession({ current: null, signedIn: false });

function openPage(userAgent: string, path: string, session = signedOut) {
  spyOnGetter(window.navigator, "userAgent").mockReturnValue(userAgent);
  const read = vi.spyOn(api, "session").mockResolvedValue(session);
  window.history.replaceState(null, "", path);
  render(<Root />);
  return read;
}

test("a phone sees the pond instead of sign-in, without reading the session or changing the link", () => {
  const read = openPage(IPHONE, "/apps/sales?region=West");
  const main = screen.getByRole("main");
  expect(main.querySelector("[data-pond] [data-bird-eye]")).not.toBeNull();
  expect(screen.getByRole("heading").textContent).toBe("Dipper works on bigger screens!");
  expect(main.textContent).toContain("Open this link on a laptop or desktop to continue.");
  expect(screen.queryByRole("button")).toBeNull();
  expect(read).not.toHaveBeenCalled();
  expect(window.location.search).toBe("?region=West");
});

test("a signed-in landscape phone still sees the notice outside the exact connection paths", () => {
  stubGlobal("innerWidth", 932);
  const read = openPage(ANDROID, "/connect/other", sampleSession());
  expect(screen.getByRole("heading").textContent).toBe("Dipper works on bigger screens!");
  expect(read).not.toHaveBeenCalled();
});

test.each([
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605.1.15",
  "Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) Mobile/15E148 Safari/604.1",
  "Mozilla/5.0 (Linux; Android 10; K) Chrome/133.0.0.0 Safari/537.36",
])("a narrow computer or tablet still gets normal sign-in: %s", async (userAgent) => {
  stubGlobal("innerWidth", 390);
  openPage(userAgent, "/");
  expect(await screen.findByRole("heading", { name: "Sign in to Dipper" })).toBeDefined();
});

test("a phone can sign in to connect an external app", async () => {
  openPage(ANDROID, "/connect?sig=abc");
  expect(await screen.findByRole("button", { name: "Continue with Google" })).toBeDefined();
});

test("connection consent on a phone does not grant access to the web app", async () => {
  vi.spyOn(api, "mcpClient").mockResolvedValue({ client_id: "https://claude.ai/client.json" });
  openPage(IPHONE, "/connect/allow?sig=abc", sampleSession());
  expect(await screen.findByRole("button", { name: "Allow" })).toBeDefined();
  act(() => {
    navigate("/");
  });
  expect(screen.getByRole("heading").textContent).toBe("Dipper works on bigger screens!");
});
