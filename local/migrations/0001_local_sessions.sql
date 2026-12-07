create table local_reimbursement_users (
  subject text primary key check (subject like 'user:%'),
  username text not null unique,
  display_name text not null,
  password_salt text not null,
  password_hash text not null,
  role text not null check (role in ('driver', 'finance'))
);

create table local_reimbursement_sessions (
  token_hash text primary key,
  subject text not null references local_reimbursement_users(subject) on delete cascade,
  expires_at timestamptz not null
);

create index local_reimbursement_sessions_expires_at on local_reimbursement_sessions(expires_at);
