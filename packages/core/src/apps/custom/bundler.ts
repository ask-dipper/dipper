// Port types for compiling custom code into an isolated browser bundle.
import type { CodeKind } from "@dipper/contracts";

export interface CustomBundleInput {
  /** An app fills the page. A component sits on a card in a dashboard. */
  readonly kind: CodeKind;
  readonly id: string;
  readonly entry: string;
  readonly files: Readonly<Record<string, string>>;
}

export interface CustomBundleOutput {
  readonly code: string;
  readonly css?: string | undefined;
  readonly hash: string;
}

/** Server-provided compiler that bundles a custom app against Dipper's curated library catalog. */
export type CustomBundler = (input: CustomBundleInput) => Promise<CustomBundleOutput>;
