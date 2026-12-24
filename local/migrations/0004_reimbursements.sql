create table reimbursements (
  id uuid primary key,
  driver_subject text not null references local_users(subject),
  expense_type text not null check (expense_type in ('highway', 'parking', 'fuel', 'electricity')),
  amount numeric(12, 2) not null check (amount > 0),
  expense_date date not null,
  reimburser_name text not null check (length(reimburser_name) between 1 and 50),
  plate_number text not null check (length(plate_number) between 1 and 20),
  waybill_number text not null check (length(waybill_number) between 1 and 50),
  receipt_attachment_id uuid not null references local_attachments(id),
  status text not null default 'pending_review'
    check (status in ('pending_review', 'rejected', 'approved', 'paid')),
  rejection_reason text,
  version integer not null default 1 check (version > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  submitted_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by text references local_users(subject),
  paid_at timestamptz,
  paid_by text references local_users(subject),
  check (status <> 'rejected' or (rejection_reason is not null and length(rejection_reason) > 0)),
  check (status in ('pending_review', 'rejected') or rejection_reason is null)
);

create index reimbursements_driver_created_idx on reimbursements (driver_subject, created_at desc);
create index reimbursements_status_date_idx on reimbursements (status, expense_date);
create index reimbursements_duplicate_idx
  on reimbursements (driver_subject, expense_type, expense_date, waybill_number, amount);

create table reimbursement_events (
  id bigserial primary key,
  reimbursement_id uuid not null references reimbursements(id) on delete cascade,
  action text not null
    check (action in ('submitted', 'edited', 'resubmitted', 'approved', 'rejected', 'paid')),
  actor_subject text not null references local_users(subject),
  reason text,
  created_at timestamptz not null default now()
);

create index reimbursement_events_record_idx on reimbursement_events (reimbursement_id, id);

create table reimbursement_notifications (
  id uuid primary key,
  recipient_subject text not null references local_users(subject) on delete cascade,
  reimbursement_id uuid not null references reimbursements(id) on delete cascade,
  kind text not null check (kind in ('approved', 'rejected', 'paid')),
  message text not null check (length(message) between 1 and 1000),
  read_at timestamptz,
  created_at timestamptz not null default now()
);

create index reimbursement_notifications_recipient_idx
  on reimbursement_notifications (recipient_subject, created_at desc);
