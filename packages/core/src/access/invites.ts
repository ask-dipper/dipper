// Invites (concept/access.md#invites): the email that tells a listed person they can sign in.
// Sign-in sends it, so the web server hands commands this.

/** One invite: who it goes to, and who asked for it. */
export interface Invite {
  readonly to: string;
  readonly from: string;
}

export interface Invites {
  /**
   * Emails the person that they can sign in. Says false, and sends nothing, when an invite went
   * to them within the last hour.
   */
  readonly send: (invite: Invite) => Promise<boolean>;
}
