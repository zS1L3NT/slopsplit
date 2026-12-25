-- Transfers become settlements, and one settlement can cover many records.
-- `removal_requested_at` is set while someone other than the person who paid (`from_id`) wants
-- the settlement gone. `removal_requested_by` is NULL when the app didn't say who asked.
CREATE TABLE settlements (
    id TEXT PRIMARY KEY,
    ledger_id TEXT NOT NULL REFERENCES ledgers (id) ON DELETE CASCADE,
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
    removal_requested_at INTEGER,
    removal_requested_by TEXT REFERENCES people (id) ON DELETE SET NULL,
    created_at INTEGER NOT NULL,
    CHECK (from_id != to_id)
);

CREATE INDEX settlements_ledger_id ON settlements (ledger_id);
CREATE INDEX settlements_from_id ON settlements (from_id);
CREATE INDEX settlements_to_id ON settlements (to_id);
CREATE INDEX settlements_image_id ON settlements (image_id);
CREATE INDEX settlements_removal_requested_by ON settlements (removal_requested_by);

-- How much of a settlement goes to each record, in the ledger's currency. Negative when the record
-- is owed the other way and was taken off the total. A settlement's rows add up to its amount.
-- Deleting a record keeps its settlements, because that money still moved.
CREATE TABLE settlement_records (
    settlement_id TEXT NOT NULL REFERENCES settlements (id) ON DELETE CASCADE,
    record_id TEXT NOT NULL REFERENCES records (id) ON DELETE CASCADE,
    amount INTEGER NOT NULL CHECK (amount != 0),
    PRIMARY KEY (settlement_id, record_id)
);

CREATE INDEX settlement_records_record_id ON settlement_records (record_id);

INSERT INTO settlements (
    id, ledger_id, title, icon, amount, currency, rate, date, time, from_id, to_id, image_id, created_at
)
SELECT
    id, ledger_id, CASE title WHEN 'Transfer' THEN 'Settlement' ELSE title END, icon,
    amount, currency, rate, date, time, from_id, to_id, image_id, created_at
FROM transfers;

-- The same sum as `convert` in shared/money.ts: these currencies have no decimals, the rest have two
INSERT INTO settlement_records (settlement_id, record_id, amount)
SELECT id, record_id, converted FROM (
    SELECT
        transfers.id,
        transfers.record_id,
        CAST(round(
            transfers.amount * transfers.rate
            * CASE WHEN ledgers.currency IN ('KRW', 'JPY', 'IDR', 'TWD', 'VND') THEN 1.0 ELSE 100.0 END
            / CASE WHEN transfers.currency IN ('KRW', 'JPY', 'IDR', 'TWD', 'VND') THEN 1.0 ELSE 100.0 END
        ) AS INTEGER) AS converted
    FROM transfers
    JOIN ledgers ON ledgers.id = transfers.ledger_id
    WHERE transfers.record_id IS NOT NULL
)
WHERE converted != 0;

DROP TABLE transfers;

-- Phones poll by version, so this makes them load the new shape
UPDATE ledgers SET version = version + 1;
