alter table claims add column invoice_no text not null default '';
alter table claims add column payment_no text not null default '';

create table receipt_checks (
 receipt uuid primary key references local_attachments(id),
 digest text not null,
 invoice_no text not null,
 payment_no text not null,
 features jsonb not null
);
create index receipt_checks_digest on receipt_checks(digest);
create table receipt_similarities (
 first_id uuid references receipt_checks(receipt),
 second_id uuid references receipt_checks(receipt),
 reason text not null,
 primary key (first_id, second_id),
 check (first_id < second_id)
);
create index receipt_similarities_second on receipt_similarities(second_id);
