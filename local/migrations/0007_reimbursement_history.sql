-- The payment row holds the actual instant, even when the old driver serialized
-- a different year into the event's JSON.
update reimbursement_events e
   set changes = jsonb_set(e.changes, '{paidAt}', to_jsonb(
     to_char(r.paid_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')))
  from reimbursements r
 where r.id = e.reimbursement_id and e.action = 'paid' and r.paid_at is not null
   and e.changes->>'paidAt' is distinct from
     to_char(r.paid_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');

-- Only replace the reason suffix, never the business number or amount.
update reimbursement_notifications n
   set message = left(n.message, length(n.message) - length(e.reason))
                 || replace(e.reason, r.payee_account, '*')
  from reimbursements r join reimbursement_events e on e.reimbursement_id = r.id
 where n.reimbursement_id = r.id and n.version = e.version
   and n.event_type = 'rejected' and e.action = 'rejected'
   and right(n.message, length(e.reason)) = e.reason
   and strpos(e.reason, r.payee_account) > 0;
