-- Whether the person who received a settlement (`to_id`) says that it arrived. It counts unless it's
-- 'disputed'. Settlements from before this start as unconfirmed, so their receivers are asked too.
ALTER TABLE settlements ADD COLUMN receipt TEXT NOT NULL DEFAULT 'unconfirmed'
    CHECK (receipt IN ('unconfirmed', 'confirmed', 'disputed'));

-- Phones poll by version, so this makes them load the new shape
UPDATE ledgers SET version = version + 1;
