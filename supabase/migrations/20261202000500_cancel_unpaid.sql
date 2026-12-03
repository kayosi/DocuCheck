-- Phase 7: an order nobody paid for, whose buyer deadline has passed, is
-- cancelled. Nothing is credited (nothing was received) and the unpaid charge is
-- voided, so it no longer counts as debt. A payment that was submitted and is
-- still being checked is left alone until it is decided.

create function public.cancel_unpaid_orders()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  item record;
  target public.orders%rowtype;
  cancelled integer := 0;
begin
  for item in
    select o.id from public.orders o
    where o.status = 'awaiting_payment' and o.buyer_deadline_at <= now()
      and not exists (select 1 from public.payments p
                      where p.order_id = o.id and p.status = 'pending')
    order by o.buyer_deadline_at
    limit 200
  loop
    select * into target from public.orders o where o.id = item.id for update;
    if target.status <> 'awaiting_payment' or target.buyer_deadline_at > now()
       or exists (select 1 from public.payments p
                  where p.order_id = item.id and p.status = 'pending') then
      continue;
    end if;
    perform private.cancel_with_credit(
      item.id, 'Payment was not received before the deadline');
    perform private.notify(
      target.buyer_id, 'order.cancelled',
      'DC-' || target.order_number || ' was cancelled',
      'Payment was not received before the deadline. Nothing was charged. '
        || 'If you paid, contact the administrator with your transaction ID.',
      'order-unpaid-cancelled:' || item.id);
    cancelled := cancelled + 1;
  end loop;
  return cancelled;
end;
$$;

revoke all on function public.cancel_unpaid_orders() from public, anon, authenticated, service_role;
grant execute on function public.cancel_unpaid_orders() to service_role;
