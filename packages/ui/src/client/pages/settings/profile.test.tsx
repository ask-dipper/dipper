import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { expect, test, vi } from "bun:test";
import { eventually } from "../../../../../../scripts/test/eventually.ts";
import { ApiError, type Session } from "../../api.ts";
import { fakeApi } from "../../../../test/client/fake-api.ts";
import { MAYA, sampleSession } from "../../../../stories/sample.ts";
import { ProfileSection } from "./profile.tsx";

const SAM = sampleSession();

function show(session: Session, more: Parameters<typeof fakeApi>[0] = {}) {
  const api = fakeApi({ session: async () => Promise.resolve(session), ...more });
  render(<ProfileSection api={api} />);
  return api;
}

const row = async (label: string) => {
  const heading = await screen.findByText(label, { selector: "dt span:first-child" });
  const found = heading.closest("div[data-row]");
  if (!(found instanceof HTMLElement)) {
    throw new Error(`No row ${label}`);
  }
  return found;
};

test("shows the name, the email as read-only, the role and groups, and the admin to ask", async () => {
  show(SAM);
  expect((await row("Name")).textContent).toContain("Sam Lee");
  const email = await row("Email");
  expect(email.textContent).toContain("sam@acme.com");
  expect(email.textContent).toContain("can’t be changed here");
  expect(within(email).queryByRole("textbox")).toBeNull();
  const access = await row("Role and groups");
  expect(
    within(access)
      .getAllByRole("listitem")
      .map((item) => item.textContent),
  ).toEqual(["Viewer", "everyone", "marketing"]);
  expect(access.textContent).toContain("maya@acme.com, an admin, can change them.");
});

test("names every admin, or the first few and how many more", async () => {
  show(sampleSession({ admins: ["maya@acme.com", "li@acme.com"] }));
  expect((await row("Role and groups")).textContent).toContain(
    "maya@acme.com or li@acme.com, admins, can change them.",
  );
  cleanup();
  const admins = ["a@acme.com", "b@acme.com", "c@acme.com", "d@acme.com", "e@acme.com"];
  show(sampleSession({ admins }));
  expect((await row("Role and groups")).textContent).toContain(
    "a@acme.com, b@acme.com, c@acme.com, or 2 more admins can change them.",
  );
});

test("points an admin to People to change roles and group membership", async () => {
  show(MAYA);
  const access = await row("Role and groups");
  expect(
    within(access)
      .getAllByRole("listitem")
      .map((item) => item.textContent),
  ).toEqual(["Editor", "Admin", "everyone", "finance", "pii"]);
  expect(access.textContent).toContain("Use People to change roles and group membership.");
});

test("renames the person who signed in, then shows the name the server keeps", async () => {
  let name = "Sam Lee";
  const session = vi.fn(async () => Promise.resolve(sampleSession({ name })));
  const updateName = vi.fn(async (next: string) => {
    name = next;
    return Promise.resolve();
  });
  render(<ProfileSection api={fakeApi({ session, updateName })} />);
  fireEvent.click(await screen.findByRole("button", { name: "Edit name" }));
  const field = screen.getByRole("textbox", { name: "Name" });
  expect(field).toHaveProperty("value", "Sam Lee");
  fireEvent.change(field, { target: { value: "  Samuel Lee " } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await eventually(async () => {
    expect((await row("Name")).textContent).toContain("Samuel Lee");
  });
  expect(updateName).toHaveBeenCalledWith("Samuel Lee");
  expect(session).toHaveBeenCalledTimes(2);
  expect(screen.queryByRole("textbox", { name: "Name" })).toBeNull();
});

test("says why a name wasn't saved, and keeps what was typed", async () => {
  const updateName = vi.fn(async () =>
    Promise.reject(new ApiError("Dipper's server failed (500).")),
  );
  show(SAM, { updateName });
  fireEvent.click(await screen.findByRole("button", { name: "Edit name" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "Sammy" } });
  fireEvent.submit(screen.getByRole("textbox", { name: "Name" }));
  expect((await screen.findByRole("alert")).textContent).toBe("Dipper's server failed (500).");
  expect(screen.getByRole("textbox", { name: "Name" })).toHaveProperty("value", "Sammy");
});

test("won't save an empty name, and Cancel puts the name back", async () => {
  show(SAM);
  fireEvent.click(await screen.findByRole("button", { name: "Edit name" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "  " } });
  expect(screen.getByRole("button", { name: "Save" })).toHaveProperty("disabled", true);
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect((await row("Name")).textContent).toContain("Sam Lee");
});

test("asks a signed-in person with no name yet to add one", async () => {
  show(sampleSession({}, null));
  expect((await row("Name")).textContent).toContain("No name yet");
  expect(screen.getByRole("button", { name: "Add name" })).toBeDefined();
});

test("a person picked on this machine has no name to change", async () => {
  show(
    sampleSession(
      {
        signedIn: false,
        picked: true,
        people: [{ email: "sam@acme.com", role: "viewer", admin: false }],
      },
      null,
    ),
  );
  const name = await row("Name");
  expect(name.textContent).toContain("Viewing as this person on this machine");
  expect(within(name).queryByRole("button")).toBeNull();
  expect((await row("Email")).textContent).toContain("sam@acme.com");
});
