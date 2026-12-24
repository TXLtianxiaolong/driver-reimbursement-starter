create table claims (
  id uuid primary key,
  owner_subject text not null references local_users(subject),
  request_key uuid not null,
  digest text not null,
  source_id uuid references claims(id),
  claimant text not null check (btrim(claimant) <> ''),
  category text not null check (category in ('高速费','停车费','油费/电费','维修费','住宿费','餐费','其他费用')),
  cents bigint not null check (cents > 0),
  spent date not null,
  plate text not null,
  waybill text,
  purpose text not null,
  missing text,
  status text not null default 'pending' check (status in ('pending','approved','paid','rejected')),
  created_at timestamptz not null default now(),
  unique(owner_subject,request_key),
  check (category <> '其他费用' or btrim(purpose) <> ''),
  check (missing is null or btrim(missing) <> '')
);
create unique index claims_active_bill on claims(owner_subject,waybill,spent,category,cents)
  where waybill is not null and status <> 'rejected';
create index claims_queue on claims(status,created_at desc);
create index claims_history on claims(owner_subject,created_at desc);

create table claim_attachments (
  claim_id uuid references claims(id),
  file_id uuid not null references local_attachments(id),
  position integer not null,
  primary key(claim_id,file_id),
  unique(claim_id,position)
);

create table claim_events (
  claim_id uuid references claims(id),
  actor text not null references local_users(subject),
  previous text,
  status text not null check (status in ('pending','approved','paid','rejected')),
  reason text not null default '',
  created_at timestamptz not null default clock_timestamp(),
  primary key(claim_id,status),
  check (status <> 'rejected' or btrim(reason) <> '')
);
