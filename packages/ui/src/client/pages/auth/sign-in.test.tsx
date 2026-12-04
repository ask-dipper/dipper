// @vitest-environment happy-dom
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { fakeApi } from "../../../../test/client/fake-api.ts";
import { SignInPage } from "./sign-in.tsx";

test("offers only the ways to sign in the server has", () => {
  render(<SignInPage api={fakeApi({})} methods={["email"]} error={null} />);
  expect(screen.queryByRole("button", { name: "Continue with Google" })).toBeNull();
  expect(screen.getByRole("button", { name: "Email me a link" })).toBeDefined();
});

test("emails a link that returns to this page, then says where it went", async () => {
  window.history.replaceState(null, "", "/apps/weekly-sales?region=West");
  const emailLink = vi.fn(async () => Promise.resolve());
  render(<SignInPage api={fakeApi({ emailLink })} methods={["google", "email"]} error={null} />);
  fireEvent.change(screen.getByLabelText("Email"), { target: { value: "sam@acme.com" } });
  fireEvent.click(screen.getByRole("button", { name: "Email me a link" }));
  expect(await screen.findByRole("status")).toHaveProperty(
    "textContent",
    "Check sam@acme.com for a link to sign in. It works once, for 5 minutes.",
  );
  expect(emailLink).toHaveBeenCalledWith("sam@acme.com", "/apps/weekly-sales?region=West");
});

test("sends one email link for two submits while the first is pending", () => {
  const emailLink = vi.fn(async () => new Promise<void>(() => undefined));
  const googleUrl = vi.fn(async () => new Promise<string>(() => undefined));
  const api = fakeApi({ emailLink, googleUrl });
  render(<SignInPage api={api} methods={["google", "email"]} error={null} />);
  const email = screen.getByLabelText("Email");
  fireEvent.change(email, { target: { value: "sam@acme.com" } });
  const form = email.closest("form");
  if (form === null) {
    throw new Error("Missing email sign-in form.");
  }
  fireEvent.submit(form);
  fireEvent.submit(form);
  fireEvent.click(screen.getByRole("button", { name: "Continue with Google" }));
  expect(emailLink).toHaveBeenCalledOnce();
  expect(googleUrl).not.toHaveBeenCalled();
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "Email me a link" }).disabled).toBe(
    true,
  );
});

test("starts Google's sign-in so it returns to this page", () => {
  window.history.replaceState(null, "", "/apps/weekly-sales?error=x");
  const googleUrl = vi.fn(async () => new Promise<string>(() => undefined));
  render(<SignInPage api={fakeApi({ googleUrl })} methods={["google"]} error={null} />);
  fireEvent.click(screen.getByRole("button", { name: "Continue with Google" }));
  expect(googleUrl).toHaveBeenCalledWith("/apps/weekly-sales");
});

test("says why a sign-in failed", () => {
  const { rerender } = render(
    <SignInPage api={fakeApi({})} methods={["google"]} error="not_listed" />,
  );
  expect(screen.getByRole("alert").textContent).toBe(
    "That email can't sign in to this Dipper. Ask an admin to add you.",
  );
  rerender(<SignInPage api={fakeApi({})} methods={["google"]} error="EXPIRED_TOKEN" />);
  expect(screen.getByRole("alert").textContent).toBe(
    "That sign-in didn't work. Links work once, for 5 minutes. Try again.",
  );
});
