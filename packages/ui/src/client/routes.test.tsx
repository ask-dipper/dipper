import { render, screen } from "@testing-library/react";
import { Suspense } from "react";
import { expect, test, vi } from "bun:test";
import { sampleSession } from "../../stories/sample.ts";
import { matchRoute } from "./navigation/router.tsx";
import { appRoutes } from "./routes.tsx";

await vi.mock("./pages/app/app-page.tsx", () => ({
  AppPage: ({ id }: { id: string }) => <p>App {id}</p>,
}));

test("Context and Context health stand alone after the catalogue is removed", () => {
  const routes = appRoutes(sampleSession());
  expect(matchRoute(routes, "/discover")).toBeUndefined();
  for (const path of ["/context", "/context-health"]) {
    const match = matchRoute(routes, path);
    expect(match).toBeDefined();
    expect(match?.route.current).toBeUndefined();
  }
});

test("opening an app keeps the page frame mounted while its code loads", async () => {
  const match = matchRoute(appRoutes(sampleSession()), "/apps/sales");
  if (match === undefined) {
    throw new Error("No app route");
  }
  render(
    <Suspense fallback={<p>Waiting for the page</p>}>
      <header>Frame</header>
      {match.route.page(match.params)}
    </Suspense>,
  );
  expect(screen.getByRole("banner").textContent).toBe("Frame");
  expect(await screen.findByText("App sales")).toBeTruthy();
});

test.each([["/tokens", "/settings/tokens"]])(
  "the old address %s goes to %s, in its place in the history",
  (from, to) => {
    window.history.replaceState(null, "", "/apps");
    window.history.pushState(null, "", from);
    const before = window.history.length;
    const match = matchRoute(appRoutes(sampleSession()), from);
    if (match === undefined) {
      throw new Error(`No route for ${from}`);
    }
    render(<>{match.route.page(match.params)}</>);
    expect(window.location.pathname).toBe(to);
    expect(window.history.length).toBe(before);
  },
);

test.each([
  [{ role: "developer", admin: false }, true],
  [{ role: "viewer", admin: true }, true],
  [{ role: "editor", admin: false }, false],
] as const)("the Data page is there only for developers and admins: %o", (who, there) => {
  const routes = appRoutes({ ...sampleSession(), ...who });
  expect(matchRoute(routes, "/data") !== undefined).toBe(there);
  expect(matchRoute(routes, "/data/orders") !== undefined).toBe(there);
});
