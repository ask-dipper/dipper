import { expect, it } from "bun:test";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ApiError } from "../api.ts";
import { ConfirmRemove } from "./confirm-remove.tsx";

it("asks before removing, stays open with the reason when it can't, and closes once done", async () => {
  const answers = [Promise.withResolvers<undefined>(), Promise.withResolvers<undefined>()];
  let asked = 0;
  render(
    <ConfirmRemove
      name="Laptop"
      action="Revoke"
      beside={<span>Beside</span>}
      onConfirm={async () => answers[asked++]?.promise}
    />,
  );
  const button = (name: string) => screen.getByRole<HTMLButtonElement>("button", { name });
  fireEvent.click(button("Revoke Laptop"));
  expect(screen.queryByText("Beside")).toBeNull();
  fireEvent.click(button("Cancel"));
  expect(screen.getByText("Beside")).toBeTruthy();

  fireEvent.click(button("Revoke Laptop"));
  fireEvent.click(button("Yes, revoke"));
  expect(button("Yes, revoke").disabled && button("Cancel").disabled).toBe(true);
  answers[0]?.reject(new ApiError("It is in use."));
  expect((await screen.findByRole("alert")).textContent).toBe("It is in use.");

  fireEvent.click(button("Yes, revoke"));
  answers[1]?.resolve(undefined);
  await waitFor(() => {
    expect(button("Revoke Laptop")).toBeTruthy();
  });
  expect(asked).toBe(2);
});
