// Whether the person's sign-in has ended mid-session. api.ts reports it when the server answers
// 401, and the page then asks the person to sign in again (signed-out.tsx).
import { store } from "../data/store.ts";

const ended = store(false);

/** Says the server no longer knows who is viewing. */
export function reportSignedOut(): void {
  ended.set(true);
}

/** Whether a command has come back saying the sign-in ended. */
export const useSignedOut = ended.use;
