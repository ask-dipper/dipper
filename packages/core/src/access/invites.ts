// Invites (concept/access.md#invites): the email that tells a listed person they can sign in.
// Sign-in sends it and knows who has signed in, so the web server hands commands this.

/** One invite: who it goes to, and who asked for it. */
export interface Invite {
  readonly to: string;
  readonly from: string;
}

export interface Invites {
  /**
   * Emails the person that they can sign in. Says false, and sends nothing, when an invite went
   * to them within the last hour. Unset where Dipper sends no email.
   */
  readonly send?: (invite: Invite) => Promise<boolean>;
  /** Which of these people have signed in at least once, by their emails in lowercase. */
  readonly signedIn: (emails: readonly string[]) => Promise<ReadonlySet<string>>;
}
