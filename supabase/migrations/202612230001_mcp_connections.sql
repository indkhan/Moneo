create table public.mcp_clients (
  id text primary key check (id ~ '^moneo-[0-9a-f-]{36}$'),
  name text not null check (char_length(name) between 1 and 80),
  redirect_uris text[] not null check (cardinality(redirect_uris) between 1 and 10),
  created_at timestamptz not null default now()
);

create table public.mcp_connections (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  kind text not null check (kind in ('token','oauth')),
  access text not null check (access in ('read','suggest','write')),
  client_id text check (char_length(client_id) between 1 and 500),
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz,
  check ((kind = 'oauth') = (client_id is not null)),
  unique (id, workspace_id)
);
create index mcp_connections_workspace on public.mcp_connections(workspace_id, created_at desc);

create table public.mcp_tokens (
  hash text primary key check (hash ~ '^[0-9a-f]{64}$'),
  connection_id uuid not null references public.mcp_connections(id) on delete cascade,
  kind text not null check (kind in ('personal','access','refresh')),
  resource text check (char_length(resource) between 1 and 300),
  expires_at timestamptz,
  used_at timestamptz,
  created_at timestamptz not null default now(),
  check (kind = 'personal' or (expires_at is not null and resource is not null))
);
create index mcp_tokens_connection on public.mcp_tokens(connection_id);

create table public.mcp_codes (
  hash text primary key check (hash ~ '^[0-9a-f]{64}$'),
  connection_id uuid not null references public.mcp_connections(id) on delete cascade,
  client_id text not null check (char_length(client_id) between 1 and 500),
  redirect_uri text not null check (char_length(redirect_uri) between 1 and 2000),
  code_challenge text not null check (code_challenge ~ '^[A-Za-z0-9_-]{43}$'),
  resource text not null check (char_length(resource) between 1 and 300),
  expires_at timestamptz not null,
  used_at timestamptz
);
create index mcp_codes_connection on public.mcp_codes(connection_id);

create table public.mcp_activity (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  connection_id uuid not null,
  request_key text not null check (char_length(request_key) between 1 and 200),
  input_hash text not null check (input_hash ~ '^[0-9a-f]{64}$'),
  tool text not null check (tool ~ '^[a-z_]{1,64}$'),
  status text not null check (status in ('running','done','failed','suggested','undone')),
  summary text not null check (char_length(summary) between 1 and 300),
  href text check (char_length(href) <= 500),
  outcome jsonb,
  undo jsonb,
  proposal_id uuid references public.agent_proposals(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (connection_id, workspace_id) references public.mcp_connections(id, workspace_id) on delete cascade,
  unique (connection_id, request_key)
);
create index mcp_activity_workspace on public.mcp_activity(workspace_id, created_at desc);
create index mcp_activity_proposal on public.mcp_activity(proposal_id) where proposal_id is not null;

alter table public.mcp_clients enable row level security;
alter table public.mcp_connections enable row level security;
alter table public.mcp_tokens enable row level security;
alter table public.mcp_codes enable row level security;
alter table public.mcp_activity enable row level security;

create policy own_mcp_connections on public.mcp_connections for select to authenticated using (public.owns_workspace(workspace_id));
create policy own_mcp_activity on public.mcp_activity for select to authenticated using (public.owns_workspace(workspace_id));

revoke all on public.mcp_clients, public.mcp_connections, public.mcp_tokens, public.mcp_codes, public.mcp_activity from public, anon, authenticated;
grant select on public.mcp_connections, public.mcp_activity to authenticated;
grant all on public.mcp_clients, public.mcp_connections, public.mcp_tokens, public.mcp_codes, public.mcp_activity to service_role;

alter table public.agent_proposals drop constraint agent_proposals_kind_check;
alter table public.agent_proposals add constraint agent_proposals_kind_check check (kind in ('categorize','recurring','budget','finding','iou_create','iou_settle','transaction_create','balance_set','recurring_edit','scalable_order','scalable_cancel','own_transfer','cash_withdrawal','organize_answer','shared_split','mcp_action'));
