-- `version` goes up on every write to the ledger, so polling can stop at one row when nothing changed.
CREATE TABLE ledgers (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    icon TEXT NOT NULL,
    currency TEXT NOT NULL,
    version INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL
);

CREATE TABLE people (
    id TEXT PRIMARY KEY,
    ledger_id TEXT NOT NULL REFERENCES ledgers (id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    position INTEGER NOT NULL
);

CREATE INDEX people_ledger_id ON people (ledger_id);

-- `data` is a base64 JPEG, because D1 returns blobs as slow arrays of numbers.
CREATE TABLE images (
    id TEXT PRIMARY KEY,
    ledger_id TEXT NOT NULL REFERENCES ledgers (id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    data TEXT NOT NULL
);

CREATE INDEX images_ledger_id ON images (ledger_id);

-- Amounts are integers in the currency's smallest unit (won, cents).
-- `rate` is how much one unit of `currency` is worth in the ledger's currency.
CREATE TABLE records (
    id TEXT PRIMARY KEY,
    ledger_id TEXT NOT NULL REFERENCES ledgers (id) ON DELETE CASCADE,
    type TEXT NOT NULL CHECK (type IN ('expense', 'income')),
    title TEXT NOT NULL,
    icon TEXT NOT NULL,
    amount INTEGER NOT NULL CHECK (amount > 0),
    currency TEXT NOT NULL,
    rate REAL NOT NULL CHECK (rate > 0),
    date TEXT NOT NULL,
    time TEXT,
    payer_id TEXT NOT NULL REFERENCES people (id),
    split_mode TEXT NOT NULL CHECK (split_mode IN ('amount', 'percent', 'shares')),
    image_id TEXT REFERENCES images (id) ON DELETE SET NULL,
    created_at INTEGER NOT NULL
);

CREATE INDEX records_ledger_id ON records (ledger_id);
CREATE INDEX records_payer_id ON records (payer_id);
CREATE INDEX records_image_id ON records (image_id);

-- `value` depends on the record's split mode: smallest currency unit, hundredths of a percent, or shares.
CREATE TABLE record_splits (
    record_id TEXT NOT NULL REFERENCES records (id) ON DELETE CASCADE,
    person_id TEXT NOT NULL REFERENCES people (id),
    value INTEGER NOT NULL CHECK (value > 0),
    PRIMARY KEY (record_id, person_id)
);

CREATE INDEX record_splits_person_id ON record_splits (person_id);

-- Deleting a record keeps its transfers, because that money still moved.
CREATE TABLE transfers (
    id TEXT PRIMARY KEY,
    ledger_id TEXT NOT NULL REFERENCES ledgers (id) ON DELETE CASCADE,
    record_id TEXT REFERENCES records (id) ON DELETE SET NULL,
    title TEXT NOT NULL,
    icon TEXT NOT NULL,
    amount INTEGER NOT NULL CHECK (amount > 0),
    currency TEXT NOT NULL,
    rate REAL NOT NULL CHECK (rate > 0),
    date TEXT NOT NULL,
    time TEXT,
    from_id TEXT NOT NULL REFERENCES people (id),
    to_id TEXT NOT NULL REFERENCES people (id),
    image_id TEXT REFERENCES images (id) ON DELETE SET NULL,
    created_at INTEGER NOT NULL,
    CHECK (from_id != to_id)
);

CREATE INDEX transfers_ledger_id ON transfers (ledger_id);
CREATE INDEX transfers_record_id ON transfers (record_id);
CREATE INDEX transfers_from_id ON transfers (from_id);
CREATE INDEX transfers_to_id ON transfers (to_id);
CREATE INDEX transfers_image_id ON transfers (image_id);
