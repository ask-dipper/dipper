// @vitest-environment happy-dom
import { act, fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { ConfirmRemove } from "./confirm-remove.tsx";

it("asks first, then cannot run again or cancel while the change is pending", async () => {
  const pending = Promise.withResolvers<undefined>();
  const onConfirm = vi.fn(async () => pending.promise);
  render(<ConfirmRemove name="Old token" action="Revoke" onConfirm={onConfirm} />);
  fireEvent.click(screen.getByRole("button", { name: "Revoke Old token" }));
  expect(onConfirm).not.toHaveBeenCalled();
  const confirm = screen.getByRole("button", { name: "Yes, revoke" });
  fireEvent.click(confirm);
  fireEvent.click(confirm);
  expect(onConfirm).toHaveBeenCalledOnce();
  expect(confirm).toHaveProperty("disabled", true);
  expect(screen.getByRole("button", { name: "Cancel" })).toHaveProperty("disabled", true);
  await act(async () => {
    pending.resolve(undefined);
    await pending.promise;
  });
  expect(screen.getByRole("button", { name: "Revoke Old token" })).toBeDefined();
});
