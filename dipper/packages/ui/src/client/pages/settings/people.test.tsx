import { render, screen } from "@testing-library/react";
import { expect, it } from "bun:test";
import { MAYA, sampleApi } from "../../../../stories/sample.ts";
import { ACCESS } from "../../../../test/client/settings/people-sample.ts";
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
