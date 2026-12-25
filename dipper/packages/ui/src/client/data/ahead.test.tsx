// Tests for drawing a change before the server answers: what shows meanwhile, in which order the
// saves run, and what is left when one is refused.
import { act, renderHook } from "@testing-library/react";
import { expect, it } from "bun:test";
import { useCallback, useState } from "react";
import { useLoadSaves } from "./ahead.ts";
import { useLoad } from "./load.ts";

/** Lists changed by hand, whose saves settle when the test says so. */
function setup() {
  const asked: { name: string; done: () => void; refuse: () => void }[] = [];
  const add = (name: string) => (names: readonly string[]) =>
    names.includes(name) ? names : [...names, name];
  const save = (name: string) => async () =>
    new Promise<void>((resolve, reject) => {
      asked.push({
        name,
        done: resolve,
        refuse: () => {
          reject(new Error("Not allowed."));
        },
      });
    });
  const { result } = renderHook(() => {
    const [problem, setProblem] = useState<string>();
    const { load, send } = useLoadSaves(
      useLoad(useCallback(async () => Promise.resolve<readonly string[]>(["ana"]), [])),
    );
    const change = (name: string): void => {
      send(add(name), save(name)).catch((error: unknown) => {
        setProblem(String(error));
      });
    };
    return { names: load.state === "loaded" ? load.value : [], problem, change };
  });
  return { asked, result };
}

it("draws each change at once, and saves them one at a time in their order", async () => {
  const { asked, result } = setup();
  await act(async () => Promise.resolve());
  await act(async () => {
    result.current.change("ben");
    result.current.change("cat");
    return Promise.resolve();
  });
  expect(result.current.names).toEqual(["ana", "ben", "cat"]);
  expect(asked.map(({ name }) => name)).toEqual(["ben"]);
  await act(async () => {
    asked[0]?.done();
    return Promise.resolve();
  });
  await act(async () => {
    asked[1]?.done();
    return Promise.resolve();
  });
  expect(result.current.names).toEqual(["ana", "ben", "cat"]);
});

it("takes back only the change that was refused, and says why", async () => {
  const { asked, result } = setup();
  await act(async () => Promise.resolve());
  await act(async () => {
    result.current.change("ben");
    result.current.change("cat");
    return Promise.resolve();
  });
  await act(async () => {
    asked[0]?.refuse();
    return Promise.resolve();
  });
  expect(result.current.names).toEqual(["ana", "cat"]);
  expect(result.current.problem).toBe("Error: Not allowed.");
  await act(async () => {
    asked[1]?.done();
    return Promise.resolve();
  });
  expect(result.current.names).toEqual(["ana", "cat"]);
});
