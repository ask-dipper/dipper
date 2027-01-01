import type { Fluency } from "@dipper/core/browser";
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it } from "bun:test";
import { ApiError } from "../../api.ts";
import { FluencySection } from "./fluency.tsx";

const slider = async (): Promise<HTMLElement> => screen.findByRole("slider");
const level = async (): Promise<string | null> => (await slider()).getAttribute("aria-valuetext");

it("goes back and says why when the choice can't be saved", async () => {
  const api = {
    fluency: async () => Promise.resolve<Fluency>("data"),
    setFluency: async () => Promise.reject(new ApiError("Try again in a minute.")),
  };
  render(<FluencySection api={api} />);
  fireEvent.keyDown(await slider(), { key: "ArrowRight" });
  expect(await screen.findByText("Try again in a minute.")).toBeTruthy();
  expect(await level()).toBe("Good with data");
});
