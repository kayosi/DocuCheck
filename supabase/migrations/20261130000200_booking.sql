-- Work pool, booking and deadline recovery.
--
-- Every function that changes an assignment takes its locks in one order:
-- the checker's seller_profiles row, then the order, then anything money
-- related. Keep it in new code.

-- ---------------------------------------------------------------------------
-- Settings and job monitoring
-- ---------------------------------------------------------------------------

-- A single row. Booking starts closed: the administrator opens it deliberately.
create table public.marketplace_settings (
  id boolean primary key default true check (id),
  booking_open boolean not null default false,
  updated_by uuid references public.profiles (id) on delete restrict,
  updated_at timestamptz not null default now()
);
insert into public.marketplace_settings (id) values (true);

-- When each scheduled job last ran, so a stopped scheduler can be noticed.
create table public.job_heartbeats (
  job text primary key check (job ~ '^[a-z_]{3,40}$'),
  ran_at timestamptz not null default now(),
  failures integer not null default 0 check (failures >= 0)
);

alter table public.marketplace_settings enable row level security;
alter table public.job_heartbeats enable row level security;
revoke all on public.marketplace_settings, public.job_heartbeats
  from anon, authenticated, service_role;
grant select on public.marketplace_settings, public.job_heartbeats
  to authenticated, service_role;
create policy marketplace_settings_read on public.marketplace_settings
  for select to authenticated using ((select private.is_admin()));
create policy job_heartbeats_read on public.job_heartbeats
  for select to authenticated using ((select private.is_admin()));

create index order_assignments_missed_idx
  on public.order_assignments (seller_id, upload_due_at)
  where release_reason = 'missed_deadline';
create index orders_upload_due_idx
  on public.orders (upload_due_at) where status = 'assigned';

-- ---------------------------------------------------------------------------
-- Booking rules. Mirrored by src/features/booking/rules.ts; a database test
-- keeps them in step.
-- ---------------------------------------------------------------------------

-- The shortest delivery time a checker may promise.
create function private.min_delivery_minutes()
returns integer language sql immutable set search_path = '' as $$ select 5 $$;

-- How long before the buyer's deadline an upload must be due.
create function private.handover_minutes()
returns integer language sql immutable set search_path = '' as $$ select 5 $$;

create function private.missed_deadline_limit()
returns integer language sql immutable set search_path = '' as $$ select 3 $$;

-- Calendar days are Kenyan days.
create function private.local_day(moment timestamptz)
returns date language sql immutable set search_path = ''
as $$ select (moment at time zone 'Africa/Nairobi')::date $$;

create function private.local_time(moment timestamptz)
returns text language sql immutable set search_path = ''
as $$ select to_char(moment at time zone 'Africa/Nairobi', 'FMDD Mon, HH24:MI') || ' EAT' $$;

create function private.kes_label(cents bigint)
returns text language sql immutable set search_path = ''
as $$ select 'KES ' || to_char(cents / 100.0, 'FM999,999,999,990.00') $$;

create function private.missed_on(p_seller_id uuid, p_day date)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select count(*)::integer from public.order_assignments a
  where a.seller_id = p_seller_id
    and a.release_reason = 'missed_deadline'
    and private.local_day(a.upload_due_at) = p_day;
$$;

-- ---------------------------------------------------------------------------
-- In-app notifications. The one place messages are created, so that email and
-- Telegram delivery can be added here. Never put a buyer price in a message to a
-- checker, or a checker rate in a message to a buyer.
-- ---------------------------------------------------------------------------

create function private.notify(
  p_user_id uuid, p_kind text, p_title text, p_body text, p_dedupe_key text
)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.notifications
    (user_id, channel, kind, title, body, status, sent_at, dedupe_key)
  values (p_user_id, 'in_app', p_kind, left(p_title, 160), left(p_body, 2000),
          'sent', now(), p_dedupe_key)
  on conflict (dedupe_key) do nothing;
$$;

create function private.notify_admins(
  p_kind text, p_title text, p_body text, p_dedupe_key text
)
returns void
language sql
security definer
set search_path = ''
as $$
  select private.notify(p.id, p_kind, p_title, p_body, p_dedupe_key || ':' || p.id)
  from public.profiles p
  where p.role = 'admin' and p.status = 'active';
$$;

