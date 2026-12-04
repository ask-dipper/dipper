// @vitest-environment happy-dom
import { fireEvent, render, within } from "@testing-library/react";
import { expect, test } from "vitest";
import { Avatar, initialsOf } from "./avatar.tsx";

test.each([
  ["sam@acme.com", undefined, "S"],
  ["sam.lee@acme.com", undefined, "SL"],
  ["ana-maria_de.souza@acme.com", undefined, "AM"],
  [null, undefined, ""],
  ["sam@acme.com", "Sam Lee", "SL"],
  ["sam@acme.com", "  ", "S"],
])("the avatar of %s named %j shows %j", (email, name, initials) => {
  expect(initialsOf(email, name)).toBe(initials);
});

test("a picture that doesn't load shows the initials from the name", () => {
  // Reads only what this test drew: the file shares its worker, and so the page, with others.
  const { container } = render(
    <Avatar email="sam@acme.com" name="Sam Lee" image="https://example.com/gone.png" size={32} />,
  );
  fireEvent.error(within(container).getByRole("presentation"));
  expect(within(container).queryByRole("presentation")).toBeNull();
  expect(container.textContent).toBe("SL");
});
