// Port types for compiling a custom app package into an isolated browser bundle.
export interface CustomBundleInput {
  readonly id: string;
  readonly entry: string;
  readonly files: Readonly<Record<string, string>>;
  /** One of the app's test files to compile in place of its entry. */
  readonly test?: string | undefined;
}

export interface CustomBundleOutput {
  readonly code: string;
  readonly css?: string | undefined;
  readonly hash: string;
}

/** Server-provided compiler that bundles a custom app against Dipper's curated library catalog. */
export type CustomBundler = (input: CustomBundleInput) => Promise<CustomBundleOutput>;
