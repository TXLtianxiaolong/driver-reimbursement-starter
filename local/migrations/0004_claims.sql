create table claims (
 id uuid primary key, owner_id text not null references local_users(subject),
 receipt uuid not null references local_attachments(id),
 kind text not null, amount text not null, day text not null, plate text not null, waybill text not null,
 status text not null check(status in ('待审核','审核未通过','待付款','已付款')),
 version integer not null, updated timestamptz not null default now()
);
create index claims_owner on claims(owner_id,day,waybill);
create table claim_events (
 claim uuid references claims(id), version integer, actor text references local_users(subject),
 action text not null, reason text not null, snapshot jsonb not null,
 happened timestamptz default now(), unread boolean not null, primary key(claim,version)
);
