-- Which person in the ledger is behind an MCP connection, as the app asks once per phone.
-- Null until they say, and again if that person is removed. Changes need it to be set.
ALTER TABLE keyring_ledgers ADD COLUMN person_id TEXT REFERENCES people (id) ON DELETE SET NULL;

CREATE INDEX keyring_ledgers_person_id ON keyring_ledgers (person_id);
