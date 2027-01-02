import { act, fireEvent, render, screen } from "@testing-library/react";
import { expect, it } from "bun:test";
import { MAYA, sampleApi } from "../../../../stories/sample.ts";
import { ACCESS } from "../../../../test/client/settings/people-sample.ts";
import { ApiError } from "../../api.ts";
import { PeopleSection } from "./people.tsx";

it("says someone was invited only where Dipper sends email", async () => {
  const open = (invites: boolean) =>
    render(
      <PeopleSection
        api={sampleApi({ listAccess: async () => Promise.resolve({ ...ACCESS, invites }) })}
        session={MAYA}
      />,
    );
  const page = open(true);
  expect(await screen.findByText("Invited, not signed in yet")).toBeDefined();
  page.unmount();
  open(false);
  expect(await screen.findByText("Not signed in yet")).toBeDefined();
  expect(screen.queryByRole("button", { name: /Send the invite/u })).toBeNull();
});

it("shows a new role at once, and the old one with the reason when it is refused", async () => {
  let refuse = (): void => undefined;
  const changePerson = async (): Promise<never> =>
    new Promise((_resolve, reject) => {
      refuse = () => {
        reject(new ApiError("Ask another admin."));
      };
    });
  render(
    <PeopleSection
      api={sampleApi({ listAccess: async () => Promise.resolve(ACCESS), changePerson })}
      session={MAYA}
    />,
  );
  const role = await screen.findByRole("button", { name: "Role of sam@acme.com" });
  fireEvent.click(role);
  fireEvent.click(screen.getByRole("radio", { name: /^Editor/u }));
  expect(role.textContent).toBe("Editor");
  await act(async () => {
    await Promise.resolve();
    refuse();
  });
  expect(role.textContent).toBe("Viewer");
  expect(screen.getByText("Ask another admin.")).toBeDefined();
});

it("offers the invite again when sending it failed, and says Sent only once it went", async () => {
  let works = false;
  const invitePerson = async (): Promise<void> =>
    works ? Promise.resolve() : Promise.reject(new ApiError("The mail server is down."));
  render(
    <PeopleSection
      api={sampleApi({ listAccess: async () => Promise.resolve(ACCESS), invitePerson })}
      session={MAYA}
    />,
  );
  const again = { name: "Send the invite to sam@acme.com again" };
  fireEvent.click(await screen.findByRole("button", again));
  expect(await screen.findByText("The mail server is down.")).toBeDefined();
  expect(screen.queryByText("Sent")).toBeNull();
  works = true;
  fireEvent.click(screen.getByRole("button", again));
  expect(await screen.findByText("Sent")).toBeDefined();
});

it("keeps the next email typed while a person is being added", async () => {
  const [first] = ACCESS.people;
  if (first === undefined) {
    throw new Error("The sample has nobody on its list.");
  }
  let added = (): void => undefined;
  const addPerson = async (): Promise<typeof first> =>
    new Promise((resolve) => {
      added = () => {
        resolve({ ...first, email: "ana@acme.com" });
      };
    });
  render(
    <PeopleSection
      api={sampleApi({
        listAccess: async () => Promise.resolve({ ...ACCESS, invites: false }),
        addPerson,
      })}
      session={MAYA}
    />,
  );
  const email = await screen.findByLabelText<HTMLInputElement>("Email");
  const type = (value: string) => fireEvent.change(email, { target: { value } });
  type("ana@acme.com");
  fireEvent.click(screen.getByRole("button", { name: "Add person" }));
  type("lee@acme.com");
  await act(async () => {
    added();
    await Promise.resolve();
  });
  expect(email.value).toBe("lee@acme.com");
});

it("offers to add someone only once it knows whether Dipper can email them", async () => {
  let loaded = (): void => undefined;
  const listAccess = async (): Promise<typeof ACCESS> =>
    new Promise((resolve) => {
      loaded = () => {
        resolve(ACCESS);
      };
    });
  render(<PeopleSection api={sampleApi({ listAccess })} session={MAYA} />);
  expect(screen.queryByText(/This Dipper sends no email/u)).toBeNull();
  await act(async () => {
    loaded();
    await Promise.resolve();
  });
  expect(screen.getByRole("button", { name: "Add and invite" })).toBeDefined();
});
