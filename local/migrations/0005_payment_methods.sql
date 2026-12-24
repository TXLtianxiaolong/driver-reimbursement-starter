alter table reimbursements
  add constraint reimbursements_payment_method_allowed
  check (payment_method in ('银行', '微信', '支付宝'));

alter table driver_payment_defaults
  add constraint driver_payment_defaults_payment_method_allowed
  check (payment_method in ('银行', '微信', '支付宝'));
