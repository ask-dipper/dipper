// A phone gets only the bigger-screen notice, and the pages that connect an outside AI app.
import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, mock, spyOn } from "bun:test";
import { Root } from "./main.tsx";

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile/15E148 Safari/604.1";
const NOTICE = "Dipper works on bigger screens!";

const signedOut = Object.assign(
  async () =>
    Promise.resolve(
      Response.json({
        ...{ current: null, signedIn: false, picked: false, admin: false, role: "viewer" },
        ...{ fluency: "plain", groups: [], admins: [], people: [], methods: ["google"] },
      }),
    ),
  { preconnect: () => undefined },
);

beforeEach(() => {
  spyOn(globalThis, "fetch").mockImplementation(signedOut);
  Object.defineProperty(window.navigator, "userAgent", { configurable: true, value: IPHONE });
});

afterEach(() => {
  mock.restore();
  // Uncovers the browser's own.
  Reflect.deleteProperty(window.navigator, "userAgent");
});

it.each(["/", "/inbox/1", "/apps/sales", "/settings"])(
  "shows a phone only the notice at %s, without asking the server anything",
  (path) => {
    window.history.replaceState(null, "", path);
    render(<Root />);
    expect(screen.getByRole("heading", { name: NOTICE })).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
    expect(globalThis.fetch).not.toHaveBeenCalled();
    expect(window.location.pathname).toBe(path);
  },
);

it("still lets a phone sign in to connect an outside AI app", async () => {
  window.history.replaceState(null, "", "/connect");
  render(<Root />);
  expect(await screen.findByRole("button", { name: /Google/u })).toBeTruthy();
  expect(screen.queryByText(NOTICE)).toBeNull();
});
