import { fireEvent, render, screen, within } from "@testing-library/react";
import { expect, test, vi } from "bun:test";
import { eventually } from "../../../../../../scripts/test/eventually.ts";
import { ApiError } from "../../api.ts";
import { fakeApi } from "../../../../test/client/fake-api.ts";
import type { PeopleCommands } from "../../stack-api.ts";
import { MAYA, sampleSession } from "../../../../stories/sample.ts";
import { SettingsPage } from "./settings.tsx";
import { ACCESS, SAM } from "../../../../test/client/settings/people-sample.ts";

function show(commands: Partial<PeopleCommands> = {}) {
  const listAccess = vi.fn(async () => Promise.resolve(ACCESS));
  const api = fakeApi({ listAccess, ...commands });
  render(<SettingsPage section="people" session={MAYA} api={api} />);
  return { listAccess };
}

const rowOf = async (email: string): Promise<HTMLElement> => {
  const cell = await screen.findByText(email);
  const row = cell.closest("tr");
  if (row === null) {
    throw new Error(`No row for ${email}.`);
  }
  return row;
};

test("lists everyone with their role, groups, and scopes, and marks a scope that comes with a group", async () => {
  show();
  const maya = await rowOf("maya@acme.com");
  expect(within(maya).getByText("Editor, admin")).toBeDefined();
  expect(within(maya).getByText("You")).toBeDefined();
  expect(within(maya).queryByRole("button", { name: "Remove maya@acme.com" })).toBeNull();
  const scopes = within(maya).getByRole("button", { name: "Scopes of maya@acme.com" });
  expect(scopes.textContent).toBe("piiprofitability");
  expect(within(scopes).getByText("profitability").title).toBe("Comes with a group");
  const support = await rowOf("support@dipper.dev");
  expect(within(support).getByText("Dipper’s support account")).toBeDefined();
  expect(
    within(support).getByRole<HTMLButtonElement>("button", {
      name: "Groups of support@dipper.dev",
    }).disabled,
  ).toBe(true);
});

test("changes a role, the admin flag, and a group in place, and reads the list again", async () => {
  const changePerson = vi.fn(async () => Promise.resolve(SAM));
  const setHolding = vi.fn(async () => Promise.resolve({}));
  const { listAccess } = show({ changePerson, setHolding });
  const sam = await rowOf("sam@acme.com");
  fireEvent.click(within(sam).getByRole("button", { name: "Groups of sam@acme.com" }));
  fireEvent.click(await screen.findByRole("checkbox", { name: /^finance/ }));
  expect(setHolding).toHaveBeenCalledWith(
    { kind: "group", name: "finance", people: ["sam@acme.com"] },
    true,
  );
  fireEvent.click(screen.getByRole("checkbox", { name: /^finance/ }));
  fireEvent.click(screen.getByRole("checkbox", { name: /^marketing/ }));
  expect(setHolding).toHaveBeenCalledTimes(2);
  expect(setHolding).toHaveBeenCalledWith(
    { kind: "group", name: "marketing", people: ["sam@acme.com"] },
    false,
  );
  fireEvent.click(within(sam).getByRole("button", { name: "Role of sam@acme.com" }));
  fireEvent.click(await screen.findByRole("radio", { name: /^Editor/ }));
  expect(changePerson).toHaveBeenCalledWith("sam@acme.com", { role: "editor" });
  fireEvent.click(screen.getByRole("checkbox", { name: /^Admin/ }));
  expect(changePerson).toHaveBeenCalledWith("sam@acme.com", { admin: true });
  await eventually(() => {
    expect(listAccess.mock.calls.length).toBeGreaterThan(1);
  });
});

test("adds a scope nothing has yet only after it is described and confirmed", async () => {
  const createHolding = vi.fn(async () => Promise.resolve({}));
  show({ createHolding });
  const sam = await rowOf("sam@acme.com");
  fireEvent.click(within(sam).getByRole("button", { name: "Scopes of sam@acme.com" }));
  fireEvent.change(await screen.findByRole("textbox", { name: "Find or add a scope" }), {
    target: { value: "Wholesale" },
  });
  const add = screen.getByRole<HTMLButtonElement>("button", { name: "Add the scope wholesale" });
  expect(add.disabled).toBe(true);
  expect(createHolding).not.toHaveBeenCalled();
  fireEvent.change(screen.getByRole("textbox", { name: "What wholesale is for" }), {
    target: { value: "Wholesale prices" },
  });
  fireEvent.click(add);
  expect(createHolding).toHaveBeenCalledWith(
    { kind: "scope", name: "wholesale", people: ["sam@acme.com"] },
    "Wholesale prices",
  );
});

test("adds and invites a person only once while the invite is pending", async () => {
  const addPerson = vi.fn(async () => Promise.resolve(SAM));
  const invitePerson = vi.fn<PeopleCommands["invitePerson"]>(
    async () => new Promise(() => undefined),
  );
  show({ addPerson, invitePerson });
  await rowOf("sam@acme.com");
  const email = screen.getByRole("textbox", { name: "Email" });
  const form = email.closest("form");
  if (form === null) {
    throw new Error("Missing add person form.");
  }
  fireEvent.change(email, { target: { value: "sam@acme.com" } });
  fireEvent.submit(form);
  fireEvent.submit(form);
  await eventually(() => {
    expect(invitePerson).toHaveBeenCalledOnce();
  });
  fireEvent.change(email, { target: { value: "another@acme.com" } });
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "Add and invite" }).disabled).toBe(
    true,
  );
  expect(addPerson).toHaveBeenCalledOnce();
});

