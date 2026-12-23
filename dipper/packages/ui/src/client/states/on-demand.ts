import { createElement, useEffect, useState, type ComponentType, type ReactNode } from "react";

interface DeferredView<Props> {
  readonly View: (props: Props) => ReactNode;
  readonly preload: () => Promise<void>;
}

/**
 * Load a view once, drawing its placeholder until the import resolves. Suspense can hold a
 * second reveal back after the page appears. A table should draw as soon as its data and code
 * arrive, and the ask box's editor must mount only when it can be shown.
 */
export function onDemand<Props extends object>(
  load: () => Promise<ComponentType<Props>>,
  Pending: ComponentType<NoInfer<Props>> = () => null,
): DeferredView<Props> {
  type Loading = { view: ComponentType<Props> | undefined } | { failed: Error };
  let ready: ComponentType<Props> | undefined;
  let reading: Promise<ComponentType<Props>> | undefined;

  async function read(): Promise<ComponentType<Props>> {
    reading ??= load().then(
      (view) => {
        ready = view;
        return view;
      },
      (error: unknown) => {
        reading = undefined;
        throw error;
      },
    );
    return reading;
  }

  function View(props: Props): ReactNode {
    const [state, setState] = useState<Loading>(() => ({ view: ready }));
    const waiting = "view" in state && state.view === undefined;
    useEffect(() => {
      if (!waiting) {
        return undefined;
      }
      let shown = true;
      const keep = (next: Loading): void => {
        if (shown) {
          setState(next);
        }
      };
      read().then(
        (view) => {
          keep({ view });
        },
        (error: unknown) => {
          keep({ failed: error instanceof Error ? error : new Error(String(error)) });
        },
      );
      return () => {
        shown = false;
      };
    }, [waiting]);
    if ("failed" in state) {
      throw state.failed;
    }
    return createElement(state.view ?? Pending, props);
  }

  async function preload(): Promise<void> {
    await read();
  }

  return { View, preload };
}
