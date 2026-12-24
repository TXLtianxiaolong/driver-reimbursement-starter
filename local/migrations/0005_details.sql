alter table claims add column details jsonb not null default '{}'::jsonb;
