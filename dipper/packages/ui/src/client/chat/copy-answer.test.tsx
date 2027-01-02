import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "bun:test";
import { CopyAnswer } from "./copy-answer.tsx";

it("copies an answer's tags as their words, and its code as it is", async () => {
  const write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
  render(
    <CopyAnswer
      text={"[Sales](app:sales) made [$41](value:q1/0/a.b). Write `[Sales](app:sales)`."}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Copy answer" }));
  await screen.findByRole("button", { name: "Copied" });
  expect(write).toHaveBeenCalledWith("Sales made $41. Write `[Sales](app:sales)`.");
});
