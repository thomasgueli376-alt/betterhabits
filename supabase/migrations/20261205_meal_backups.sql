create table if not exists public.meal_backups (
  user_id uuid primary key references auth.users(id) on delete cascade,
  spreadsheet_id text,
  sheet_id bigint,
  sheet_title text,
  weekly_enabled boolean not null default false,
  last_success_at timestamptz,
  last_imported_count integer not null default 0,
  last_status text,
  lease_token uuid,
  lease_until timestamptz,
  updated_at timestamptz not null default now()
);

alter table public.meal_backups enable row level security;
revoke all on public.meal_backups from anon, authenticated;
grant all on public.meal_backups to service_role;

create or replace function public.claim_meal_backup(p_user_id uuid, p_lease_token uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.meal_backups
     set lease_token = p_lease_token,
         lease_until = now() + interval '4 minutes'
   where user_id = p_user_id
     and (lease_until is null or lease_until < now());
  return found;
end;
$$;

revoke all on function public.claim_meal_backup(uuid, uuid) from public, anon, authenticated;
grant execute on function public.claim_meal_backup(uuid, uuid) to service_role;
