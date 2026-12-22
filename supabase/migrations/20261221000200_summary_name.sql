-- The daily summary email no longer carries the old product name.
CREATE OR REPLACE FUNCTION public.send_daily_summary()
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
    'admin.daily_summary', 'Academic Tools Hub summary for ' || to_char(day, 'FMDD Mon YYYY'),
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
$function$
;
