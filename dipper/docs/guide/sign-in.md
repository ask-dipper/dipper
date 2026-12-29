---
title: Sign in to Dipper
for: everyone
commands: []
---

# Sign in to Dipper

Sign in with your Google account or with a link Dipper emails you. There’s no
Dipper password to remember. You can start from an invitation, a link a colleague
sent you or your workspace address.

**Who can do this:** Anyone a workspace admin has added, using the email address the admin entered.
You don’t need the invitation email itself. Once you’ve been added, the sign-in
page works on its own.

## Sign in

1. Open your workspace in a browser. If you don’t have the address, ask your
   admin for it. On a phone you get [three tabs](phone.md) instead of every page.
2. Choose one of the options your workspace offers:
   - **Continue with Google:** choose the Google account that matches the
     email address your admin added.
   - **Email me a link:** enter your address in **Email** and choose **Email me
     a link**. Open the email on the device you’re signing in on. The link works **once, for
     five minutes**, so request it when you’re ready to sign in.
3. On a computer you land on Home, where you can [choose the numbers you follow](home.md) or
   [ask your first question](ask-a-question.md). If you opened a link to a
   specific dashboard or app, Dipper takes you straight there instead.

If your session expires while you’re looking at an app, signing in again brings
you back to the same page with your filters intact.

## Allow the Dipper CLI

When you run `dipper login` in a terminal, or an agent on your computer runs it for you, it shows a
code and a link.

1. Open the link in the browser where you’re signed in to Dipper.
2. Check that the page shows the **same code** as your terminal, and the name of your computer. Only
   carry on if you just started this yourself. If someone sent you the link, choose **Don’t allow**.
3. Read what the CLI may do, then choose **Allow reading and changes** or, after
   `dipper login --read-only`, **Allow reading only**.

The CLI then works as you, with your role and groups. It stays signed in until you run
`dipper logout` or go seven days without using it.

## Troubleshooting

- **“… is built for bigger screens” or “Dipper works on bigger screens!”** You
  opened a page that phones don’t show, or one you can’t open. Open the same link
  on a laptop or desktop, or see [what works on a phone](phone.md).
- **“That email can’t sign in to this Dipper. Ask an admin to add you.”** You’ll
  see this when you choose **Continue with Google** with an account Dipper
  doesn’t recognize — a personal Gmail and a work account are easy to mix up.
  If the email address is right, ask an admin to [add it](access.md#add-a-colleague).
- **No sign-in email arrived.** Check your spam folder and make sure you typed
  your work email address. For privacy, Dipper shows the same confirmation even
  if an address hasn’t been added yet, so ask an admin to confirm your address
  is on the list if nothing shows up.
- **The link expired or was already used.** Return to the sign-in page and
  request a fresh one.
- **You’re signed in, but can’t see an app a colleague sent you.** Ask whoever
  shared the link to [check who can open the app](share-an-app.md).
