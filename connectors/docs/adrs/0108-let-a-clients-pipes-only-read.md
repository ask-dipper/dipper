# 0108: Let a client's pipes only read

Date: 2026-12-25

## Status

Accepted on 2026-12-25 by the owner, as part of a wider rule: a key saved to
load data can never change anything in the tool it reads from. Extends
[0049](0049-run-a-clients-own-pipes-from-its-repository.md) and
[0051](0051-run-a-pipes-python-in-a-process-of-its-own.md).

## Context

A pipe's requests were bound to its hosts, but not to what they do there. Its
Python could send any method to any path, and its settings could name any
method. Someone who may publish a pipe could then use its key to raise an ad
budget or close a ticket, and a load that stopped halfway and ran again would
do it twice: tried against a stand-in API, a rerun raised seven budgets a second
time. A load is built to be repeated. A change isn't.

Asking for a read-only key helps only where the tool offers one and the person
picks it.

## Decision

- **A pipe sends a GET, and a POST only to an address its file lists.** The
  file's `reads` holds paths under `base_url`, or whole addresses at one of
  `hosts`, where a POST changes nothing: a search, a report, a GraphQL query,
  or a sign-in that trades a secret for a token. A path matches whole. Any
  other method is refused.
- **A change can't hide in a read.** A request is refused when a header, a
  parameter or a body field names another method, as some APIs allow, and when
  its body is a GraphQL mutation.
- **One place decides, for every pipe.** The session that binds a pipe to its
  hosts checks each request as it leaves, so the rule holds for settings and
  Python alike, and for a redirect.
- **The library's own sources don't go through it.** Their requests are fixed in
  reviewed code.

## Consequences

- A pipe that already sends a POST fails with the address and what to add, until
  someone lists it. There is no grace period.
- `reads` is a statement by whoever publishes the pipe. Nothing here can tell
  whether a POST changes something, or an API that makes a change on a GET.
- An address made from another resource's rows, such as `accounts/{id}/search`,
  can't be listed. That waits for a tool that needs it.
