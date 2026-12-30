// What a page needs to say who can change something only an admin can, such as turning chat on. The
// shell hands it down.
import type { ChatOffReason } from "@dipper/core/browser";
import { createContext, useContext } from "react";
import type { Session } from "../api.ts";

export interface AdminHelp extends Pick<Session, "admin" | "admins"> {
  /** Why there is no chat, once the server said so. Undefined while there is one. */
  readonly chatOff?: ChatOffReason | undefined;
}

const AdminHelpContext = createContext<AdminHelp>({ admin: false, admins: [] });

export const AdminHelpProvider = AdminHelpContext.Provider;

export const useAdminHelp = (): AdminHelp => useContext(AdminHelpContext);
