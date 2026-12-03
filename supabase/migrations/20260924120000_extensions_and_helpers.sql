-- Extensions and shared helpers.

-- pgvector for phase 2 (second brain search). Enabled now so nothing
-- needs a platform change later. No vector columns are added yet
-- because the embedding size depends on the model chosen then.
create extension if not exists vector with schema extensions;

-- Keeps updated_at current on any table that has one.
create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

revoke execute on function public.set_updated_at() from public, anon, authenticated;
