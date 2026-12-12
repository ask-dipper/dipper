import { act, renderHook } from "@testing-library/react";
import { afterEach, expect, test, vi } from "bun:test";
import { eventually } from "../../../../../scripts/test/eventually.ts";
import { stubGlobal } from "../../../../../scripts/test/stubs.ts";
import { sampleSession } from "../../../stories/sample.ts";
import { clearSignedOut, reportSignedOut } from "../states/sign-in-ended.ts";
import { finishSignOut, useBrowserSession } from "./session.ts";

const signedIn = sampleSession();
const signedOut = sampleSession({ current: null, signedIn: false });
const session = vi.fn(async () => Promise.resolve(signedIn));
const api = { session };

afterEach(() => {
  act(() => {
    clearSignedOut();
  });
  document.body.hidden = false;
  session.mockReset().mockResolvedValue(signedIn);
  window.history.replaceState(null, "", "/");
});

test("a link opened in a new tab signs the waiting tab in on its own page", async () => {
  const reload = vi.spyOn(window.location, "reload").mockReturnValue();
  window.history.replaceState(null, "", "/apps/sales?region=West");
  renderHook(() => {
    useBrowserSession(api, signedOut);
  });
  renderHook(() => {
    useBrowserSession(api, signedIn);
  });
  await eventually(() => {
    expect(reload).toHaveBeenCalledOnce();
  });
  expect(window.location.search).toBe("?region=West");
});

test("a new sign-in also resumes a tab whose session ended", async () => {
  const reload = vi.spyOn(window.location, "reload").mockReturnValue();
  reportSignedOut();
  renderHook(() => {
    useBrowserSession(api, signedIn);
  });
  window.dispatchEvent(new Event("focus"));
  await eventually(() => {
    expect(reload).toHaveBeenCalledOnce();
  });
});

test("a confirmed sign-out sends both open tabs back to the start", async () => {
  const replace = vi.spyOn(window.location, "replace").mockReturnValue();
  renderHook(() => {
    useBrowserSession(api, signedIn);
  });
  renderHook(() => {
    useBrowserSession(api, signedIn);
  });
  finishSignOut();
  await eventually(() => {
    expect(replace).toHaveBeenCalledTimes(2);
  });
  expect(replace).toHaveBeenCalledWith("/");
});

test("checks for an account change on focus even without cross-tab messaging", async () => {
  stubGlobal("BroadcastChannel", undefined);
  const reload = vi.spyOn(window.location, "reload").mockReturnValue();
  const { unmount } = renderHook(() => {
    useBrowserSession(api, signedIn);
  });
  session
    .mockResolvedValueOnce(signedIn)
    .mockResolvedValueOnce(sampleSession({ current: "maya@acme.com" }));
  window.dispatchEvent(new Event("focus"));
  await eventually(() => {
    expect(session).toHaveBeenCalledOnce();
  });
  expect(reload).not.toHaveBeenCalled();
  window.dispatchEvent(new Event("focus"));
  await eventually(() => {
    expect(reload).toHaveBeenCalledOnce();
  });
  unmount();
  window.dispatchEvent(new Event("focus"));
  expect(session).toHaveBeenCalledTimes(2);
});

test("rechecks a page restored from browser history before showing it again", () => {
  const reload = vi.spyOn(window.location, "reload").mockReturnValue();
  renderHook(() => {
    useBrowserSession(api, signedIn);
  });
  window.dispatchEvent(new Event("pageshow"));
  expect(reload).not.toHaveBeenCalled();
  window.dispatchEvent(Object.assign(new Event("pagehide"), { persisted: true }));
  expect(document.body.hidden).toBe(true);
  window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
  expect(reload).toHaveBeenCalledOnce();
});

test("never resumes a one-use app connection in a second tab", async () => {
  const reload = vi.spyOn(window.location, "reload").mockReturnValue();
  window.history.replaceState(null, "", "/connect");
  renderHook(() => {
    useBrowserSession(api, signedOut);
  });
  window.dispatchEvent(new Event("focus"));
  await Promise.resolve();
  expect(session).not.toHaveBeenCalled();
  expect(reload).not.toHaveBeenCalled();
});

test("neither the local picker nor a headless render follows a browser sign-in", () => {
  renderHook(() => {
    useBrowserSession(api, sampleSession({ methods: [], signedIn: false, picked: true }));
  });
  renderHook(() => {
    useBrowserSession(api, sampleSession({ signedIn: false }));
  });
  window.dispatchEvent(new Event("focus"));
  expect(session).not.toHaveBeenCalled();
});

test("a picker over a real session does not reload to reapply a different tab's choice", async () => {
  const reload = vi.spyOn(window.location, "reload").mockReturnValue();
  session.mockResolvedValueOnce(sampleSession({ picked: true, current: "maya@acme.com" }));
  renderHook(() => {
    useBrowserSession(api, sampleSession({ picked: true }));
  });
  window.dispatchEvent(new Event("focus"));
  await Promise.resolve();
  expect(reload).not.toHaveBeenCalled();
});
