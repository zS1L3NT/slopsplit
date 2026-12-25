-- A browser that gives a ledger's password gets its `access_key` in a cookie. Changing the
-- password replaces the key, which signs everyone else out.
-- Both are NULL only on a ledger made before passwords, and nobody can open that until they're set.
ALTER TABLE ledgers ADD COLUMN password_hash TEXT;
ALTER TABLE ledgers ADD COLUMN access_key TEXT;
