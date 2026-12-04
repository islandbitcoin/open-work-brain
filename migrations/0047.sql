-- A requester may delete their own task. It uses the same removal as an admin
-- delete: the listing goes away, new claims stop, and any started work can still
-- be submitted, reviewed and credited. Prepaid funds stay held. For these rows,
-- admin holds the owner who deleted the task and requester is 1.
ALTER TABLE market_removals ADD COLUMN requester INTEGER NOT NULL DEFAULT 0 CHECK(requester IN (0,1));
