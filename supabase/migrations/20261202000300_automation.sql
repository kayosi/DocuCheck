-- Phase 7: scheduled automation that needs no browser and no administrator.
-- Every job is safe to repeat (messages carry dedupe keys, state changes check the
-- state they expect), can be retried on its next run, and leaves a record.

-- ---------------------------------------------------------------------------
-- Observability: one row per run, a lease that stops two servers running the
-- same job together, and the existing heartbeat for "when did it last run".
-- ---------------------------------------------------------------------------

create table public.job_runs (
  id bigint generated always as identity primary key,
  job text not null check (job ~ '^[a-z_]{3,40}$'),
  started_at timestamptz not null default now(),
  finished_at timestamptz not null default now(),
  duration_ms integer not null default 0 check (duration_ms >= 0),
  ok boolean not null,
  -- Counts only. Never a name, address or message.
  summary jsonb not null default '{}'::jsonb,
  error text check (char_length(error) <= 500)
);
create index job_runs_job_idx on public.job_runs (job, id desc);
create index job_runs_failed_idx on public.job_runs (id desc) where not ok;

create table public.job_leases (
  job text primary key check (job ~ '^[a-z_]{3,40}$'),
  locked_until timestamptz not null
);

alter table public.job_runs enable row level security;
alter table public.job_leases enable row level security;
revoke all on public.job_runs, public.job_leases from anon, authenticated, service_role;
grant select on public.job_runs to authenticated;
create policy job_runs_read on public.job_runs
  for select to authenticated using ((select private.is_admin()));

create function public.claim_job(p_job text, p_lease_seconds integer default 240)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  got text;
begin
  insert into public.job_leases (job, locked_until)
  values (p_job, now() + make_interval(secs => least(greatest(p_lease_seconds, 10), 900)))
  on conflict (job) do update
    set locked_until = excluded.locked_until
    where public.job_leases.locked_until <= now()
  returning job into got;
  return got is not null;
end;
$$;