-- Tells a checker whenever a job is taken away from them, whatever the cause.
create function private.notify_released_checker()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  reference text;
  title text;
  body text;
begin
  select 'DC-' || o.order_number into reference
  from public.orders o where o.id = new.order_id;

  case new.release_reason
    when 'missed_deadline' then
      title := 'Upload time missed for ' || reference;
      body := 'No report arrived by ' || private.local_time(new.upload_due_at)
        || ', so the job was taken back. Three missed uploads in one day suspend your account.';
    when 'order_cancelled' then
      title := reference || ' was cancelled';
      body := 'Stop work on this order and delete any copy of its document.';
    when 'seller_suspended' then
      title := reference || ' was released';
      body := 'Your account is suspended, so this job was taken back. Delete any copy of its document.';
    else
      title := 'You were released from ' || reference;
      body := 'The administrator released this job. Delete any copy of its document.';
  end case;

  perform private.notify(
    new.seller_id, 'job.released', title, body, 'job-released:' || new.id);
  return null;
end;
$$;

create trigger order_assignments_notify_release
  after update on public.order_assignments
  for each row
  when (old.released_at is null and new.released_at is not null)
  execute function private.notify_released_checker();

-- ---------------------------------------------------------------------------
-- Release
-- ---------------------------------------------------------------------------

