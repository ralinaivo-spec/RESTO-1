-- RESTO-1 — installation du cloud (à exécuter une seule fois dans Supabase > SQL Editor > New query > Run)
-- Toutes les données de l'application sont stockées dans la table "records".
-- Une modification plus ancienne n'écrase jamais une modification plus récente.

create sequence if not exists public.records_rev_seq;

create table if not exists public.records (
  tbl        text        not null,
  id         text        not null,
  data       jsonb       not null,
  updated_at timestamptz not null,
  device     text,
  rev        bigint      not null default nextval('public.records_rev_seq'),
  primary key (tbl, id)
);
create index if not exists records_rev_idx on public.records (rev);

create or replace function public.records_keep_latest()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.updated_at < old.updated_at then
    return null; -- la version déjà dans le cloud est plus récente : on la garde
  end if;
  new.rev := nextval('public.records_rev_seq');
  return new;
end $$;

drop trigger if exists records_keep_latest on public.records;
create trigger records_keep_latest before update on public.records
  for each row execute function public.records_keep_latest();

-- Sauvegardes complètes conservées dans le cloud.
create table if not exists public.backups (
  id         uuid        primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  label      text,
  device     text,
  data       jsonb       not null
);

-- Comptes autorisés : seuls les comptes listés ici (le compte du restaurant) accèdent aux données.
-- Même si quelqu'un créait un compte sur ce projet, il ne verrait rien.
create table if not exists public.members (
  user_id    uuid        primary key references auth.users(id) on delete cascade,
  label      text,
  created_at timestamptz not null default now()
);
alter table public.members enable row level security;
drop policy if exists "members_self" on public.members;
create policy "members_self" on public.members for select to authenticated using (user_id = (select auth.uid()));

create or replace function public.is_member()
returns boolean language sql stable security invoker set search_path = '' as $$
  select exists (select 1 from public.members m where m.user_id = (select auth.uid()));
$$;
revoke all on function public.is_member() from public, anon;
grant execute on function public.is_member() to authenticated;

-- Sécurité : seuls les appareils connectés avec un compte autorisé ont accès.
alter table public.records enable row level security;
alter table public.backups enable row level security;

drop policy if exists "records_company" on public.records;
create policy "records_company" on public.records for all to authenticated using ((select public.is_member())) with check ((select public.is_member()));

drop policy if exists "backups_company" on public.backups;
create policy "backups_company" on public.backups for all to authenticated using ((select public.is_member())) with check ((select public.is_member()));

-- Droits d'accès pour les appareils connectés (nécessaire sur les projets récents).
grant usage on schema public to authenticated;
grant select, insert, update, delete on public.records to authenticated;
grant select, insert, update, delete on public.backups to authenticated;
grant select on public.members to authenticated;
grant usage, select on sequence public.records_rev_seq to authenticated;
revoke all on public.records, public.backups, public.members from anon;
