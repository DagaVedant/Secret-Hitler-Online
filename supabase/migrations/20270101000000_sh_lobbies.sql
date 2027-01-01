create table public.sh_lobbies (
  code text primary key,
  data jsonb not null,
  version integer not null default 0,
  updated_at timestamptz not null default now()
);

-- No policies: only the edge function (service role) can read or write, so roles stay secret.
alter table public.sh_lobbies enable row level security;
