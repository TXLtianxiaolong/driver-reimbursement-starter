create table reimbursements (
  id uuid primary key,
  owner_subject text not null references local_users(subject),
  category text not null check (
    category in ('fuel', 'toll', 'maintenance', 'parking', 'lodging', 'other')
  ),
  amount_cents integer not null check (amount_cents between 1 and 100000000),
  expense_date date not null,
  vehicle_plate text not null default '' check (length(vehicle_plate) <= 32),
  route_desc text not null default '' check (length(route_desc) <= 120),
  merchant text not null default '' check (length(merchant) <= 120),
  invoice_no text not null default '' check (length(invoice_no) <= 64),
  notes text not null default '' check (length(notes) <= 500),
  status text not null check (
    status in ('draft', 'submitted', 'approved', 'rejected', 'paid')
  ),
  reject_reason text not null default '' check (length(reject_reason) <= 300),
  reviewer_subject text references local_users(subject),
  submitted_at timestamptz,
  reviewed_at timestamptz,
  paid_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index reimbursements_owner_updated_idx
  on reimbursements(owner_subject, updated_at desc);
create index reimbursements_status_updated_idx
  on reimbursements(status, updated_at desc);
create index reimbursements_invoice_idx
  on reimbursements(invoice_no)
  where invoice_no <> '';

create table reimbursement_attachments (
  reimbursement_id uuid not null references reimbursements(id) on delete cascade,
  attachment_id uuid not null references local_attachments(id) on delete cascade,
  sort_order integer not null default 0,
  primary key (reimbursement_id, attachment_id)
);

create index reimbursement_attachments_attachment_idx
  on reimbursement_attachments(attachment_id);

create table reimbursement_logs (
  id uuid primary key,
  reimbursement_id uuid not null references reimbursements(id) on delete cascade,
  actor_subject text not null references local_users(subject),
  actor_name text not null,
  action text not null check (
    action in ('create_draft', 'submit', 'update', 'withdraw', 'approve', 'reject', 'mark_paid')
  ),
  comment text not null default '' check (length(comment) <= 300),
  created_at timestamptz not null default now()
);

create index reimbursement_logs_reimbursement_idx
  on reimbursement_logs(reimbursement_id, created_at asc);
