// Show a read's loading, error, or ready state without repeating the same branches.
import type { ReactNode } from "react";
import type { Load } from "../data/load.ts";
import { LoadingLine } from "./skeleton.tsx";
import { TileError, TileRestricted } from "./tile-states.tsx";

type Failed = Extract<Load<never>, { state: "failed" }>;

interface LoadedProps<T> {
  readonly load: Load<T>;
  readonly skeleton?: ReactNode;
  readonly heading?: string;
  /** How a tile shows its states. Without it, Loaded shows the whole page's states. */
  readonly tile?: { readonly skeleton: ReactNode; readonly compact?: boolean } | undefined;
  readonly failed?: ((failure: Failed) => ReactNode) | undefined;
  readonly children: (value: T, snapshot: Extract<Load<T>, { state: "loaded" }>) => ReactNode;
}

export function Loaded<T>({
  load,
  skeleton,
  heading,
  tile,
  failed,
  children,
}: LoadedProps<T>): ReactNode {
  switch (load.state) {
    case "loading":
      return skeleton ?? tile?.skeleton ?? <LoadingLine />;
    case "failed":
      return failed?.(load) ?? defaultFailure(load, tile, heading);
    case "loaded":
      return children(load.value, load);
  }
}

function defaultFailure(
  failure: Failed,
  tile: LoadedProps<never>["tile"],
  heading: string | undefined,
): ReactNode {
  if (failure.code === "restricted" && heading === undefined) {
    return <TileRestricted compact={tile?.compact} />;
  }
  return (
    <TileError
      message={failure.message}
      onRetry={failure.retry}
      compact={tile?.compact}
      heading={heading ?? (tile === undefined ? "Couldn’t load this." : undefined)}
    />
  );
}
