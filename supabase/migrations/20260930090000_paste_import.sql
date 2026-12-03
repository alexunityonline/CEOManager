-- Paste import for the Inbox.
--
-- Interim route for the Morning briefing until Microsoft Graph is
-- approved: Alex pastes briefing text, each line becomes an Inbox card.
-- Pasted text is only ever stored as card text. Nothing reads it as
-- instructions.
--
-- * source 'paste' marks a pasted card. It may carry the briefing it was
--   pasted from, or none for a manual paste.
-- * tags hold the heading a line sat under in the paste.
-- * similar_task_id flags a card that looked like an open card when it
--   was made. The card is always created. The flag never blocks.
-- * Each import is logged as a 'paste_import' signal, and its cards link
--   to it through signal_id, so the second brain keeps the history.

alter table public.tasks drop constraint tasks_source_check;
alter table public.tasks
  add constraint tasks_source_check
  check (source in ('web', 'voice', 'teams', 'mobile', 'briefing', 'paste'));

alter table public.tasks drop constraint tasks_briefing_has_source;
alter table public.tasks
  add constraint tasks_briefing_has_source
  check (case source
           when 'briefing' then briefing is not null
           when 'paste' then true
           else briefing is null
         end);

alter table public.tasks
  add column tags text[] not null default '{}' check (cardinality(tags) <= 5),
  add column similar_task_id uuid references public.tasks (id) on delete set null;

-- ---------------------------------------------------------------------
-- import_paste: logs the import as a signal and adds its cards to the
-- bottom of Inbox, in paste order, in one transaction. Card ids come in
-- with the cards so a card can be flagged as similar to an earlier card
-- in the same paste. Returns the signal id.
-- ---------------------------------------------------------------------
create function public.import_paste(p_owner uuid, p_briefing text, p_cards jsonb)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  v_inbox uuid;
  v_base double precision;
  v_count integer;
  v_signal uuid;
begin
  v_count = coalesce(jsonb_array_length(p_cards), 0);
  if v_count = 0 then
    raise exception 'Nothing to import';
  end if;

  select id into v_inbox from public.lists where owner_id = p_owner and key = 'inbox';
  if v_inbox is null then
    raise exception 'Inbox not found';
  end if;

  select coalesce(max(position), 0) into v_base
    from public.tasks
   where list_id = v_inbox and archived_at is null;

  insert into public.signals (source, type, severity, title, payload)
  values (
    'manual',
    'paste_import',
    'info',
    format('Paste import · %s · %s %s', coalesce(p_briefing, 'manual'), v_count, case v_count when 1 then 'card' else 'cards' end),
    jsonb_build_object(
      'briefing', p_briefing,
      'cards', v_count,
      'flagged', (select count(*) from jsonb_array_elements(p_cards) as e (c) where c ->> 'similar_task_id' is not null),
      'tags', (select coalesce(jsonb_agg(distinct c ->> 'tag'), '[]'::jsonb)
                 from jsonb_array_elements(p_cards) as e (c)
                where c ->> 'tag' is not null)
    )
  )
  returning id into v_signal;

  insert into public.tasks (
    id, owner_id, list_id, title, body, tags, client_id, team_member,
    similar_task_id, source, briefing, signal_id, position
  )
  select (c ->> 'id')::uuid,
         p_owner,
         v_inbox,
         c ->> 'title',
         nullif(c ->> 'body', ''),
         case when c ->> 'tag' is null then '{}'::text[] else array[c ->> 'tag'] end,
         (c ->> 'client_id')::uuid,
         c ->> 'team_member',
         (c ->> 'similar_task_id')::uuid,
         'paste',
         p_briefing,
         v_signal,
         v_base + x.n * 1000
    from jsonb_array_elements(p_cards) with ordinality as x (c, n);

  return v_signal;
end;
$$;

revoke execute on function public.import_paste(uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.import_paste(uuid, text, jsonb) to service_role;
