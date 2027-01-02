import { act, fireEvent, render, screen } from "@testing-library/react";
import { expect, it } from "bun:test";
import { sampleApi } from "../../../../stories/sample.ts";
import { ACCESS } from "../../../../test/client/settings/people-sample.ts";
import { GroupsSection } from "./groups.tsx";

it("keeps the next group typed while one is being added", async () => {
  let added = (): void => undefined;
  const createHolding = async (): Promise<void> =>
    new Promise((resolve) => {
      added = resolve;
    });
  render(
    <GroupsSection
      api={sampleApi({ listAccess: async () => Promise.resolve(ACCESS), createHolding })}
    />,
  );
  const name = await screen.findByLabelText<HTMLInputElement>("New group");
  const about = screen.getByLabelText<HTMLInputElement>("What the new group is for");
  fireEvent.change(name, { target: { value: "brand" } });
  fireEvent.change(about, { target: { value: "The brand team" } });
  fireEvent.click(screen.getByRole("button", { name: "Add group" }));
  fireEvent.change(name, { target: { value: "finance" } });
  await act(async () => {
    added();
    await Promise.resolve();
  });
  expect(name.value).toBe("finance");
  expect(about.value).toBe("");
});
