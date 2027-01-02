- `dipper host update` puts a client's old versions back when the new ones don't come up, even if
  the client's repo changed meanwhile. When it can't commit the new versions, it leaves the repo as it was. Upgrade step: none.
- `dipper host backup` leaves no half-made copy behind when it is stopped. Upgrade step: none.
- `dipper host restart` and `dipper host update` find a client by name in `DIPPER_CLIENTS_DIR`, as
  the other `dipper host` commands do. Upgrade step: none.
- `dipper host feedback-setup` leaves no copy of the token behind when a step fails. Upgrade step: none.
