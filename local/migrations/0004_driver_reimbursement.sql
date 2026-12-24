create table reimbursements (
  id uuid primary key default gen_random_uuid(),
  number text not null unique check (length(number) between 6 and 32),
  driver_subject text not null references local_users(subject),
  plate_number text not null check (length(plate_number) between 1 and 32),
  shipment_number text check (
    shipment_number is null or length(shipment_number) between 1 and 64
  ),
  no_shipment boolean not null,
  expense_type text not null check (expense_type in ('高速费', '停车费', '油费', '电费')),
  amount numeric(18, 2) not null check (amount > 0),
  expense_date date not null,
  receipt_number text check (receipt_number is null or length(receipt_number) <= 128),
  payment_method text not null check (length(payment_method) between 1 and 32),
  payee_name text not null check (length(payee_name) between 1 and 80),
  payee_account text not null check (length(payee_account) between 1 and 128),
  status text not null default 'pending_review' check (
    status in ('pending_review', 'rejected', 'pending_payment', 'paid')
  ),
  version integer not null default 1 check (version >= 1),
  submitted_at timestamptz not null default now(),
  reviewed_at timestamptz,
  approved_at timestamptz,
  paid_at timestamptz,
  payment_marked_at timestamptz,
  payment_actor_subject text references local_users(subject),
  payment_reference text check (payment_reference is null or length(payment_reference) <= 128),
  rejection_reason text check (
    rejection_reason is null or length(btrim(rejection_reason)) between 1 and 1000
  ),
  check (
    (no_shipment and shipment_number is null) or
    (not no_shipment and shipment_number is not null and btrim(shipment_number) <> '')
  )
);

create index reimbursements_driver_list
  on reimbursements(driver_subject, status, submitted_at desc, number);
create index reimbursements_finance_list
  on reimbursements(status, expense_date, expense_type, driver_subject, number);
create index reimbursements_pending_payment_order
  on reimbursements(approved_at, number) where status = 'pending_payment';
create index reimbursements_duplicate_lookup
  on reimbursements(driver_subject, expense_type, expense_date, amount)
  where status in ('pending_review', 'pending_payment', 'paid');

create table reimbursement_attachments (
  reimbursement_id uuid not null references reimbursements(id) on delete cascade,
  attachment_id uuid not null references local_attachments(id),
  created_at timestamptz not null default now(),
  primary key (reimbursement_id, attachment_id)
);

create index reimbursement_attachments_attachment
  on reimbursement_attachments(attachment_id, reimbursement_id);

create table reimbursement_submissions (
  id uuid primary key default gen_random_uuid(),
  driver_subject text not null references local_users(subject),
  submission_id text not null check (length(submission_id) between 1 and 128),
  created_at timestamptz not null default now(),
  unique (driver_subject, submission_id)
);

create table reimbursement_submission_items (
  submission_id uuid not null references reimbursement_submissions(id) on delete cascade,
  reimbursement_id uuid not null unique references reimbursements(id),
  position integer not null check (position >= 0),
  primary key (submission_id, reimbursement_id),
  unique (submission_id, position)
);

create table reimbursement_events (
  id bigint generated always as identity primary key,
  reimbursement_id uuid not null references reimbursements(id) on delete cascade,
  actor_subject text not null references local_users(subject),
  action text not null check (
    action in ('submitted', 'updated', 'resubmitted', 'approved', 'rejected', 'paid')
  ),
  version integer not null check (version >= 1),
  reason text check (reason is null or length(btrim(reason)) between 1 and 1000),
  changes jsonb not null default '{}' check (jsonb_typeof(changes) = 'object'),
  created_at timestamptz not null default now()
);

create index reimbursement_events_reimbursement
  on reimbursement_events(reimbursement_id, id);

create table reimbursement_notifications (
  id bigint generated always as identity primary key,
  reimbursement_id uuid not null references reimbursements(id) on delete cascade,
  recipient_subject text not null references local_users(subject),
  version integer not null check (version >= 1),
  event_type text not null check (event_type in ('approved', 'rejected', 'paid')),
  message text not null check (length(message) between 1 and 1500),
  status text not null default 'pending' check (status in ('pending', 'sent', 'failed')),
  attempt_count integer not null default 0 check (attempt_count >= 0),
  next_attempt_at timestamptz not null default now(),
  last_error text check (last_error is null or length(last_error) <= 500),
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  unique (reimbursement_id, version, event_type)
);

create index reimbursement_notifications_recipient
  on reimbursement_notifications(recipient_subject, sent_at desc, id desc)
  where status = 'sent';
create index reimbursement_notifications_retry
  on reimbursement_notifications(next_attempt_at, id)
  where status in ('pending', 'failed');

create table driver_payment_defaults (
  driver_subject text primary key references local_users(subject),
  payment_method text not null check (length(payment_method) between 1 and 32),
  payee_name text not null check (length(payee_name) between 1 and 80),
  payee_account text not null check (length(payee_account) between 1 and 128),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
