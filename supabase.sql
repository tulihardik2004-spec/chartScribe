-- ChartCadet access codes — run this once in Supabase → SQL Editor → New query → Run.
-- Safe to run again: it only creates what is missing.

create table if not exists codes (
  code text primary key,
  label text,
  expires_on date,
  monthly_limit int default 130,
  used int default 0,
  used_period text,
  active boolean default true
);

create table if not exists devices (
  code text not null,
  device_id text not null,
  first_seen timestamptz default now(),
  last_seen timestamptz default now(),
  primary key (code, device_id)
);

create table if not exists notes (
  id text primary key,
  code text not null,
  created_at timestamptz default now(),
  title text,
  preview text,
  sections jsonb,
  guide jsonb,
  meta jsonb,
  tokens_in int,
  tokens_out int,
  ip text,
  device_id text
);

create index if not exists notes_code_created_idx on notes (code, created_at desc);

create table if not exists daily (
  day text primary key,
  notes int default 0
);

-- Your own test code. Change the code and label if you like.
-- The label is what prints on the PDF and print header as "For <label>".
insert into codes (code, label, expires_on, monthly_limit)
values ('CADET-TEST-0001', 'Andrei', '2027-01-31', 130)
on conflict (code) do update
  set label = excluded.label;

-- Handy checks after running:
-- select * from codes;
-- select * from devices;
-- select id, code, title, created_at, tokens_in, tokens_out from notes order by created_at desc;
