create table claims (
 id text primary key, owner text not null references local_users(subject),
 status text not null check(status in ('待审核','审核未通过','待付款','已付款')),
 version int not null, data jsonb not null, modified timestamptz not null default now()
);
create index claims_owner on claims(owner,status);
create table claim_events (
 claim text not null references claims(id), version int not null, actor text not null references local_users(subject),
 action text not null, reason text not null, snapshot jsonb not null,
 request_id uuid not null, created timestamptz not null default now(),
 primary key(claim,version), unique(actor,request_id)
);
create index claim_files on claim_events using gin ((snapshot->'files'));
