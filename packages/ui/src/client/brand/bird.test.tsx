// @vitest-environment happy-dom
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { reduceMotion } from "../../../test/client/components/reduced-motion.ts";
import { Bird } from "./bird.tsx";

afterEach(cleanup);

function trackingBird() {
  const { getByRole } = render(<Bird title="Dipper" followsPointer />);
  const bird = getByRole("img");
  const gaze = () =>
    bird.querySelector<SVGCircleElement>("[data-bird-eye] circle:last-child")?.style.transform;
  fireEvent.mouseOver(bird);
  fireEvent.pointerMove(window, { clientX: 80, clientY: 0, pointerType: "mouse" });
  return gaze;
}

test("the bird still looks toward the pointer after blinking and rests when it leaves", () => {
  const gaze = trackingBird();
  expect(gaze()).toMatch(/^translate\([1-9]/);
  fireEvent.pointerMove(window, { clientX: -80, clientY: 0, pointerType: "mouse" });
  expect(gaze()).toMatch(/^translate\(-/);
  fireEvent.pointerMove(window, { clientX: 500, clientY: 0, pointerType: "mouse" });
  expect(gaze()).toBe("");
});

test("the bird stays still with reduced motion", () => {
  reduceMotion();
  expect(trackingBird()()).toBe("");
});
