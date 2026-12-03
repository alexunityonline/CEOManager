-- Closed briefing cards stay closed until the item changes.
--
-- Each briefing card records a fingerprint of the item it was made from
-- (for example the due date and status of an overdue task). When Alex
-- completes or archives the card and the item is still reported, the
-- next run only makes a new card if the fingerprint has changed, or if
-- the item had dropped out of a run in between and come back.

alter table public.tasks add column source_state text;

-- Finds the latest card for an item, open or closed.
create index tasks_source_key_idx
  on public.tasks (owner_id, source_key, created_at desc)
  where source_key is not null;
