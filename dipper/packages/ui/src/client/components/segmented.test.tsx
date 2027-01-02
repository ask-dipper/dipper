import { render, screen } from "@testing-library/react";
import { expect, it } from "bun:test";
import { Segmented } from "./segmented.tsx";

it("names a choice by its words, and a symbol by what it means", () => {
  render(
    <Segmented
      choices={[
        { value: "target", label: "Target", hint: "A value you set" },
        { value: "currency", label: "$", hint: "Dollars" },
      ]}
      value="target"
      onChange={() => undefined}
    />,
  );
  expect(screen.getByRole("button", { name: "Target" }).title).toBe("A value you set");
  expect(screen.getByRole("button", { name: "Dollars" }).textContent).toBe("$");
});
