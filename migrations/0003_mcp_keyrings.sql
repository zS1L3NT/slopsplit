-- Claude and other MCP clients connect to /api/mcp through OAuth, with no account. Each connection
-- starts as an empty keyring of ledgers, and the add_ledger tool adds to it with a ledger's password.
-- A keyring is named by the SHA-256 of its access token, so tokens are never stored.
-- A row only counts while `access_key` still matches the ledger's, so changing the password
-- signs connections out too.
CREATE TABLE keyring_ledgers (
    keyring_id TEXT NOT NULL,
    ledger_id TEXT NOT NULL REFERENCES ledgers (id) ON DELETE CASCADE,
    access_key TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (keyring_id, ledger_id)
);

CREATE INDEX keyring_ledgers_ledger_id ON keyring_ledgers (ledger_id);

-- OAuth codes waiting to be swapped for a token. Clients aren't stored, since connecting
-- alone grants nothing.
CREATE TABLE oauth_codes (
    id TEXT PRIMARY KEY,
    code_challenge TEXT NOT NULL,
    redirect_uri TEXT NOT NULL,
    expires_at INTEGER NOT NULL
);