test("adds a person, removes one after asking, and shows why a change was refused", async () => {
  const addPerson = vi.fn(async () => Promise.resolve(SAM));
  const removePerson = vi.fn(async () =>
    Promise.reject(new ApiError("sam@acme.com owns an app.", { code: "forbidden" })),
  );
  show({ addPerson, removePerson });
  await rowOf("sam@acme.com");
  fireEvent.change(screen.getByRole("textbox", { name: "Email" }), {
    target: { value: "ana@acme.com" },
  });
  fireEvent.click(screen.getByRole("checkbox", { name: "Email them that they can sign in" }));
  fireEvent.click(screen.getByRole("button", { name: "Add person" }));
  expect(addPerson).toHaveBeenCalledWith("ana@acme.com", "viewer");
  fireEvent.click(screen.getByRole("button", { name: "Remove sam@acme.com" }));
  expect(removePerson).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Yes, remove" }));
  expect(removePerson).toHaveBeenCalledWith("sam@acme.com");
  expect((await screen.findByRole("alert")).textContent).toBe("sam@acme.com owns an app.");
});

test("isn't offered to someone who isn't an admin", async () => {
  const session = sampleSession({ current: "sam@acme.com", admin: false });
  render(<SettingsPage section="people" session={session} api={fakeApi({})} />);
  expect(
    await screen.findByText("The link may be old, or the page isn’t open to you."),
  ).toBeDefined();
  expect(screen.queryByRole("link", { name: "People" })).toBeNull();
});

test("arrow keys move through the roles without saving one, and Space saves the role it is on", async () => {
  const changePerson = vi.fn(async () => Promise.resolve(SAM));
  show({ changePerson });
  const sam = await rowOf("sam@acme.com");
  fireEvent.click(within(sam).getByRole("button", { name: "Role of sam@acme.com" }));
  const viewer = await screen.findByRole("radio", { name: /^Viewer/ });
  const editor = screen.getByRole("radio", { name: /^Editor/ });
  viewer.focus();
  fireEvent.keyDown(viewer, { key: "ArrowDown" });
  await eventually(() => {
    expect(document.activeElement).toBe(editor);
  });
  fireEvent.keyUp(editor, { key: "ArrowDown" });
  expect(changePerson).not.toHaveBeenCalled();
  // A browser turns Space on a button into a click.
  fireEvent.click(editor);
  expect(changePerson).toHaveBeenCalledWith("sam@acme.com", { role: "editor" });
});

test("changes everyone ticked at once: one command each for a group and a role", async () => {
  const setHolding = vi.fn(async () => Promise.resolve({}));
  const changePeopleRole = vi.fn(async () => Promise.resolve());
  const changePerson = vi.fn(async () => Promise.resolve(SAM));
  show({ setHolding, changePeopleRole, changePerson });
  await rowOf("sam@acme.com");
  expect(screen.queryByRole("group", { name: "Change the selected people" })).toBeNull();
  expect(screen.queryByRole("checkbox", { name: "Select support@dipper.dev" })).toBeNull();
  fireEvent.click(screen.getByRole("checkbox", { name: "Select sam@acme.com" }));
  fireEvent.click(screen.getByRole("checkbox", { name: "Select maya@acme.com" }));
  const bar = screen.getByRole("group", { name: "Change the selected people" });
  expect(within(bar).getByText("2 selected")).toBeDefined();
  fireEvent.click(within(bar).getByRole("button", { name: "Add to group" }));
  fireEvent.click(await screen.findByRole("button", { name: "finance" }));
  expect(setHolding).toHaveBeenCalledWith(
    { kind: "group", name: "finance", people: ["maya@acme.com", "sam@acme.com"] },
    true,
  );
  fireEvent.click(within(bar).getByRole("button", { name: "Set role" }));
  fireEvent.click(await screen.findByRole("button", { name: "editor" }));
  // Maya is the one looking, and nobody changes their own role.
  await eventually(() => {
    expect(changePeopleRole).toHaveBeenCalledExactlyOnceWith(["sam@acme.com"], "editor");
    expect(changePerson).not.toHaveBeenCalled();
  });
  fireEvent.click(within(bar).getByRole("button", { name: "Clear" }));
  expect(screen.queryByRole("group", { name: "Change the selected people" })).toBeNull();
});

test("invites a person as it adds them, and sends the invite again to someone who hasn't signed in", async () => {
  const addPerson = vi.fn(async () => Promise.resolve({ ...SAM, email: "ana@acme.com" }));
  const invitePerson = vi.fn(async () => Promise.resolve({}));
  show({ addPerson, invitePerson });
  const sam = await rowOf("sam@acme.com");
  expect(within(sam).getByText("Invited, not signed in yet")).toBeDefined();
  fireEvent.click(
    within(sam).getByRole("button", { name: "Send the invite to sam@acme.com again" }),
  );
  expect(invitePerson).toHaveBeenCalledWith("sam@acme.com");
  fireEvent.change(screen.getByRole("textbox", { name: "Email" }), {
    target: { value: "ana@acme.com" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Add and invite" }));
  await eventually(() => {
    expect(invitePerson).toHaveBeenCalledWith("ana@acme.com");
  });
});

test("only adds where this Dipper sends no email", async () => {
  const listAccess = async () => Promise.resolve({ ...ACCESS, invites: false });
  show({ listAccess });
  const sam = await rowOf("sam@acme.com");
  expect(within(sam).queryByRole("button", { name: /Send the invite/ })).toBeNull();
  expect(screen.getByRole("button", { name: "Add person" })).toBeDefined();
  expect(screen.getByText(/This Dipper sends no email/)).toBeDefined();
});