-- Takes a job back and returns the order to the pool. The buyer's deadline is
-- never changed. The caller holds the checker lock and the order lock.
create function private.reopen_order(
  p_order_id uuid, p_release public.release_reason, p_reason text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  target public.orders%rowtype;
  released uuid;
begin
  update public.order_assignments
  set released_at = now(), release_reason = p_release
  where order_id = p_order_id and released_at is null
  returning id into released;

  perform set_config('app.status_reason', left(p_reason, 500), true);
  update public.orders
  set status = 'available', assigned_seller_id = null, upload_due_at = null
  where id = p_order_id
  returning * into target;

  if target.buyer_deadline_at > now() then
    perform private.notify(
      target.buyer_id, 'order.reopened',
      'DC-' || target.order_number || ' is waiting for another checker',
      'The previous checker is no longer working on it. Your deadline is unchanged: '
        || private.local_time(target.buyer_deadline_at) || '.',
      'order-reopened:' || coalesce(released::text, p_order_id::text));
  end if;
end;
$$;

-- Suspending a checker, by hand or automatically, takes back their open jobs.
create function private.release_suspended_jobs()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  job record;
begin
  for job in
    select o.id, o.upload_due_at from public.orders o
    where o.assigned_seller_id = new.user_id and o.status = 'assigned'
    order by o.id
    for update
  loop
    -- A job that is already late is still recorded as missed.
    if job.upload_due_at <= now() then
      perform private.reopen_order(job.id, 'missed_deadline', 'Upload deadline missed');
    else
      perform private.reopen_order(job.id, 'seller_suspended', 'Checker suspended');
    end if;
  end loop;
  return null;
end;
$$;

create trigger seller_profiles_release_jobs
  after update on public.seller_profiles
  for each row
  when (old.status is distinct from new.status and new.status = 'suspended')
  execute function private.release_suspended_jobs();

create or replace function public.suspend_seller(p_seller_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  admin_id uuid := private.require_admin();
  reason text := private.require_note(p_reason);
  current_status public.seller_status;
  open_jobs integer;
begin
  select s.status into current_status
  from public.seller_profiles s where s.user_id = p_seller_id for update;
  if not found then
    raise exception 'Checker not found' using errcode = 'DC404';
  end if;
  if current_status = 'suspended' then
    raise exception 'This checker is already suspended' using errcode = 'DC409';
  end if;
  select count(*) into open_jobs from public.orders o
  where o.assigned_seller_id = p_seller_id and o.status = 'assigned';

  update public.seller_profiles
  set status = 'suspended', suspended_at = now(), suspension_reason = reason
  where user_id = p_seller_id;

  perform private.log_decision(
    'seller.suspended', 'seller_profiles', p_seller_id,
    jsonb_build_object('seller_id', p_seller_id, 'note', reason, 'active_jobs', open_jobs));
end;
$$;

-- Checkers no longer read the documents table: a row carries the buyer's file
-- name and id. They go through seller_job_documents, which returns neither.
drop policy documents_read on public.documents;
create policy documents_read on public.documents for select to authenticated
  using (
    (select private.is_admin())
    or (uploaded_by = (select private.active_uid()) and deleted_at is null)
  );

-- ---------------------------------------------------------------------------
-- Eligibility
-- ---------------------------------------------------------------------------

-- Why this checker cannot book anything right now, or null.
create function private.booking_blocker(p_seller_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when not private.is_active_seller(p_seller_id) then 'suspended'
    when not (select s.booking_open from public.marketplace_settings s) then 'booking_closed'
    when (select p.delivery_minutes from public.seller_profiles p
          where p.user_id = p_seller_id) is null then 'no_delivery_time'
    when not exists (
      select 1 from public.seller_rates r
      where r.seller_id = p_seller_id and r.status = 'approved') then 'no_rate'
    when (select count(*) from public.orders o
          where o.assigned_seller_id = p_seller_id and o.status = 'assigned') >= 2
      then 'job_limit'
  end;
$$;

-- The one definition of which orders a checker may take, used both to list the
-- pool and to book. Says nothing about the checker's own state (see above).
create function private.bookable_orders(p_seller_id uuid)
returns table (order_id uuid, rate_id uuid, rate_kes_cents bigint)
language sql
stable
security definer
set search_path = ''
as $$
  select o.id, r.id, r.rate_kes_cents
  from public.orders o
  join public.seller_rates r
    on r.service_type_id = o.service_type_id
   and r.seller_id = p_seller_id
   and r.status = 'approved'
  where o.status = 'available'
    -- Set only by confirmed payment, spent credit or approved pay later.
    and o.access_basis is not null
    and o.buyer_id <> p_seller_id
    and o.buyer_deadline_at >= now() + make_interval(
      mins => private.min_delivery_minutes() + private.handover_minutes())
    -- A job taken back from a checker goes to somebody else.
    and not exists (
      select 1 from public.order_assignments a
      where a.order_id = o.id and a.seller_id = p_seller_id)
    -- A checker must be able to open the file once it is theirs.
    and exists (
      select 1 from public.documents d
      where d.order_id = o.id and d.deleted_at is null and d.scan_status = 'clean')
    and not exists (
      select 1 from public.documents d
      where d.order_id = o.id and d.deleted_at is null and d.scan_status <> 'clean');
$$;

-- ---------------------------------------------------------------------------
-- Checkers
-- ---------------------------------------------------------------------------

create function public.seller_booking_status()
returns table (
  blocker text, active_jobs integer, delivery_minutes integer, missed_today integer
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  caller uuid := auth.uid();
begin
  if private.my_role() is distinct from 'seller' then
    raise exception 'Only a checker can do this' using errcode = 'DC403';
  end if;
  return query
    select
      private.booking_blocker(caller),
      (select count(*)::integer from public.orders o
       where o.assigned_seller_id = caller and o.status = 'assigned'),
      (select s.delivery_minutes from public.seller_profiles s where s.user_id = caller),
      private.missed_on(caller, private.local_day(now()));
end;
$$;

-- The work pool. Only what a checker needs to decide: no buyer, no price, and
-- nothing about the document.
create function public.seller_open_jobs()
returns table (
  order_id uuid,
  order_number bigint,
  service_name text,
  required_reports text[],
  requires_screenshot boolean,
  buyer_deadline_at timestamptz,
  latest_upload_at timestamptz,
  rate_id uuid,
  rate_kes_cents bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  caller uuid := private.require_active_seller();
begin
  if private.booking_blocker(caller) is not null then
    return;
  end if;
  return query
    select
      o.id, o.order_number, s.name, s.required_report_kinds::text[],
      o.requires_screenshot, o.buyer_deadline_at,
      o.buyer_deadline_at - make_interval(mins => private.handover_minutes()),
      b.rate_id, b.rate_kes_cents
    from private.bookable_orders(caller) b
    join public.orders o on o.id = b.order_id
    join public.service_types s on s.id = o.service_type_id
    order by o.buyer_deadline_at, o.order_number
    limit 100;
end;
$$;

-- Assigns an order to the caller. Returns when the upload is due.
create function public.book_order(
  p_order_id uuid, p_rate_id uuid, p_delivery_minutes integer
)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := private.require_active_seller();
  target public.orders%rowtype;
  offer record;
  blocker text;
  due timestamptz;
  assignment uuid;
begin
  -- One booking at a time per checker, and never alongside a suspension.
  perform 1 from public.seller_profiles s where s.user_id = caller for update;
  perform private.require_active_seller();
  -- Pausing booking waits for bookings in progress, and the other way round.
  perform 1 from public.marketplace_settings s for share;

  blocker := private.booking_blocker(caller);
  if blocker is not null then
    raise exception '%', case blocker
      when 'booking_closed' then 'Booking is paused by the administrator'
      when 'no_delivery_time' then 'Set your delivery time before booking'
      when 'no_rate' then 'You need an approved rate before booking'
      when 'job_limit' then 'You already have two active jobs'
      else 'You cannot book jobs at the moment'
    end using errcode = 'DC409';
  end if;
  if p_delivery_minutes is null
     or p_delivery_minutes not between private.min_delivery_minutes() and 10080 then
    raise exception 'Choose when you will upload' using errcode = 'DC422';
  end if;

  -- Concurrent bookings of this order queue here. Whoever arrives second sees it
  -- already assigned.
  select * into target from public.orders o where o.id = p_order_id for update;
  select * into offer from private.bookable_orders(caller) b where b.order_id = p_order_id;
  -- One answer for a missing, taken or ineligible order.
  if offer.order_id is null then
    raise exception 'This job is no longer available to you' using errcode = 'DC409';
  end if;
  perform 1 from public.seller_rates r
  where r.id = offer.rate_id and r.status = 'approved' for share;
  if not found or offer.rate_id is distinct from p_rate_id then
    raise exception 'Your rate for this check has changed. Review the job and confirm again'
      using errcode = 'DC409';
  end if;

  due := now() + make_interval(mins => p_delivery_minutes);
  if due > target.buyer_deadline_at
       - make_interval(mins => private.handover_minutes()) then
    raise exception 'That is too late for this deadline. Choose a shorter time'
      using errcode = 'DC422';
  end if;

  perform set_config('app.status_reason', 'Booked by a checker', true);
  update public.orders
  set status = 'assigned', assigned_seller_id = caller, upload_due_at = due
  where id = p_order_id;
  insert into public.order_assignments
    (order_id, seller_id, agreed_rate_kes_cents, upload_due_at)
  values (p_order_id, caller, offer.rate_kes_cents, due)
  returning id into assignment;

  perform private.notify(
    caller, 'job.booked', 'You booked DC-' || target.order_number,
    'Upload the reports by ' || private.local_time(due) || '. You will earn '
      || private.kes_label(offer.rate_kes_cents) || ' when they are delivered.',
    'job-booked:' || assignment);
  perform private.notify(
    target.buyer_id, 'order.booked',
    'A checker is working on DC-' || target.order_number,
    'Your deadline is ' || private.local_time(target.buyer_deadline_at) || '.',
    'order-booked:' || assignment);

  return due;
end;
$$;

-- The caller's own jobs, including ones taken back. A job that is no longer
-- theirs shows nothing about the order beyond its number and check type.
create function public.seller_jobs(p_order_id uuid default null)
returns table (
  assignment_id uuid,
  order_id uuid,
  order_number bigint,
  service_name text,
  required_reports text[],
  requires_screenshot boolean,
  evidence_note text,
  rate_kes_cents bigint,
  assigned_at timestamptz,
  upload_due_at timestamptz,
  released_at timestamptz,
  release_reason public.release_reason,
  order_status public.order_status,
  buyer_deadline_at timestamptz,
  delivered_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  caller uuid := auth.uid();
  working boolean := private.is_active_seller(auth.uid());
begin
  if private.my_role() is distinct from 'seller' then
    raise exception 'Only a checker can do this' using errcode = 'DC403';
  end if;
  return query
    select
      a.id, o.id, o.order_number, s.name, s.required_report_kinds::text[],
      o.requires_screenshot,
      case when a.released_at is null and working
             and o.status in ('assigned', 'delivered')
           then o.evidence_note end,
      a.agreed_rate_kes_cents, a.assigned_at, a.upload_due_at, a.released_at,
      a.release_reason,
      case when a.released_at is null then o.status end,
      case when a.released_at is null then o.buyer_deadline_at end,
      case when a.released_at is null then o.delivered_at end
    from public.order_assignments a
    join public.orders o on o.id = a.order_id
    join public.service_types s on s.id = o.service_type_id
    where a.seller_id = caller
      and (p_order_id is null or a.order_id = p_order_id)
    order by
      (a.released_at is null and o.status = 'assigned') desc,
      case when a.released_at is null and o.status = 'assigned' then a.upload_due_at end,
      a.assigned_at desc
    limit 50;
end;
$$;

-- ---------------------------------------------------------------------------
-- Deadlines. Called by the application server on a schedule, one order per
-- transaction, so that one failure does not hold back the others.
-- ---------------------------------------------------------------------------

create function public.due_deadlines(p_limit integer default 100)
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select o.id from public.orders o
  where (o.status = 'assigned' and o.upload_due_at <= now())
     or (
       o.status = 'available' and o.buyer_deadline_at <= now()
       -- Waits for the administrator, so that no money goes uncredited.
       and not exists (
         select 1 from public.payments p
         where p.order_id = o.id and p.status = 'pending')
     )
  order by case when o.status = 'assigned' then o.upload_due_at
                else o.buyer_deadline_at end, o.id
  limit least(greatest(coalesce(p_limit, 100), 1), 500);
$$;

-- Applies whatever deadline has passed on one order. Safe to repeat. Returns
-- 'nothing', 'reopened', 'cancelled', 'missed_cancelled' or 'changed', with
-- '+suspended' appended when the checker was suspended.
create function public.process_order_deadline(p_order_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  seller uuid;
  target public.orders%rowtype;
  missed_due timestamptz;
  misses integer;
  waiting boolean;
  outcome text := 'nothing';
  suspended boolean := false;
  credited bigint;
  checker_name text;
begin
  select o.assigned_seller_id into seller from public.orders o
  where o.id = p_order_id and o.status = 'assigned';
  if seller is not null then
    perform 1 from public.seller_profiles s where s.user_id = seller for update;
  end if;

  select * into target from public.orders o where o.id = p_order_id for update;
  if not found then
    return 'nothing';
  end if;
  waiting := exists (
    select 1 from public.payments p
    where p.order_id = p_order_id and p.status = 'pending');

  if target.status = 'assigned' and target.upload_due_at <= now() then
    if target.assigned_seller_id is distinct from seller then
      return 'changed';
    end if;
    missed_due := target.upload_due_at;

    if target.buyer_deadline_at <= now() and not waiting then
      update public.order_assignments
      set released_at = now(), release_reason = 'missed_deadline'
      where order_id = p_order_id and released_at is null;
      outcome := 'missed_cancelled';
    else
      perform private.reopen_order(p_order_id, 'missed_deadline', 'Upload deadline missed');
      outcome := 'reopened';
    end if;
  elsif target.status = 'available' and target.buyer_deadline_at <= now()
        and not waiting then
    outcome := 'cancelled';
  else
    return 'nothing';
  end if;

  if outcome in ('cancelled', 'missed_cancelled') then
    credited := private.cancel_with_credit(
      p_order_id, 'No report was delivered before the deadline');
    perform private.notify(
      target.buyer_id, 'order.cancelled',
      'DC-' || target.order_number || ' was cancelled',
      'No report was delivered before the deadline. '
        || case when credited > 0
             then private.kes_label(credited) || ' was added to your website credit.'
             else 'Nothing is owed for it.' end,
      'order-deadline-cancelled:' || p_order_id);
    perform private.notify_admins(
      'order.cancelled', 'DC-' || target.order_number || ' was not delivered in time',
      'It was cancelled at its deadline'
        || case when credited > 0
             then ' and ' || private.kes_label(credited) || ' was credited to the buyer.'
             else '.' end,
      'order-deadline-cancelled:' || p_order_id);
  end if;

  if missed_due is not null then
    misses := private.missed_on(seller, private.local_day(missed_due));
    if misses >= private.missed_deadline_limit() then
      update public.seller_profiles
      set status = 'suspended', suspended_at = now(),
          suspension_reason = 'Missed ' || misses || ' upload deadlines on '
            || to_char(private.local_day(missed_due), 'FMDD Mon YYYY') || '.'
      where user_id = seller and status = 'active';
      suspended := found;
    end if;
  end if;

  if suspended then
    select coalesce(nullif(p.full_name, ''), 'A checker') into checker_name
    from public.profiles p where p.id = seller;
    perform private.log_decision(
      'seller.suspended_automatically', 'seller_profiles', seller,
      jsonb_build_object('seller_id', seller, 'missed', misses,
                         'day', private.local_day(missed_due)));
    perform private.notify(
      seller, 'account.suspended', 'Your checker account is suspended',
      'You missed ' || misses || ' upload deadlines in one day. Contact the administrator.',
      'auto-suspended:' || seller || ':' || p_order_id);
    perform private.notify_admins(
      'seller.suspended', checker_name || ' was suspended automatically',
      'They missed ' || misses || ' upload deadlines in one day.',
      'auto-suspended:' || seller || ':' || p_order_id);
    outcome := outcome || '+suspended';
  end if;

  return outcome;
end;
$$;

create function public.record_job_run(p_job text, p_failures integer)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.job_heartbeats (job, ran_at, failures)
  values (p_job, now(), greatest(p_failures, 0))
  on conflict (job) do update set ran_at = excluded.ran_at, failures = excluded.failures;
$$;

-- ---------------------------------------------------------------------------
-- Administrator
-- ---------------------------------------------------------------------------

create function public.admin_set_booking(p_open boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  admin_id uuid := private.require_admin();
begin
  if p_open is null then
    raise exception 'Choose whether booking is open' using errcode = 'DC422';
  end if;
  update public.marketplace_settings
  set booking_open = p_open, updated_by = admin_id, updated_at = now()
  where booking_open is distinct from p_open;
  if found then
    insert into public.audit_logs (actor_id, action, entity_type, entity_id)
    values (admin_id,
            case when p_open then 'booking.opened' else 'booking.paused' end,
            'marketplace_settings', 'booking');
  end if;
end;
$$;

-- Takes a job back without counting it against the checker.
create function public.admin_release_order(p_order_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  admin_id uuid := private.require_admin();
  reason text := private.require_note(p_reason);
  seller uuid;
  target public.orders%rowtype;
begin
  if char_length(reason) > 500 then
    raise exception 'Use 500 characters or fewer' using errcode = 'DC422';
  end if;
  select o.assigned_seller_id into seller from public.orders o where o.id = p_order_id;
  perform 1 from public.seller_profiles s where s.user_id = seller for update;
  select * into target from public.orders o where o.id = p_order_id for update;
  if not found then
    raise exception 'Order not found' using errcode = 'DC404';
  end if;
  if target.status <> 'assigned' or target.assigned_seller_id is distinct from seller then
    raise exception 'No checker is working on this order' using errcode = 'DC409';
  end if;
  if target.upload_due_at <= now() then
    raise exception 'The upload time has passed, so this will be recorded as a missed deadline'
      using errcode = 'DC409';
  end if;
  perform private.reopen_order(p_order_id, 'admin_action', 'Released by the administrator');
  perform private.log_decision(
    'order.released_by_admin', 'orders', p_order_id,
    jsonb_build_object('seller_id', seller, 'note', reason));
end;
$$;

-- Records the result of a scan the administrator ran with their own scanner, for
-- use while no scanner is connected. Final, like an automatic result.
create function public.admin_record_document_scan(
  p_document_id uuid, p_clean boolean, p_note text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  admin_id uuid := private.require_admin();
  note text := private.require_note(p_note);
  order_id_ uuid;
begin
  if p_clean is null then
    raise exception 'Choose the scan result' using errcode = 'DC422';
  end if;
  update public.documents d
  set scan_status = case when p_clean then 'clean' else 'infected' end::public.scan_status,
      scanned_at = now()
  where d.id = p_document_id and d.scan_status in ('pending', 'failed')
    and d.deleted_at is null
  returning d.order_id into order_id_;
  if not found then
    raise exception 'This document has no scan outstanding' using errcode = 'DC409';
  end if;
  perform private.log_decision(
    'document.scan_recorded', 'documents', p_document_id,
    jsonb_build_object('order_id', order_id_, 'note', note,
                       'result', case when p_clean then 'clean' else 'infected' end));
end;
$$;

-- Every order still being worked, with the facts needed to spot trouble.
create function public.admin_order_queue()
returns table (
  order_id uuid,
  order_number bigint,
  status public.order_status,
  service_name text,
  buyer_name text,
  seller_id uuid,
  seller_name text,
  buyer_deadline_at timestamptz,
  upload_due_at timestamptz,
  document_scan text,
  payment_pending boolean,
  free_checkers integer
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_admin();
  return query
    select
      o.id, o.order_number, o.status, s.name, b.full_name, o.assigned_seller_id,
      w.full_name, o.buyer_deadline_at, o.upload_due_at,
      coalesce((
        -- The least safe state of any file on the order.
        select d.scan_status::text from public.documents d
        where d.order_id = o.id and d.deleted_at is null
        order by array_position(
          array['infected', 'failed', 'pending', 'clean'], d.scan_status::text)
        limit 1), 'none'),
      exists (select 1 from public.payments p
              where p.order_id = o.id and p.status = 'pending'),
      -- Active checkers with an approved rate who have not held this order and
      -- have room for another job.
      case when o.status = 'available' then (
        select count(*)::integer from public.seller_rates r
        join public.seller_profiles sp on sp.user_id = r.seller_id
        where r.service_type_id = o.service_type_id and r.status = 'approved'
          and sp.delivery_minutes is not null
          and private.is_active_seller(r.seller_id)
          and not exists (
            select 1 from public.order_assignments a
            where a.order_id = o.id and a.seller_id = r.seller_id)
          and (select count(*) from public.orders j
               where j.assigned_seller_id = r.seller_id and j.status = 'assigned') < 2
      ) end
    from public.orders o
    join public.service_types s on s.id = o.service_type_id
    join public.profiles b on b.id = o.buyer_id
    left join public.profiles w on w.id = o.assigned_seller_id
    where o.status in ('awaiting_payment', 'available', 'assigned')
    -- Released orders first: unpaid ones must never crowd them out.
    order by (o.status = 'awaiting_payment'), o.buyer_deadline_at, o.order_number
    limit 500;
end;
$$;

-- The files of a job the caller holds: only while they are approved,
-- unsuspended and on time, and only files that passed scanning. A checker who is
-- late loses access at once, before the deadline job runs.
create function public.seller_job_documents(p_order_id uuid)
returns table (
  document_id uuid,
  order_number bigint,
  mime_type text,
  size_bytes bigint,
  storage_path text
)
language sql
stable
security definer
set search_path = ''
as $$
  select d.id, o.order_number, d.mime_type, d.size_bytes, d.storage_path
  from public.orders o
  join public.documents d on d.order_id = o.id
  where o.id = p_order_id
    and o.assigned_seller_id = auth.uid()
    and private.is_active_seller(auth.uid())
    and (
      o.status = 'delivered'
      or (o.status = 'assigned' and o.upload_due_at > now())
    )
    and d.deleted_at is null
    and d.scan_status = 'clean'
  order by d.created_at, d.id;
$$;

-- PostgreSQL grants new functions to everyone, so revoke first.
revoke all on function
  private.min_delivery_minutes(),
  private.handover_minutes(),
  private.missed_deadline_limit(),
  private.local_day(timestamptz),
  private.local_time(timestamptz),
  private.kes_label(bigint),
  private.missed_on(uuid, date),
  private.notify(uuid, text, text, text, text),
  private.notify_admins(text, text, text, text),
  private.notify_released_checker(),
  private.reopen_order(uuid, public.release_reason, text),
  private.release_suspended_jobs(),
  private.booking_blocker(uuid),
  private.bookable_orders(uuid),
  public.seller_booking_status(),
  public.seller_open_jobs(),
  public.book_order(uuid, uuid, integer),
  public.seller_jobs(uuid),
  public.seller_job_documents(uuid),
  public.due_deadlines(integer),
  public.process_order_deadline(uuid),
  public.record_job_run(text, integer),
  public.admin_set_booking(boolean),
  public.admin_release_order(uuid, text),
  public.admin_record_document_scan(uuid, boolean, text),
  public.admin_order_queue()
  from public, anon, authenticated, service_role;

grant execute on function
  public.seller_booking_status(),
  public.seller_open_jobs(),
  public.book_order(uuid, uuid, integer),
  public.seller_jobs(uuid),
  public.seller_job_documents(uuid),
  public.admin_set_booking(boolean),
  public.admin_release_order(uuid, text),
  public.admin_record_document_scan(uuid, boolean, text),
  public.admin_order_queue()
  to authenticated;

grant execute on function
  public.due_deadlines(integer),
  public.process_order_deadline(uuid),
  public.record_job_run(text, integer)
  to service_role;
