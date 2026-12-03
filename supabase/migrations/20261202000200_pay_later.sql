-- Phase 7: pay later. A repeat buyer approved by the administrator may release an
-- order to checkers before paying. The payment is due one hour after the reports
-- are delivered. At most five unpaid orders at a time (also enforced by the
-- orders_verify_access trigger). Checkers are paid whether or not the buyer has.

create index order_charges_due_idx
  on public.order_charges (payment_due_at)
  where settled_at is null and voided_at is null and payment_due_at is not null;

create function private.pay_later_limit()
returns integer language sql immutable set search_path = '' as $$ select 5 $$;
create function private.pay_later_due_minutes()
returns integer language sql immutable set search_path = '' as $$ select 60 $$;
create function private.pay_later_reminder_minutes()
returns integer language sql immutable set search_path = '' as $$ select 15 $$;

-- A buyer whose earlier order was paid for (by payment or credit) and not cancelled.
create function private.is_repeat_buyer(p_buyer_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.order_charges c
    join public.orders o on o.id = c.order_id
    where c.buyer_id = p_buyer_id and c.settled_at is not null and o.status <> 'cancelled'
  );
$$;

create function private.unpaid_pay_later(p_buyer_id uuid)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select count(*)::integer
  from public.orders o
  join public.order_charges c on c.order_id = o.id
  where o.buyer_id = p_buyer_id and o.access_basis = 'pay_later'
    and o.status <> 'cancelled' and c.settled_at is null and c.voided_at is null;
$$;

create function private.overdue_pay_later(p_buyer_id uuid)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select count(*)::integer
  from public.orders o
  join public.order_charges c on c.order_id = o.id
  where o.buyer_id = p_buyer_id and o.access_basis = 'pay_later'
    and o.status <> 'cancelled' and c.settled_at is null and c.voided_at is null
    and c.payment_due_at is not null and c.payment_due_at <= now();
$$;

-- Starts the one-hour payment clock when the reports are delivered.
create function private.start_payment_clock()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  due timestamptz;
begin
  due := new.delivered_at + make_interval(mins => private.pay_later_due_minutes());
  update public.order_charges
  set payment_due_at = due
  where order_id = new.id and settled_at is null and voided_at is null
    and payment_due_at is null;
  if found then
    perform private.notify(
      new.buyer_id, 'paylater.due', 'Pay for DC-' || new.order_number || ' by '
        || private.local_time(due),
      'Your reports are ready. Payment is due within one hour of delivery.',
      'paylater-due:' || new.id);
  end if;
  return new;
end;
$$;

create trigger orders_start_payment_clock
  after update on public.orders
  for each row
  when (new.status = 'delivered' and old.status is distinct from 'delivered'
        and new.access_basis = 'pay_later' and new.delivered_at is not null)
  execute function private.start_payment_clock();

-- ---------------------------------------------------------------------------
-- Buyer
-- ---------------------------------------------------------------------------

