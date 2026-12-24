create table reimbursement_claims (
  id uuid primary key,
  owner_subject text not null references local_users(subject),
  expense_type text not null check (expense_type in ('高速费', '停车费', '油费', '电费')),
  amount numeric(12,2) not null check (amount > 0),
  expense_date date not null,
  claimant text not null check (length(claimant) between 1 and 80),
  plate text not null check (length(plate) between 1 and 32),
  waybill text not null check (length(waybill) between 1 and 100),
  attachment_id uuid not null references local_attachments(id),
  status text not null default 'pending' check (status in ('pending', 'rejected', 'approved', 'paid')),
  rejection_reason text,
  version integer not null default 1,
  updated_at timestamptz not null default now(),
  check ((status = 'rejected') = (rejection_reason is not null))
);

create index reimbursement_duplicates on reimbursement_claims
  (owner_subject, expense_type, expense_date, waybill, amount);
create index reimbursement_finance on reimbursement_claims (status, expense_date);
create index reimbursement_attachment on reimbursement_claims (attachment_id);

create table reimbursement_events (
  id uuid primary key default gen_random_uuid(),
  claim_id uuid not null references reimbursement_claims(id),
  actor_subject text not null references local_users(subject),
  status text not null check (status in ('pending', 'rejected', 'approved', 'paid')),
  reason text,
  created_at timestamptz not null default now()
);

create index reimbursement_event_claim on reimbursement_events (claim_id, created_at desc);
