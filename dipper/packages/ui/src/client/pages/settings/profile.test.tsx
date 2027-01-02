import { act, fireEvent, render, screen } from "@testing-library/react";
import { expect, it } from "bun:test";
import { MAYA, sampleApi } from "../../../../stories/sample.ts";
import { ApiError, type Session } from "../../api.ts";
import { reportWrote } from "../../data/change-signal.ts";
import { ProfileSection } from "./profile.tsx";

it("shows a role changed after the person saved their name", async () => {
  let session: Session = { ...MAYA, signedIn: true, picked: false };
  const api = sampleApi({
    session: async () => Promise.resolve(session),
    updateName: async (name) => {
      session = { ...session, name };
      return Promise.resolve();
    },
    fluency: async () => Promise.resolve("data" as const),
  });
  render(<ProfileSection api={api} />);
  fireEvent.click(await screen.findByRole("button", { name: "Edit name" }));
  fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Maya C" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(await screen.findByText("Maya C")).toBeDefined();
  expect(screen.getByText("Editor")).toBeDefined();

  session = { ...session, role: "developer" };
  act(reportWrote);
  expect(await screen.findByText("Developer")).toBeDefined();
});

it("stays open on Escape while a name saves, so a failed save is still said", async () => {
  const saving = Promise.withResolvers<never>();
  const api = sampleApi({
    session: async () => Promise.resolve({ ...MAYA, signedIn: true, picked: false }),
    updateName: async () => saving.promise,
    fluency: async () => Promise.resolve("data" as const),
  });
  render(<ProfileSection api={api} />);
  fireEvent.click(await screen.findByRole("button", { name: "Edit name" }));
  const field = screen.getByLabelText("Name");
  fireEvent.change(field, { target: { value: "Maya C" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  fireEvent.keyDown(field, { key: "Escape" });
  saving.reject(new ApiError("The name didn’t save."));
  expect(await screen.findByText("The name didn’t save.")).toBeDefined();
  expect(screen.getByDisplayValue("Maya C")).toBe(field);
});