create function public.buyer_pay_later()
returns table (
  status text, repeat_buyer boolean, unpaid integer, max_unpaid integer,
  overdue integer, next_due_at timestamptz, reason text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  caller uuid := private.require_buyer();
begin
  return query
    select coalesce(a.status::text, 'none'),
           private.is_repeat_buyer(caller),
           private.unpaid_pay_later(caller),
           private.pay_later_limit(),
           private.overdue_pay_later(caller),
           (select min(c.payment_due_at) from public.order_charges c
            join public.orders o on o.id = c.order_id
            where c.buyer_id = caller and o.access_basis = 'pay_later'
              and o.status <> 'cancelled' and c.settled_at is null
              and c.voided_at is null and c.payment_due_at is not null),
           a.status_reason
    from (select 1) one
    left join public.pay_later_accounts a on a.buyer_id = caller;
end;
$$;

create function public.use_pay_later(p_order_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := private.require_buyer();
  target public.orders%rowtype;
  charge public.order_charges%rowtype;
  account public.pay_later_accounts%rowtype;
begin
  select * into target from public.orders o
  where o.id = p_order_id and o.buyer_id = caller for update;
  if not found then
    raise exception 'Order not found' using errcode = 'DC404';
  end if;
  select * into charge from public.order_charges c where c.order_id = p_order_id for update;
  if target.status <> 'awaiting_payment' or target.access_basis is not null
     or charge.settled_at is not null or charge.voided_at is not null then
    raise exception 'This order is not waiting for payment' using errcode = 'DC409';
  end if;
  if target.buyer_deadline_at <= now() then
    raise exception 'The deadline for this order has passed' using errcode = 'DC409';
  end if;
  if exists (select 1 from public.payments p
             where p.order_id = p_order_id and p.status = 'pending') then
    raise exception 'A payment for this order is already being checked' using errcode = 'DC409';
  end if;

  -- Locks the account so two orders are never counted at once.
  select * into account from public.pay_later_accounts a
  where a.buyer_id = caller for update;
  if not found or account.status <> 'approved' then
    raise exception 'Pay later is not available on your account. Pay for this order now.'
      using errcode = 'DC409';
  end if;
  if not private.is_repeat_buyer(caller) then
    raise exception 'Your first order must be paid for before pay later can be used'
      using errcode = 'DC409';
  end if;
  if private.overdue_pay_later(caller) > 0 then
    raise exception 'Pay your overdue orders first' using errcode = 'DC409';
  end if;
  if private.unpaid_pay_later(caller) >= private.pay_later_limit() then
    raise exception 'You already have % unpaid orders. Pay one before sending another.',
      private.pay_later_limit() using errcode = 'DC409';
  end if;

  perform set_config('app.status_reason', 'Released on pay later', true);
  update public.orders
  set status = 'available', access_basis = 'pay_later', access_granted_at = now()
  where id = p_order_id;
  perform private.notify(
    caller, 'paylater.used', 'DC-' || target.order_number || ' was sent to checkers',
    'Payment is due within one hour after the reports are delivered.',
    'paylater-used:' || p_order_id);
  return 'released';
end;
$$;

-- ---------------------------------------------------------------------------
-- Administrator
-- ---------------------------------------------------------------------------

create function public.admin_set_pay_later(p_buyer_id uuid, p_action text, p_reason text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  admin_id uuid := private.require_admin();
  account public.pay_later_accounts%rowtype;
  note text := nullif(btrim(coalesce(p_reason, '')), '');
  has_account boolean;
begin
  if p_action not in ('approve', 'revoke') then
    raise exception 'Choose approve or revoke' using errcode = 'DC422';
  end if;
  if not exists (select 1 from public.profiles p where p.id = p_buyer_id and p.role = 'buyer') then
    raise exception 'Buyer not found' using errcode = 'DC404';
  end if;
  select * into account from public.pay_later_accounts a where a.buyer_id = p_buyer_id for update;
  has_account := found;

  if p_action = 'approve' then
    if not private.is_repeat_buyer(p_buyer_id) then
      raise exception 'First-time buyers must pay first. Pay later can be approved after one paid order.'
        using errcode = 'DC409';
    end if;
    if private.overdue_pay_later(p_buyer_id) > 0 then
      raise exception 'This buyer has overdue unpaid orders' using errcode = 'DC409';
    end if;
    if not has_account then
      insert into public.pay_later_accounts (buyer_id, status, approved_by, status_reason)
      values (p_buyer_id, 'approved', admin_id, note);
    else
      update public.pay_later_accounts
      set status = 'approved', approved_by = admin_id, approved_at = now(), status_reason = note
      where buyer_id = p_buyer_id and status <> 'approved';
    end if;
    perform private.notify(
      p_buyer_id, 'paylater.approved', 'Pay later is approved',
      'You can send an order to checkers before paying. Payment is due one hour after delivery.',
      'paylater-approved:' || p_buyer_id || ':' || extract(epoch from now())::bigint);
  else
    if note is null then
      raise exception 'Give a reason for revoking pay later' using errcode = 'DC422';
    end if;
    if not has_account then
      raise exception 'This buyer has no pay-later approval' using errcode = 'DC404';
    end if;
    update public.pay_later_accounts
    set status = 'revoked', status_reason = left(note, 500)
    where buyer_id = p_buyer_id and status <> 'revoked';
    perform private.notify(
      p_buyer_id, 'paylater.revoked', 'Pay later was withdrawn',
      'Orders must be paid for before they are sent to checkers. Unpaid orders are still due.',
      'paylater-revoked:' || p_buyer_id || ':' || extract(epoch from now())::bigint);
  end if;
end;
$$;

create function public.admin_pay_later_accounts()
returns table (
  buyer_id uuid, buyer_name text, status text, status_reason text, repeat_buyer boolean,
  unpaid integer, overdue integer, outstanding_kes_cents bigint, next_due_at timestamptz,
  paid_orders integer
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_admin();
  return query
    select p.id, p.full_name, coalesce(a.status::text, 'none'), a.status_reason,
           private.is_repeat_buyer(p.id), private.unpaid_pay_later(p.id),
           private.overdue_pay_later(p.id),
           coalesce((select sum(c.price_kes_cents - c.credit_applied_kes_cents)::bigint
                     from public.order_charges c join public.orders o on o.id = c.order_id
                     where c.buyer_id = p.id and o.access_basis = 'pay_later'
                       and o.status <> 'cancelled' and c.settled_at is null
                       and c.voided_at is null), 0),
           (select min(c.payment_due_at) from public.order_charges c
            join public.orders o on o.id = c.order_id
            where c.buyer_id = p.id and o.access_basis = 'pay_later'
              and o.status <> 'cancelled' and c.settled_at is null and c.voided_at is null
              and c.payment_due_at is not null),
           (select count(*)::integer from public.order_charges c
            join public.orders o on o.id = c.order_id
            where c.buyer_id = p.id and c.settled_at is not null and o.status <> 'cancelled')
    from public.profiles p
    left join public.pay_later_accounts a on a.buyer_id = p.id
    where p.role = 'buyer' and (a.buyer_id is not null or private.is_repeat_buyer(p.id))
    order by (a.status = 'suspended') desc nulls last, private.overdue_pay_later(p.id) desc,
             (a.buyer_id is null), p.full_name
    limit 200;
end;
$$;

create function public.admin_unpaid_pay_later()
returns table (
  order_id uuid, order_number bigint, buyer_id uuid, buyer_name text, status text,
  amount_kes_cents bigint, payment_due_at timestamptz, delivered_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_admin();
  return query
    select o.id, o.order_number, o.buyer_id, p.full_name, o.status::text,
           (c.price_kes_cents - c.credit_applied_kes_cents)::bigint, c.payment_due_at, o.delivered_at
    from public.orders o
    join public.order_charges c on c.order_id = o.id
    join public.profiles p on p.id = o.buyer_id
    where o.access_basis = 'pay_later' and o.status <> 'cancelled'
      and c.settled_at is null and c.voided_at is null
    order by c.payment_due_at nulls last, o.created_at
    limit 500;
end;
$$;

-- ---------------------------------------------------------------------------
-- Scheduled job: reminders, then overdue suspension. Safe to repeat.
-- ---------------------------------------------------------------------------

create function public.process_payment_dues()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  item record;
  reminded integer := 0;
  overdue integer := 0;
  suspended integer := 0;
  tag text;
begin
  for item in
    select c.order_id, c.buyer_id, c.payment_due_at, o.order_number
    from public.order_charges c join public.orders o on o.id = c.order_id
    where c.settled_at is null and c.voided_at is null and o.access_basis = 'pay_later'
      and o.status in ('delivered', 'completed') and c.payment_due_at is not null
      and c.payment_due_at > now()
      and c.payment_due_at - make_interval(mins => private.pay_later_reminder_minutes()) <= now()
    order by c.payment_due_at
    limit 500
  loop
    if not exists (select 1 from public.notifications n
                   where n.dedupe_key = 'paylater-reminder:' || item.order_id) then
      perform private.notify(
        item.buyer_id, 'paylater.reminder',
        'Pay for DC-' || item.order_number || ' by ' || private.local_time(item.payment_due_at),
        'Payment is due in about ' || private.pay_later_reminder_minutes()
          || ' minutes. Late payment suspends pay later.',
        'paylater-reminder:' || item.order_id);
      reminded := reminded + 1;
    end if;
  end loop;

  for item in
    select c.order_id, c.buyer_id, c.payment_due_at, o.order_number
    from public.order_charges c join public.orders o on o.id = c.order_id
    where c.settled_at is null and c.voided_at is null and o.access_basis = 'pay_later'
      and o.status in ('delivered', 'completed') and c.payment_due_at is not null
      and c.payment_due_at <= now()
      -- A payment already submitted is being checked: not the buyer's delay.
      and not exists (select 1 from public.payments p
                      where p.order_id = c.order_id and p.status = 'pending')
    order by c.payment_due_at
    limit 500
  loop
    tag := 'DC-' || item.order_number;
    if not exists (select 1 from public.notifications n
                   where n.dedupe_key = 'paylater-overdue:' || item.order_id) then
      perform private.notify(
        item.buyer_id, 'paylater.overdue', 'Payment for ' || tag || ' is overdue',
        'Pay now. Pay later is suspended until overdue orders are paid.',
        'paylater-overdue:' || item.order_id);
      overdue := overdue + 1;
    end if;
    update public.pay_later_accounts
    set status = 'suspended', status_reason = left('Payment overdue for ' || tag, 500)
    where buyer_id = item.buyer_id and status = 'approved';
    if found then
      suspended := suspended + 1;
      perform private.alert_admins(
        'paylater.suspended', 'Pay later suspended: payment overdue',
        'A buyer did not pay ' || tag || ' on time. Their pay-later approval is suspended.',
        'paylater-suspended:' || item.order_id, array['email']);
    end if;
  end loop;
  return jsonb_build_object('reminded', reminded, 'overdue', overdue, 'suspended', suspended);
end;
$$;

revoke all on function
  private.pay_later_limit(), private.pay_later_due_minutes(), private.pay_later_reminder_minutes(),
  private.is_repeat_buyer(uuid), private.unpaid_pay_later(uuid), private.overdue_pay_later(uuid),
  private.start_payment_clock(),
  public.buyer_pay_later(), public.use_pay_later(uuid),
  public.admin_set_pay_later(uuid, text, text), public.admin_pay_later_accounts(),
  public.admin_unpaid_pay_later(), public.process_payment_dues()
  from public, anon, authenticated, service_role;
grant execute on function
  public.buyer_pay_later(), public.use_pay_later(uuid),
  public.admin_set_pay_later(uuid, text, text), public.admin_pay_later_accounts(),
  public.admin_unpaid_pay_later()
  to authenticated;
grant execute on function public.process_payment_dues() to service_role;
