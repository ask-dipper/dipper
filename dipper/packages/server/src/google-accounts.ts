// Whose Google account a sign-in is. Better Auth finds an account by the permanent ID Google gives
// it before its address, so a renamed Google account would sign in as its old address, which may
// be someone else's by now. Dipper goes by the address Google has verified (concept/access.md): a
// link that no longer matches it is deleted, and Better Auth then finds the account by address.
import type { AuthContext, BetterAuthOptions } from "better-auth";
import Type, { type Static } from "typebox";

/** What Google says of an account whose address it has verified: its permanent ID and address. */
export const GoogleIdentity = Type.Object({
  sub: Type.String({ minLength: 1 }),
  email: Type.String({ minLength: 1 }),
  email_verified: Type.Literal(true),
});
type GoogleIdentity = Static<typeof GoogleIdentity>;

const PROVIDER = "google";

/** The name and picture go when an address may pass to someone else, who would be shown under them. */
export async function forgetProfile<Options extends BetterAuthOptions>(
  context: AuthContext<Options>,
  userId: string,
): Promise<void> {
  await context.internalAdapter.updateUser(userId, { name: "", image: null });
}

/** Deletes the account's links to Google. The next Google sign-in links it again by address. */
export async function unlinkGoogle<Options extends BetterAuthOptions>(
  context: AuthContext<Options>,
  userId: string,
): Promise<void> {
  await context.adapter.deleteMany({
    model: "account",
    where: [
      { field: "userId", value: userId },
      { field: "providerId", value: PROVIDER },
    ],
  });
}

async function googleIdsOf<Options extends BetterAuthOptions>(
  context: AuthContext<Options>,
  userId: string,
): Promise<string[]> {
  const accounts = await context.internalAdapter.findAccounts(userId);
  return accounts
    .filter(({ providerId }) => providerId === PROVIDER)
    .map(({ accountId }) => accountId);
}

/**
 * Deletes a Google account's link to an address it no longer has, and says whether it had one.
 * The old address keeps its account, without the name and picture that came with it unless another
 * Google account has signed in there since.
 */
export async function unlinkRenamed<Options extends BetterAuthOptions>(
  context: AuthContext<Options>,
  { sub, email }: GoogleIdentity,
): Promise<boolean> {
  const key = { providerId: PROVIDER, accountId: sub };
  const owner = await context.internalAdapter.findAccountOwnerByKey(key);
  if (owner?.kind !== "owned" || owner.user.email.toLowerCase() === email.toLowerCase()) {
    return false;
  }
  await context.internalAdapter.deleteAccount(owner.account.id);
  if ((await googleIdsOf(context, owner.user.id)).length === 0) {
    await forgetProfile(context, owner.user.id);
  }
  return true;
}

/**
 * Takes the name and picture from Google as it is first linked to an account that has no name, or
 * whose name came from another Google account that had the address before. A name someone chose
 * for themselves stays.
 */
export async function profileFromGoogle<Options extends BetterAuthOptions>(
  context: AuthContext<Options>,
  userId: string,
  {
    name,
    image,
  }: { readonly name?: string | undefined; readonly image?: string | null | undefined },
): Promise<void> {
  const user = await context.internalAdapter.findUserById(userId);
  if (user?.name.trim() === "" || (await googleIdsOf(context, userId)).length > 0) {
    await context.internalAdapter.updateUser(userId, { name: name ?? "", image: image ?? null });
  }
}