create function public.record_job_result(
  p_job text, p_ok boolean, p_duration_ms integer, p_summary jsonb, p_error text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.job_runs (job, started_at, ok, duration_ms, summary, error)
  values (p_job, now() - make_interval(secs => greatest(p_duration_ms, 0) / 1000.0), p_ok,
          greatest(p_duration_ms, 0), coalesce(p_summary, '{}'::jsonb), left(p_error, 500));
  insert into public.job_heartbeats (job, ran_at, failures)
  values (p_job, now(), case when p_ok then 0 else 1 end)
  on conflict (job) do update set ran_at = excluded.ran_at, failures = excluded.failures;
  update public.job_leases set locked_until = now() where job = p_job;
  -- Three failed runs in a row is a fault for the administrator.
  if not p_ok and (
    select count(*) filter (where not r.ok) = 3
    from (select ok from public.job_runs where job = p_job order by id desc limit 3) r
  ) then
    perform public.record_system_fault(
      'job:' || p_job, 'The ' || replace(p_job, '_', ' ') || ' job has failed three times in a row.');
  end if;
end;
$$;

-- Old run records are not needed after a month. Financial records are never pruned here.
create function public.prune_job_runs()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  removed integer;
begin
  delete from public.job_runs where finished_at < now() - interval '30 days';
  get diagnostics removed = row_count;
  return removed;
end;
$$;

-- ---------------------------------------------------------------------------
-- Checker notifications: new files, files taken, approaching deadlines
-- ---------------------------------------------------------------------------

create function public.announce_available_orders()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  seller record;
  item record;
  announced integer := 0;
  key text;
begin
  for seller in
    select s.user_id from public.seller_profiles s
    where private.booking_blocker(s.user_id) is null
    order by s.user_id limit 1000
  loop
    for item in
      select b.order_id, o.order_number, o.buyer_deadline_at, t.name as service,
             (select count(*) from public.order_assignments a where a.order_id = o.id) as epoch
      from private.bookable_orders(seller.user_id) b
      join public.orders o on o.id = b.order_id
      join public.service_types t on t.id = o.service_type_id
      order by o.buyer_deadline_at limit 50
    loop
      key := 'pool-new:' || item.order_id || ':' || item.epoch || ':' || seller.user_id;
      if not exists (select 1 from public.notifications n where n.dedupe_key = key) then
        perform private.notify(
          seller.user_id, 'pool.new_file', 'New file: DC-' || item.order_number,
          item.service || '. Buyer deadline ' || private.local_time(item.buyer_deadline_at)
            || '. Open the work pool to see your rate and book it.',
          key);
        announced := announced + 1;
      end if;
    end loop;
  end loop;
  return announced;
end;
$$;

create function private.notify_file_taken()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  earlier integer;
  other record;
  number bigint;
begin
  select count(*) - 1 into earlier from public.order_assignments a where a.order_id = new.order_id;
  select o.order_number into number from public.orders o where o.id = new.order_id;
  for other in
    select distinct n.user_id from public.notifications n
    where n.kind = 'pool.new_file' and n.user_id <> new.seller_id
      and n.dedupe_key like 'pool-new:' || new.order_id || ':' || earlier || ':%'
  loop
    perform private.notify(
      other.user_id, 'pool.file_taken', 'DC-' || number || ' was taken',
      'Another checker booked this file. It is no longer in the work pool.',
      'pool-taken:' || new.id || ':' || other.user_id);
  end loop;
  return new;
end;
$$;

create trigger order_assignments_file_taken
  after insert on public.order_assignments
  for each row execute function private.notify_file_taken();

create function public.notify_deadlines_near()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  item record;
  warned integer := 0;
begin
  for item in
    select a.id, a.seller_id, a.upload_due_at, o.order_number
    from public.order_assignments a join public.orders o on o.id = a.order_id
    where a.released_at is null and o.status = 'assigned' and o.reports_submitted_at is null
      and a.upload_due_at > now() and a.upload_due_at <= now() + interval '30 minutes'
    limit 500
  loop
    if not exists (select 1 from public.notifications n
                   where n.dedupe_key = 'job-near:' || item.id) then
      perform private.notify(
        item.seller_id, 'job.deadline_soon', 'DC-' || item.order_number || ' is due soon',
        'Upload your reports by ' || private.local_time(item.upload_due_at)
          || ' or the job goes back to the pool.',
        'job-near:' || item.id);
      warned := warned + 1;
    end if;
  end loop;
  return warned;
end;
$$;

-- ---------------------------------------------------------------------------
-- Daily administrator summary, once a day after 07:00 Nairobi time
-- ---------------------------------------------------------------------------

create function public.send_daily_summary()
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  day date := private.local_day(now()) - 1;
  created integer; delivered integer; completed integer; cancelled integer;
  sales bigint; cost bigint; unpaid integer; unpaid_kes bigint; overdue integer;
  claims integer; held bigint; mismatches integer; failed_messages integer; stale_jobs integer;
begin
  if extract(hour from now() at time zone 'Africa/Nairobi') < 7 then
    return 'waiting';
  end if;
  if exists (select 1 from public.notifications n
             where n.dedupe_key like 'daily-summary:' || day || '%') then
    return 'already';
  end if;

  select count(*) into created from public.orders o where private.local_day(o.created_at) = day;
  select count(*) into delivered from public.orders o where private.local_day(o.delivered_at) = day;
  select count(*) into completed from public.orders o where private.local_day(o.completed_at) = day;
  select count(*) into cancelled from public.orders o where private.local_day(o.cancelled_at) = day;
  select coalesce(sum(c.price_kes_cents), 0) into sales
  from public.orders o join public.order_charges c on c.order_id = o.id
  where private.local_day(o.completed_at) = day;
  select coalesce(sum(e.amount_kes_cents), 0) into cost
  from public.orders o join public.seller_earnings e on e.order_id = o.id and e.status <> 'voided'
  where private.local_day(o.completed_at) = day;
  select count(*), coalesce(sum(c.price_kes_cents - c.credit_applied_kes_cents), 0)
    into unpaid, unpaid_kes
  from public.orders o join public.order_charges c on c.order_id = o.id
  where o.access_basis = 'pay_later' and o.status <> 'cancelled'
    and c.settled_at is null and c.voided_at is null;
  select count(*) into overdue
  from public.orders o join public.order_charges c on c.order_id = o.id
  where o.access_basis = 'pay_later' and o.status <> 'cancelled' and c.settled_at is null
    and c.voided_at is null and c.payment_due_at <= now();
  select count(*) into claims from public.claims c where private.claim_is_open(c.status);
  select coalesce(sum(e.amount_kes_cents), 0) into held
  from public.seller_earnings e where e.status = 'held';
  select count(*) into mismatches from public.payments p where p.status = 'mismatch';
  select count(*) into failed_messages from public.notifications n
  where n.status = 'failed' and n.created_at > now() - interval '24 hours';
  select count(*) into stale_jobs from public.job_heartbeats h
  where h.job in ('deadlines', 'payments', 'outbox') and h.ran_at < now() - interval '15 minutes';

  perform private.alert_admins(
    'admin.daily_summary', 'DocuCheck summary for ' || to_char(day, 'FMDD Mon YYYY'),
    format(E'Orders created %s, delivered %s, completed %s, cancelled %s.\n'
        || E'Sales on completed orders %s, paid to checkers %s, platform margin %s.\n'
        || E'Unpaid pay-later orders %s (%s), %s overdue.\n'
        || E'Open claims %s. Earnings on hold %s. Payments needing a decision %s.\n'
        || E'Failed messages in 24 hours %s. Stale scheduled jobs %s.',
      created, delivered, completed, cancelled,
      private.kes_label(sales), private.kes_label(cost), private.kes_label(sales - cost),
      unpaid, private.kes_label(unpaid_kes), overdue,
      claims, private.kes_label(held), mismatches, failed_messages, stale_jobs),
    'daily-summary:' || day);
  return 'sent';
end;
$$;

-- ---------------------------------------------------------------------------
-- Checker payouts. Recorded by the administrator after paying outside the site.
-- A payout covers every payable earning of the checker, and the administrator
-- states the amount they expect so a change in between is noticed.
-- ---------------------------------------------------------------------------

create function public.admin_record_payout(
  p_seller_id uuid, p_expected_kes_cents bigint, p_method text, p_reference text,
  p_note text default null, p_paid_at timestamptz default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  admin_id uuid := private.require_admin();
  total bigint;
  v_payout uuid;
  moment timestamptz := coalesce(p_paid_at, now());
begin
  if p_method is null or p_method !~ '^[a-z0-9_]{2,40}$' then
    raise exception 'Enter how the payout was sent, for example mpesa or bank' using errcode = 'DC422';
  end if;
  if p_reference is null or char_length(btrim(p_reference)) not between 3 and 200 then
    raise exception 'Enter the transaction reference of the payout' using errcode = 'DC422';
  end if;
  if moment > now() + interval '5 minutes' then
    raise exception 'The payout time is in the future' using errcode = 'DC422';
  end if;
  if not exists (select 1 from public.seller_profiles s where s.user_id = p_seller_id) then
    raise exception 'Checker not found' using errcode = 'DC404';
  end if;

  perform 1 from public.seller_earnings e
  where e.seller_id = p_seller_id and e.status = 'payable' for update;
  select coalesce(sum(e.amount_kes_cents), 0) into total
  from public.seller_earnings e where e.seller_id = p_seller_id and e.status = 'payable';
  if total = 0 then
    raise exception 'This checker has nothing payable' using errcode = 'DC409';
  end if;
  if total <> p_expected_kes_cents then
    raise exception 'The payable amount changed to %. Reload and check it again.',
      private.kes_label(total) using errcode = 'DC409';
  end if;

  begin
    insert into public.seller_payouts
      (seller_id, amount_kes_cents, method, external_reference, note, paid_at, recorded_by)
    values (p_seller_id, total, p_method, btrim(p_reference),
            nullif(btrim(coalesce(p_note, '')), ''), moment, admin_id)
    returning id into v_payout;
  exception when unique_violation then
    raise exception 'This payout reference has already been recorded' using errcode = 'DC409';
  end;
  update public.seller_earnings
  set status = 'paid', payout_id = v_payout
  where seller_id = p_seller_id and status = 'payable';
  perform private.notify(
    p_seller_id, 'seller.payout', 'Payout recorded',
    private.kes_label(total) || ' was paid to you (' || p_method || ').',
    'payout:' || v_payout);
  return v_payout;
end;
$$;

create function public.admin_seller_balances()
returns table (
  seller_id uuid, seller_name text, status text, payable_kes_cents bigint,
  held_kes_cents bigint, paid_kes_cents bigint, last_payout_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_admin();
  return query
    select s.user_id, p.full_name, s.status::text,
      coalesce(sum(e.amount_kes_cents) filter (where e.status = 'payable'), 0)::bigint,
      coalesce(sum(e.amount_kes_cents) filter (where e.status = 'held'), 0)::bigint,
      coalesce(sum(e.amount_kes_cents) filter (where e.status = 'paid'), 0)::bigint,
      (select max(x.paid_at) from public.seller_payouts x where x.seller_id = s.user_id)
    from public.seller_profiles s
    join public.profiles p on p.id = s.user_id
    left join public.seller_earnings e on e.seller_id = s.user_id
    group by s.user_id, p.full_name, s.status
    order by 4 desc, p.full_name;
end;
$$;

create function public.admin_payout_history(p_limit integer default 50)
returns table (
  id uuid, seller_id uuid, seller_name text, amount_kes_cents bigint, method text,
  external_reference text, note text, paid_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_admin();
  return query
    select x.id, x.seller_id, p.full_name, x.amount_kes_cents, x.method,
           x.external_reference, x.note, x.paid_at
    from public.seller_payouts x join public.profiles p on p.id = x.seller_id
    order by x.paid_at desc, x.id
    limit least(greatest(coalesce(p_limit, 50), 1), 200);
end;
$$;

revoke all on function
  public.claim_job(text, integer), public.record_job_result(text, boolean, integer, jsonb, text),
  public.prune_job_runs(), public.announce_available_orders(), private.notify_file_taken(),
  public.notify_deadlines_near(), public.send_daily_summary(),
  public.admin_record_payout(uuid, bigint, text, text, text, timestamptz),
  public.admin_seller_balances(), public.admin_payout_history(integer)
  from public, anon, authenticated, service_role;
grant execute on function
  public.claim_job(text, integer), public.record_job_result(text, boolean, integer, jsonb, text),
  public.prune_job_runs(), public.announce_available_orders(),
  public.notify_deadlines_near(), public.send_daily_summary()
  to service_role;
grant execute on function
  public.admin_record_payout(uuid, bigint, text, text, text, timestamptz),
  public.admin_seller_balances(), public.admin_payout_history(integer)
  to authenticated;
