// The prompt for a sign-in that ended mid-session, and where signing in again returns to.
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "bun:test";
import { fakeApi } from "../../../test/client/fake-api.ts";
import { returnPath, sameSitePath } from "./return-path.ts";
import { clearSignedOut, reportSignedOut } from "./sign-in-ended.ts";
import { SignedOutPrompt } from "./signed-out.tsx";

afterEach(() => {
  clearSignedOut();
  window.history.replaceState(null, "", "/");
});

describe("SignedOutPrompt", () => {
  it("asks to sign in again over the page, which stays as it was", () => {
    render(
      <>
        <input aria-label="Channel" defaultValue="online" />
        <SignedOutPrompt api={fakeApi({})} methods={["google", "email"]} />
      </>,
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    act(() => {
      reportSignedOut();
    });
    const dialog = screen.getByRole("dialog", { name: "You’ve been signed out" });
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(dialog.contains(document.activeElement)).toBe(true);
    const last = screen.getByLabelText("Email");
    fireEvent.change(last, { target: { value: "sam@acme.com" } });
    last.focus();
    const background = screen.getByLabelText("Channel");
    background.focus();
    expect(dialog.contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(screen.getByRole("dialog", { name: "You’ve been signed out" })).toBeDefined();
    expect(screen.getByLabelText("Email")).toHaveProperty("value", "sam@acme.com");
    expect(screen.getByLabelText("Channel")).toHaveProperty("value", "online");
  });

  it("keeps the same return address when switching to an emailed link after Google fails", async () => {
    const back = "/apps/weekly-sales?range=last_4_weeks&channel=online";
    window.history.replaceState(null, "", back);
    const googleUrl = vi.fn<() => Promise<string>>().mockRejectedValue(new Error("Google failed"));
    const emailLink = vi.fn(async () => Promise.resolve());
    reportSignedOut();
    render(
      <SignedOutPrompt api={fakeApi({ googleUrl, emailLink })} methods={["google", "email"]} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Continue with Google" }));
    expect(googleUrl).toHaveBeenCalledWith(back);
    const send = screen.getByRole("button", { name: "Email me a link" });
    expect(send).toHaveProperty("disabled", true);
    await screen.findByRole("alert");
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "sam@acme.com" } });
    fireEvent.click(send);
    expect(emailLink).toHaveBeenCalledWith("sam@acme.com", back);
    expect((await screen.findByRole("status")).textContent).toContain("Check sam@acme.com");
  });

  it("draws nothing where there is no way to sign in, as with only the picker", () => {
    reportSignedOut();
    render(<SignedOutPrompt api={fakeApi({})} methods={[]} />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("where a sign-in returns to", () => {
  const origin = "https://dipper.example";

  it.each([
    "/apps/weekly-sales?range=last_4_weeks&channel=online",
    "/apps/weekly-sales?next=https://evil.example#tab",
  ])("keeps %s, a path on this site", (target) => {
    expect(sameSitePath(target, origin)).toBe(target);
  });

  it.each([
    "https://evil.example/apps",
    "//evil.example/apps",
    "/\\evil.example/apps",
    "\\\\evil.example",
    "/apps\\..\\\\evil.example",
    "javascript:alert(1)",
    "apps/weekly-sales",
    "/\t/evil.example",
    "",
  ])("sends %j home instead, since it could leave this site", (target) => {
    expect(sameSitePath(target, origin)).toBe("/");
  });

  it("drops every error a failed sign-in added, so retries don't pile them up", () => {
    window.history.replaceState(
      null,
      "",
      "/apps/weekly-sales?error=INVALID_TOKEN&channel=online&error=not_listed&error_description=No#orders",
    );
    expect(returnPath()).toBe("/apps/weekly-sales?channel=online#orders");
  });
});
