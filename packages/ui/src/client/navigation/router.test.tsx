import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "bun:test";
import {
  beforePageChange,
  Link,
  matchRoute,
  navigate,
  useHash,
  usePathname,
  useSearch,
  type Route,
} from "./router.tsx";

const ROUTES: readonly Route[] = [
  { path: "/", page: () => "home", current: "home" },
  { path: "/apps", page: () => "apps" },
  { path: "/apps/:id", page: ({ id }) => `app ${id ?? ""}` },
  { path: "/settings/:section", page: ({ section }) => `settings ${section ?? ""}` },
];

beforeEach(() => {
  window.history.replaceState(null, "", "/");
});

test.each([
  ["/", "/", {}],
  ["/apps/", "/apps", {}],
  ["/apps/weekly-sales", "/apps/:id", { id: "weekly-sales" }],
  ["/apps/weekly%20sales/", "/apps/:id", { id: "weekly sales" }],
])("matches %s to %s", (pathname, path, params) => {
  const match = matchRoute(ROUTES, pathname);
  expect(match?.route.path).toBe(path);
  expect(match?.params).toEqual(params);
});

test.each(["/nowhere", "/apps/a/b", "/apps/%E0%A4%A"])("matches %s to no page", (pathname) => {
  expect(matchRoute(ROUTES, pathname)).toBeUndefined();
});

function Where() {
  return <p>at {usePathname()}</p>;
}

test("a link changes the page without loading it again, and Back returns", () => {
  render(
    <>
      <Link href="/apps/weekly-sales?region=West">Weekly sales</Link>
      <Where />
    </>,
  );
  const before = window.history.length;
  fireEvent.click(screen.getByRole("link", { name: "Weekly sales" }));
  expect(screen.getByText("at /apps/weekly-sales")).toBeDefined();
  expect(window.location.search).toBe("?region=West");
  expect(window.history.length).toBe(before + 1);

  act(() => {
    window.history.replaceState(null, "", "/");
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  expect(screen.getByText("at /")).toBeDefined();
});

test("a link leaves a click with a modifier key to the browser", () => {
  render(
    <>
      <Link href="/apps">Apps</Link>
      <Where />
    </>,
  );
  const link = screen.getByRole("link", { name: "Apps" });
  // happy-dom would follow the link; the test only checks that Link didn't.
  link.addEventListener("click", (event) => {
    expect(event.defaultPrevented).toBe(false);
    event.preventDefault();
  });
  fireEvent.click(link, { metaKey: true });
  expect(screen.getByText("at /")).toBeDefined();
  expect.assertions(2);
});

test("updates the query and hash without dispatching a synthetic popstate", () => {
  function Address() {
    return (
      <p>
        at {usePathname()}
        {useSearch()}
        {useHash()}
      </p>
    );
  }
  render(<Address />);
  const dispatch = vi.spyOn(window, "dispatchEvent");
  act(() => {
    navigate("/metrics?filter=all#sales.net_revenue");
  });
  expect(screen.getByText("at /metrics?filter=all#sales.net_revenue")).toBeDefined();
  expect(dispatch).not.toHaveBeenCalledWith(expect.objectContaining({ type: "popstate" }));
  act(() => {
    window.history.replaceState(null, "", "#sales.orders");
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  });
  expect(screen.getByText("at /metrics?filter=all#sales.orders")).toBeDefined();
});

/** Calls to window.scrollTo while `go` runs. */
function scrolls(go: () => void): unknown[][] {
  const scrollTo = vi.spyOn(window, "scrollTo").mockImplementation(() => undefined);
  scrollTo.mockClear();
  act(go);
  return scrollTo.mock.calls;
}

test("navigate scrolls to the top of a new page", () => {
  window.history.replaceState(null, "", "/apps?q=sales");
  expect(
    scrolls(() => {
      navigate("/apps/weekly-sales");
    }),
  ).toEqual([[0, 0]]);
  expect(
    scrolls(() => {
      navigate("/metrics#sales.net_revenue");
    }),
  ).toEqual([[0, 0]]);
});

test("links wait for an editor to finish and a failed save leaves the page in place", async () => {
  const save = Promise.withResolvers<boolean>();
  const prepare = vi.fn(async () => Promise.resolve(false)).mockReturnValueOnce(save.promise);
  const release = beforePageChange(prepare);
  try {
    render(
      <>
        <Link href="/apps">Apps</Link>
        <Where />
      </>,
    );
    fireEvent.click(screen.getByRole("link", { name: "Apps" }));
    expect(screen.getByText("at /")).toBeDefined();
    await act(async () => {
      save.resolve(true);
      await save.promise;
    });
    expect(screen.getByText("at /apps")).toBeDefined();
    await act(async () => {
      navigate("/settings/profile");
      await Promise.resolve();
    });
    expect(screen.getByText("at /apps")).toBeDefined();
    expect(prepare).toHaveBeenCalledTimes(2);
  } finally {
    release();
  }
  act(() => {
    navigate("/");
  });
  expect(screen.getByText("at /")).toBeDefined();
});

test("navigate keeps the scroll when only the query or the hash changes", () => {
  window.history.replaceState(null, "", "/apps");
  expect(
    scrolls(() => {
      navigate("/apps?filter=pinned");
    }),
  ).toEqual([]);
  expect(
    scrolls(() => {
      navigate("/apps?filter=pinned#top");
    }),
  ).toEqual([]);
  expect(window.location.search).toBe("?filter=pinned");
});

test("Back keeps the current editor on screen until its save succeeds", async () => {
  window.history.replaceState(null, "", "/apps/plan?tab=2");
  const first = Promise.withResolvers<boolean>();
  const prepare = vi.fn(async () => Promise.resolve(true)).mockReturnValueOnce(first.promise);
  const release = beforePageChange(prepare);
  function back() {
    window.history.replaceState(null, "", "/apps");
    window.dispatchEvent(new PopStateEvent("popstate"));
  }
  try {
    render(<Where />);
    act(back);
    expect(screen.getByText("at /apps/plan")).toBeDefined();
    await act(async () => {
      first.resolve(false);
      await first.promise;
    });
    expect(window.location.pathname + window.location.search).toBe("/apps/plan?tab=2");
    expect(screen.getByText("at /apps/plan")).toBeDefined();
    await act(async () => {
      back();
      await Promise.resolve();
    });
    expect(screen.getByText("at /apps")).toBeDefined();
  } finally {
    release();
  }
});

test("navigate keeps the scroll when it replaces the current entry", () => {
  window.history.replaceState(null, "", "/apps");
  expect(
    scrolls(() => {
      navigate("/apps?q=s", { replace: true });
    }),
  ).toEqual([]);
  expect(
    scrolls(() => {
      navigate("/settings/account", { replace: true });
    }),
  ).toEqual([]);
  expect(window.location.pathname).toBe("/settings/account");
});
