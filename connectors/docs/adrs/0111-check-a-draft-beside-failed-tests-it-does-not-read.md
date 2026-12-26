# 0111: Check a draft beside failed tests it does not read

Date: 2026-12-26

## Status

Accepted. Amends
[0079](0079-build-only-what-changed-since-the-last-build.md).

## Context

A draft's check builds only what the draft changes when the last build
succeeded, and everything otherwise. One source that loads a row twice fails a
uniqueness test on every build, so no build is kept. Every check then builds
the whole project and fails on that same test. Nobody can publish a model of
orders until someone fixes a table of products that it never reads.

## Decision

- Keep a build that wrote every relation and failed only data tests, together
  with the tests it failed. Any other failed build is still not kept.
- A check may read from that build when neither the models the draft changes
  nor anything they read is read by a failed test. Otherwise it builds
  everything, and the test fails it as before.
- Builds never narrow to such a build. The next one builds and tests
  everything, as [0093](0093-check-only-affected-data-after-loads.md) decided.

## Consequences

One bad table blocks only the drafts that read it. The failure still shows on
every build until its data is fixed. Because a failed test skips the models
that read what it tested, a build with such models writes too little to be
kept, and checks after it still build everything.
