-- What people send with the "Get in touch" form. Nothing else about them is kept: no IP address
-- and no browser details.
CREATE TABLE interest (
  id INTEGER PRIMARY KEY,
  sent_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  email TEXT NOT NULL,
  brand TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT ''
);
