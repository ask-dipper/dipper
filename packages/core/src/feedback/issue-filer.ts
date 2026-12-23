// What feedback.file files issues with. Whoever builds a command's context hands one to commands,
// as with the web reader.

/** An issue as it was filed. */
export interface FiledIssue {
  /** The issue's page. */
  readonly url: string;
  readonly number: number;
}

/** Files issues with the Dipper team for feedback.file. */
export interface IssueFiler {
  /** Client and release lines shown before filing. */
  readonly destination?: string;
  readonly details?: readonly string[];
  readonly file: (
    issue: { readonly title: string; readonly body: string },
    signal?: AbortSignal,
  ) => Promise<FiledIssue>;
}
