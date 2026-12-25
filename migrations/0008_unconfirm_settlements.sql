-- Asks about the settlements from before receipts too, so they start as unconfirmed after all.
-- They still count, and nobody is notified.
UPDATE settlements SET receipt = 'unconfirmed' WHERE receipt = 'confirmed';

-- Phones poll by version, so this makes them load the change
UPDATE ledgers SET version = version + 1;
