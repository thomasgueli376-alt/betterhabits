create table if not exists public.financial_backups (
  user_id uuid primary key references auth.users(id) on delete cascade,
  refresh_token_encrypted text,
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

alter table public.financial_backups enable row level security;
revoke all on public.financial_backups from anon, authenticated;
grant all on public.financial_backups to service_role;

create table if not exists public.financial_backup_oauth_states (
  state_hash text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  code_verifier text not null,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

alter table public.financial_backup_oauth_states enable row level security;
revoke all on public.financial_backup_oauth_states from anon, authenticated;
grant all on public.financial_backup_oauth_states to service_role;

create or replace function public.claim_financial_backup(p_user_id uuid, p_lease_token uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.financial_backups
     set lease_token = p_lease_token,
         lease_until = now() + interval '4 minutes'
   where user_id = p_user_id
     and (lease_until is null or lease_until < now());
  return found;
end;
$$;

revoke all on function public.claim_financial_backup(uuid, uuid) from public, anon, authenticated;
grant execute on function public.claim_financial_backup(uuid, uuid) to service_role;
