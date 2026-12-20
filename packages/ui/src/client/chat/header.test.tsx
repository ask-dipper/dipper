import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "bun:test";
import { ApprovalMenu } from "./header.tsx";

/** The lucide icon drawn inside an element, by the class lucide gives it. */
const iconIn = (element: Element): string | undefined =>
  [...(element.querySelector("svg")?.classList ?? [])].find(
    (name) => name.startsWith("lucide-") && name !== "lucide-check",
  );

describe("the approval menu", () => {
  it("draws each mode's own icon beside its name, the one the header shows for it", () => {
    render(
      <ApprovalMenu
        mode="auto"
        modes={["manual", "auto", "all"]}
        disabled={false}
        select={() => undefined}
      />,
    );
    const trigger = screen.getByRole("button", { name: "Approvals for this conversation: Auto" });
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });

    const icons = screen.getAllByRole("menuitemradio").map(iconIn);
    expect(icons).toEqual([
      "lucide-shield-question-mark",
      "lucide-shield-check",
      "lucide-shield-alert",
    ]);
    expect(iconIn(trigger)).toBe("lucide-shield-check");
  });
});
