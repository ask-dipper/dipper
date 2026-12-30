// The interest form's fields and the most each one takes, shared by the form on the page and the
// Worker that keeps what people send.
export const FIELD_LIMITS = { email: 254, brand: 200, note: 2000 } as const;

/** The field people never see. Only a bot fills it in. */
export const TRAP_FIELD = "website";
