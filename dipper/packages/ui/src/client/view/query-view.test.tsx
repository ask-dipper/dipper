import { render } from "@testing-library/react";
import { expect, it } from "bun:test";
import { THEME } from "../../../test/client/fake-api.ts";
import { QueryView } from "./query-view.tsx";

it("signs the card with a 16 px bird that says it was made with Dipper", () => {
  const { container } = render(
    <QueryView
      result={{ columns: [], rows: [], truncated: false }}
      theme={THEME}
      asOf={null}
      timezone="America/New_York"
    />,
  );
  const footer = container.querySelector("section > footer");
  expect(footer?.textContent).toBe("Made with Dipper");
  expect(footer?.querySelectorAll('svg[width="16"][aria-hidden="true"]')).toHaveLength(1);
});
