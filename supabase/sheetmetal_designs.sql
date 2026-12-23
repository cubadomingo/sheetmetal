-- Optional online saving for Sheet Metal Designer. Run this in your own Supabase project, turn on the
-- Google provider, add your site's address to Auth > URL Configuration > Redirect URLs, and set
-- VITE_SUPABASE_URL + VITE_SUPABASE_PUBLISHABLE_KEY (and optionally VITE_GOOGLE_DOMAIN) when you build.
-- Every signed-in account can use every design, so limit who can sign up (for example with a
-- before-user-created auth hook that only accepts your team's email domain).

create table sheetmetal_designs (
  id          text primary key check (length(id) between 1 and 64),
  name        text not null,
  job         text not null default '',
  data        jsonb not null,
  created_by  uuid references auth.users(id) on delete set null default auth.uid(),
  updated_by  uuid references auth.users(id) on delete set null default auth.uid(),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index sheetmetal_designs_updated_idx on sheetmetal_designs (updated_at desc);

create function sheetmetal_designs_stamp() returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  new.updated_by := auth.uid();
  new.created_by := old.created_by;
  new.created_at := old.created_at;
  return new;
end $$;
create trigger sheetmetal_designs_stamp before update on sheetmetal_designs for each row execute function sheetmetal_designs_stamp();

alter table sheetmetal_designs enable row level security;
revoke all on sheetmetal_designs from anon;
grant select, insert, update, delete on sheetmetal_designs to authenticated;
create policy sheetmetal_designs_team on sheetmetal_designs for all to authenticated using (true) with check (true);

-- Projects: a job (name, address, notes) holding any number of designs.
create table sheetmetal_projects (
  id          text primary key check (length(id) between 1 and 64),
  name        text not null,
  address     text not null default '',
  data        jsonb not null,
  created_by  uuid references auth.users(id) on delete set null default auth.uid(),
  updated_by  uuid references auth.users(id) on delete set null default auth.uid(),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create trigger sheetmetal_projects_stamp before update on sheetmetal_projects for each row execute function sheetmetal_designs_stamp();
alter table sheetmetal_projects enable row level security;
revoke all on sheetmetal_projects from anon;
grant select, insert, update, delete on sheetmetal_projects to authenticated;
create policy sheetmetal_projects_team on sheetmetal_projects for all to authenticated using (true) with check (true);

alter table sheetmetal_designs add column project_id text;
create index sheetmetal_designs_project_idx on sheetmetal_designs (project_id);
