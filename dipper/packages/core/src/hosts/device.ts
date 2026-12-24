// What a hosted Dipper answers while the CLI signs in with a device code (RFC 8628), as Better
// Auth's device authorization sends it. The CLI trusts none of it before these checks.
import Type, { type Static } from "typebox";

/** POST /api/auth/device/code: the code the person approves, and the one the CLI polls with. */
export const DeviceCode = Type.Object({
  device_code: Type.String({ minLength: 1 }),
  user_code: Type.String({ minLength: 1, pattern: "^[A-Za-z0-9-]+$" }),
  verification_uri: Type.String(),
  verification_uri_complete: Type.Optional(Type.String()),
  expires_in: Type.Number({ exclusiveMinimum: 0 }),
  /** Seconds between polls. RFC 8628 says 5 when it is left out. */
  interval: Type.Optional(Type.Number({ minimum: 0 })),
});
export type DeviceCode = Static<typeof DeviceCode>;

/** POST /api/auth/device/token, once the person approved. */
export const DeviceToken = Type.Object({
  access_token: Type.String({ minLength: 1, pattern: "^[\\x21-\\x7e]+$" }),
  scope: Type.Optional(Type.String()),
});

/** What either answers instead, such as authorization_pending. */
export const DeviceError = Type.Object({
  error: Type.String(),
  error_description: Type.Optional(Type.String()),
});

/** The part of whoami's answer that says whose sign-in a credential is, and whether it may write. */
export const Whose = Type.Object({
  email: Type.String(),
  connection: Type.Optional(Type.Object({ write: Type.Boolean() })),
});
