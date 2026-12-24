create table mock_dispatch (
  waybill text primary key,
  plate text not null
);
insert into mock_dispatch(waybill,plate) values
  ('YD0123','粤B12345'), ('123','粤B12345'), ('820603','粤B23856'),
  ('820605','粤B26789'), ('820606','粤B35268'), ('820607','粤B82936'),
  ('820608','粤B56238'), ('820609','粤B32865'), ('820610','粤B52368');

alter table claims add column extra_receipts uuid[] not null default '{}'
  check (cardinality(extra_receipts) <= 2);
