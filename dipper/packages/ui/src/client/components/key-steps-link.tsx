// The way from a key's form to the steps for getting that key, for a tool that has some.
import type { KeyForm } from "@dipper/core/browser";
import type { ReactNode } from "react";
import { connectPath } from "../navigation/connect-path.ts";

export function KeyStepsLink({ form }: { readonly form: KeyForm }): ReactNode {
  return form.setup === undefined ? null : (
    <p className="mb-3 text-label text-fg-2">
      Don’t have these yet?{" "}
      <a href={connectPath(form.source)} className="font-medium underline underline-offset-4">
        Get them step by step
      </a>
    </p>
  );
}
