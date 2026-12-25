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
