-- Daybook sharing: run this once in the Supabase SQL editor.
-- The same script is built into the app (Settings > Sharing > Set up sharing > Copy setup script).

create table if not exists public.daybook_vaults (
  id text primary key check (char_length(id) between 32 and 64),
  data text not null check (char_length(data) < 8000000),
  version bigint not null default 1,
  updated_at timestamptz not null default now()
);
alter table public.daybook_vaults enable row level security;

create or replace function public.daybook_get(vault_id text)
returns table (data text, version bigint)
language sql security definer set search_path = public as $$
  select v.data, v.version from public.daybook_vaults v where v.id = vault_id;
$$;

create or replace function public.daybook_put(vault_id text, new_data text, expected_version bigint)
returns bigint
language plpgsql security definer set search_path = public as $$
declare result bigint;
begin
  if expected_version = 0 then
    insert into public.daybook_vaults (id, data) values (vault_id, new_data)
    on conflict (id) do nothing returning version into result;
  else
    update public.daybook_vaults set data = new_data, version = version + 1, updated_at = now()
    where id = vault_id and version = expected_version returning version into result;
  end if;
  return coalesce(result, -1);
end;
$$;

grant execute on function public.daybook_get(text) to anon;
grant execute on function public.daybook_put(text, text, bigint) to anon;
