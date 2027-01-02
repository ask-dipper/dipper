- For someone without the `pii` scope, AI models no longer get customer emails with accented letters,
  such as `rené@acme.com`, or ones a result uses as names, as in totals by email. Upgrade step: none.
- Run logs now mask quoted secrets that hold spaces or commas, secrets in escaped JSON, and passwords in
  addresses with no user, as Redis writes them. Masking a very long log line no longer holds up the
  server. Upgrade step: none.
