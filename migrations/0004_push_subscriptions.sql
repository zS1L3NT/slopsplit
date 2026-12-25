-- One row per ledger that a browser wants notifications for. `person_id` is who uses that
-- browser, so nobody is told about their own changes.
-- A row only counts while `access_key` still matches the ledger's, so changing the password
-- stops notifications too.
CREATE TABLE push_subscriptions (
    endpoint TEXT NOT NULL,
    ledger_id TEXT NOT NULL REFERENCES ledgers (id) ON DELETE CASCADE,
    person_id TEXT NOT NULL REFERENCES people (id) ON DELETE CASCADE,
    p256dh TEXT NOT NULL,
    auth TEXT NOT NULL,
    access_key TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (endpoint, ledger_id)
);

CREATE INDEX push_subscriptions_ledger_id ON push_subscriptions (ledger_id);
CREATE INDEX push_subscriptions_person_id ON push_subscriptions (person_id);

-- The key pair that signs every push, made on first use. Browsers tie a subscription to the
-- public key, so replacing it silently breaks all of them.
CREATE TABLE push_keys (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    public_key TEXT NOT NULL,
    private_key TEXT NOT NULL
);
