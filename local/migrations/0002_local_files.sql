create table local_receipt_attachments (
  id uuid primary key,
  owner_subject text not null references local_reimbursement_users(subject),
  filename text not null check (length(filename) between 1 and 160),
  content_type text not null check (content_type in ('image/jpeg', 'image/png', 'image/webp')),
  size integer not null check (size between 1 and 10485760),
  created_at timestamptz not null default now()
);
