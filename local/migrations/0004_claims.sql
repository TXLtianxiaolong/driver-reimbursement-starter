create table claims (
 id uuid primary key,
 owner text not null references local_users(subject),
 kind text not null check(kind in ('高速费','停车费','油费','电费')),
 cents integer not null check(cents>0),
 day date not null,
 plate text not null,
 waybill text not null,
 receipt uuid not null references local_attachments(id),
 status text not null default 'pending' check(status in ('pending','rejected','approved','paid')),
 version integer not null default 1,
 updated timestamptz not null default now()
);
create index claims_match on claims(owner,day,kind,cents,waybill);
create index claims_receipt on claims(receipt);
create table claim_events (
 claim uuid not null references claims(id),
 version integer not null,
 actor text not null references local_users(subject),
 action text not null,
 reason text not null default '',
 snapshot jsonb not null,
 happened timestamptz not null default now(),
 seen boolean not null default false,
 primary key(claim,version)
);
