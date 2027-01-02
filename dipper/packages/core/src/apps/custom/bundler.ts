// Port types for compiling custom code into an isolated browser bundle.
import type { CodeKind } from "@dipper/contracts";

export interface CustomBundleInput {
  /** An app fills the page. A component sits on a card in a dashboard. */
  readonly kind: CodeKind;
  readonly id: string;
  readonly entry: string;
  readonly files: Readonly<Record<string, string>>;
  /** Custom font families or HTTPS font URLs to inline as @font-face rules in the frame. */
  readonly fonts?: readonly string[] | undefined;
  /** One of the app's test files to compile in place of its entry. */
  readonly test?: string | undefined;
}

export interface CustomBundleOutput {
  readonly code: string;
  readonly css?: string | undefined;
  readonly hash: string;
}

/** Server-provided compiler that bundles a custom app with the packages Dipper supplies. */
export type CustomBundler = (input: CustomBundleInput) => Promise<CustomBundleOutput>;
