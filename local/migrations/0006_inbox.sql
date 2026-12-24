-- A financial event is the durable work item. Only delivered events enter the inbox.
create table claim_inbox (
  claim uuid not null,
  version integer not null,
  delivered timestamptz not null default clock_timestamp(),
  primary key (claim, version),
  foreign key (claim, version) references claim_events(claim, version)
);
insert into claim_inbox (claim,version,delivered)
select claim,version,happened from claim_events where action in ('approve','reject','pay');
alter table claim_events add column payout_ref text;
