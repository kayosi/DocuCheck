-- Claims (disputes), notifications and the audit log.

create table public.claims (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders (id) on delete restrict,
  buyer_id uuid not null references public.profiles (id) on delete restrict,
  seller_id uuid not null references public.profiles (id) on delete restrict,
  category public.claim_category not null,
  severity public.claim_severity not null default 'standard',
  status public.claim_status not null default 'open',
  description text not null check (char_length(description) between 10 and 4000),
  seller_response text check (char_length(seller_response) <= 4000),
  seller_response_due_at timestamptz not null,
  seller_responded_at timestamptz,
  resolution_note text check (char_length(resolution_note) <= 2000),
  resolved_by uuid references public.profiles (id) on delete restrict,
  resolved_at timestamptz,
  opened_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint claims_serious_categories check (
    category not in ('suspected_fake_report', 'privacy_leak') or severity = 'serious'
  ),
  constraint claims_resolution_recorded check (
    status not in ('upheld', 'rejected') or (resolved_by is not null and resolved_at is not null)
  )
);

create unique index claims_one_open_per_order
  on public.claims (order_id) where status in ('open', 'seller_responded');
create index claims_status_idx on public.claims (status, severity, opened_at);

create function private.guard_claim()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.orders o
    where o.id = new.order_id
      and o.buyer_id = new.buyer_id
      and o.assigned_seller_id = new.seller_id
      and o.status in ('delivered', 'completed')
  ) then
    raise exception 'A claim must concern a delivered order and its buyer and seller'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

create trigger claims_guard
  before insert on public.claims
  for each row execute function private.guard_claim();
create trigger claims_protect
  before update on public.claims
  for each row execute function private.protect_columns(
    'order_id', 'buyer_id', 'seller_id', 'description', 'opened_at'
  );
create trigger claims_set_updated_at
  before update on public.claims
  for each row execute function private.set_updated_at();
create trigger claims_no_delete
  before delete on public.claims
  for each row execute function private.reject_change();

create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete restrict,
  channel public.notification_channel not null,
  kind text not null check (kind ~ '^[a-z0-9_.]{3,80}$'),
  title text not null check (char_length(title) between 1 and 160),
  body text not null check (char_length(body) between 1 and 2000),
  status public.notification_status not null default 'queued',
  -- Stops a retried job from sending the same message twice.
  dedupe_key text not null unique check (char_length(dedupe_key) between 8 and 200),
  scheduled_for timestamptz not null default now(),
  attempts integer not null default 0 check (attempts >= 0),
  last_error text check (char_length(last_error) <= 1000),
  sent_at timestamptz,
  read_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index notifications_user_idx on public.notifications (user_id, created_at desc);
create index notifications_due_idx
  on public.notifications (scheduled_for) where status = 'queued';

create trigger notifications_set_updated_at
  before update on public.notifications
  for each row execute function private.set_updated_at();

create table public.audit_logs (
  id bigint generated always as identity primary key,
  actor_id uuid references public.profiles (id) on delete restrict,
  action text not null check (action ~ '^[a-z_]+(\.[a-z_]+)+$'),
  entity_type text not null check (entity_type ~ '^[a-z_]{2,60}$'),
  entity_id text not null check (char_length(entity_id) between 1 and 100),
  metadata jsonb not null default '{}'::jsonb check (jsonb_typeof(metadata) = 'object'),
  created_at timestamptz not null default now()
);

create index audit_logs_entity_idx on public.audit_logs (entity_type, entity_id, id desc);
create index audit_logs_created_idx on public.audit_logs (created_at desc);

create trigger audit_logs_append_only
  before update or delete on public.audit_logs
  for each row execute function private.reject_change();
create trigger audit_logs_no_truncate
  before truncate on public.audit_logs
  for each statement execute function private.reject_change();
create trigger credit_ledger_no_truncate
  before truncate on public.credit_ledger
  for each statement execute function private.reject_change();
create trigger order_status_history_no_truncate
  before truncate on public.order_status_history
  for each statement execute function private.reject_change();

-- Automatic audit trail for sensitive tables, whichever code path writes them.
-- Argument: the column that identifies the row.
create function private.audit_row()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  old_row jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) end;
  new_row jsonb := to_jsonb(new);
begin
  -- Profiles hold personal data; record only the security-relevant fields.
  if tg_table_name = 'profiles' then
    old_row := jsonb_build_object('role', old_row -> 'role', 'status', old_row -> 'status');
    new_row := jsonb_build_object(
      'id', new_row -> 'id', 'role', new_row -> 'role', 'status', new_row -> 'status');
  end if;

  insert into public.audit_logs (actor_id, action, entity_type, entity_id, metadata)
  values (
    coalesce(nullif(current_setting('app.actor_id', true), '')::uuid, auth.uid()),
    tg_table_name || '.' || lower(tg_op),
    tg_table_name,
    new_row ->> tg_argv[0],
    jsonb_strip_nulls(jsonb_build_object('old', old_row, 'new', new_row))
  );
  return null;
end;
$$;

create trigger profiles_audit
  after update on public.profiles
  for each row
  when (old.role is distinct from new.role or old.status is distinct from new.status)
  execute function private.audit_row('id');
create trigger seller_applications_audit
  after insert or update on public.seller_applications
  for each row execute function private.audit_row('id');
create trigger seller_profiles_audit
  after insert or update on public.seller_profiles
  for each row execute function private.audit_row('user_id');
create trigger service_types_audit
  after insert or update on public.service_types
  for each row execute function private.audit_row('id');
create trigger buyer_prices_audit
  after insert or update on public.buyer_prices
  for each row execute function private.audit_row('id');
create trigger exchange_rates_audit
  after insert on public.exchange_rates
  for each row execute function private.audit_row('id');
create trigger seller_rates_audit
  after insert or update on public.seller_rates
  for each row execute function private.audit_row('id');
create trigger order_charges_audit
  after insert or update on public.order_charges
  for each row execute function private.audit_row('order_id');
create trigger payments_audit
  after insert or update on public.payments
  for each row execute function private.audit_row('id');
create trigger credit_ledger_audit
  after insert on public.credit_ledger
  for each row execute function private.audit_row('id');
create trigger pay_later_accounts_audit
  after insert or update on public.pay_later_accounts
  for each row execute function private.audit_row('buyer_id');
create trigger seller_earnings_audit
  after insert or update on public.seller_earnings
  for each row execute function private.audit_row('id');
create trigger seller_payouts_audit
  after insert on public.seller_payouts
  for each row execute function private.audit_row('id');
create trigger claims_audit
  after insert or update on public.claims
  for each row execute function private.audit_row('id');

-- Creates the first administrator. Run from the Supabase SQL editor only:
--   select private.grant_admin('you@example.com');
create function private.grant_admin(admin_email text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  target uuid;
begin
  select u.id into target from auth.users u
  where lower(u.email) = lower(btrim(admin_email))
    and u.email_confirmed_at is not null;
  if target is null then
    raise exception 'No confirmed user with email %', admin_email;
  end if;
  if exists (select 1 from public.orders o where o.buyer_id = target)
     or exists (select 1 from public.profiles p where p.id = target and p.role = 'seller') then
    raise exception 'Use a separate account for administration';
  end if;
  update public.profiles set role = 'admin' where id = target;
end;
$$;
