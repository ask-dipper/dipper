// A developer who isn't an admin.
import type { Whoami } from "@dipper/core/browser";

export const KEEPER: Whoami = {
  email: "sam@acme.com",
  role: "developer",
  admin: false,
  support: false,
  groups: ["everyone", "finance"],
  scopes: ["pii"],
  fluency: "plain",
  admins: ["lee@acme.com"],
  connection: { surface: "web", write: true },
};
