// The sign-in page for someone who hasn't signed in (concept/settings.md).
import type { ReactNode } from "react";
import { SignInWays, type SignInProps } from "../../states/sign-in-ways.tsx";
import { usePageTitle } from "../../states/title.ts";

export function SignInPage(props: SignInProps): ReactNode {
  usePageTitle("Sign in");
  return (
    <main className="mx-auto flex w-full max-w-sm flex-col gap-6 p-6 pt-24">
      <h1 className="text-headline font-semibold">Sign in to Dipper</h1>
      <SignInWays {...props} />
    </main>
  );
}
