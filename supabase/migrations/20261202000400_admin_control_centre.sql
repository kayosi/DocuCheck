-- Phase 7: administrator reports and system health. Administrators only. These
-- show real platform figures (buyer prices and checker rates side by side), which
-- is why no buyer or checker function reads them.

create function public.admin_sales_report(p_days integer default 30)
returns table (
  day date, completed_orders integer, sales_kes_cents bigint,
  seller_cost_kes_cents bigint, margin_kes_cents bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  span integer := least(greatest(coalesce(p_days, 30), 1), 366);
begin
  perform private.require_admin();
  return query
    select d.day,
           count(o.id)::integer,
           coalesce(sum(c.price_kes_cents), 0)::bigint,
           coalesce(sum(e.amount_kes_cents), 0)::bigint,
           (coalesce(sum(c.price_kes_cents), 0) - coalesce(sum(e.amount_kes_cents), 0))::bigint
    from (select g::date as day from generate_series(
            (private.local_day(now()) - (span - 1))::timestamp, private.local_day(now())::timestamp,
            interval '1 day') g) d
    left join public.orders o
      on private.local_day(o.completed_at) = d.day and o.status = 'completed'
    left join public.order_charges c on c.order_id = o.id and c.voided_at is null
    left join public.seller_earnings e on e.order_id = o.id and e.status <> 'voided'
    group by d.day
    order by d.day desc;
end;
$$;

create function public.admin_seller_performance()
returns table (
  seller_id uuid, seller_name text, status text, completed_jobs integer,
  avg_delivery_minutes integer, on_time_percent integer, missed_deadlines integer,
  missed_last_30_days integer, complaints integer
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
      (select count(*)::integer from public.orders o
        where o.assigned_seller_id = s.user_id and o.status = 'completed'),
      (select round(avg(extract(epoch from (o.delivered_at - a.assigned_at)) / 60))::integer
        from public.order_assignments a join public.orders o on o.id = a.order_id
        where a.seller_id = s.user_id and a.released_at is null and o.delivered_at is not null),
      (select round(100.0 * count(*) filter (where o.delivered_at <= a.upload_due_at)
                    / nullif(count(*), 0))::integer
        from public.order_assignments a join public.orders o on o.id = a.order_id
        where a.seller_id = s.user_id and a.released_at is null and o.delivered_at is not null),
      (select count(*)::integer from public.order_assignments a
        where a.seller_id = s.user_id and a.release_reason = 'missed_deadline'),
      (select count(*)::integer from public.order_assignments a
        where a.seller_id = s.user_id and a.release_reason = 'missed_deadline'
          and a.released_at > now() - interval '30 days'),
      (select count(*)::integer from public.claims c
        where c.seller_id = s.user_id and c.source = 'buyer')
    from public.seller_profiles s join public.profiles p on p.id = s.user_id
    order by 4 desc, p.full_name;
end;
$$;

create function public.admin_late_jobs()
returns table (
  kind text, order_id uuid, order_number bigint, seller_id uuid, seller_name text, due_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_admin();
  return query
    select case when a.upload_due_at <= now() then 'overdue' else 'due_soon' end,
           o.id, o.order_number, a.seller_id, p.full_name, a.upload_due_at
    from public.order_assignments a
    join public.orders o on o.id = a.order_id
    join public.profiles p on p.id = a.seller_id
    where a.released_at is null and o.status = 'assigned'
      and a.upload_due_at <= now() + interval '60 minutes'
    union all
    select 'missed', o.id, o.order_number, a.seller_id, p.full_name, a.released_at
    from public.order_assignments a
    join public.orders o on o.id = a.order_id
    join public.profiles p on p.id = a.seller_id
    where a.release_reason = 'missed_deadline' and a.released_at > now() - interval '7 days'
    order by 1, 6 desc
    limit 200;
end;
$$;

create function public.admin_system_health()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  expected text[] := array['deadlines', 'unpaid_orders', 'payments', 'pay_later', 'new_files', 'outbox'];
  jobs jsonb;
  failed jsonb;
begin
  perform private.require_admin();
  select coalesce(jsonb_agg(jsonb_build_object(
      'job', j.job, 'ran_at', h.ran_at, 'failures', coalesce(h.failures, 0),
      'stale', h.ran_at is null or h.ran_at < now() - interval '10 minutes'
    ) order by j.job), '[]'::jsonb)
  into jobs
  from unnest(expected) as j(job)
  left join public.job_heartbeats h on h.job = j.job;

  select coalesce(jsonb_agg(jsonb_build_object(
      'job', r.job, 'finished_at', r.finished_at, 'error', r.error) order by r.id desc), '[]'::jsonb)
  into failed
  from (select * from public.job_runs where not ok and finished_at > now() - interval '24 hours'
        order by id desc limit 20) r;

  return jsonb_build_object(
    'jobs', jobs,
    'failed_runs', failed,
    'queued_email', (select count(*) from public.notifications
                     where status = 'queued' and channel = 'email'),
    'queued_telegram', (select count(*) from public.notifications
                        where status = 'queued' and channel = 'telegram'),
    'failed_messages_24h', (select count(*) from public.notifications
                            where status = 'failed' and created_at > now() - interval '24 hours'),
    'oldest_queued_minutes', (select coalesce(round(extract(epoch from now() - min(created_at)) / 60), 0)
                              from public.notifications
                              where status = 'queued' and channel <> 'in_app'),
    'open_system_cases', (select count(*) from public.claims c
                          where c.source = 'system' and private.claim_is_open(c.status)),
    'documents_awaiting_scan', (select count(*) from public.documents
                                where scan_status = 'pending' and deleted_at is null),
    'payments_needing_decision', (select count(*) from public.payments where status = 'mismatch'),
    'booking_open', (select booking_open from public.marketplace_settings)
  );
end;
$$;

revoke all on function
  public.admin_sales_report(integer), public.admin_seller_performance(),
  public.admin_late_jobs(), public.admin_system_health()
  from public, anon, authenticated, service_role;
grant execute on function
  public.admin_sales_report(integer), public.admin_seller_performance(),
  public.admin_late_jobs(), public.admin_system_health()
  to authenticated;
