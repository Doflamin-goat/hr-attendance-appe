-- Optional People profile information. Apply manually before editing these fields.
begin;
alter table public.employees
  add column if not exists job_title text,
  add column if not exists birth_date date,
  add column if not exists phone text,
  add column if not exists email text,
  add column if not exists address text,
  add column if not exists employment_type text;
-- Existing scoped employee RLS (HR/Admin read, HR write) also protects these columns.
commit;
