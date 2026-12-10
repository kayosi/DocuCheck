-- A repeat buyer can ask for pay later from the site. The administrator still
-- decides: approving uses the existing admin_set_pay_later, which applies the
-- repeat-buyer and overdue rules. A request is open until it is declined or the
-- buyer's account is approved after it was made.

create table public.pay_later_requests (
  id uuid primary key default gen_random_uuid(),
  buyer_id uuid not null references public.profiles (id) on delete restrict,
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  decided_by uuid references public.profiles (id) on delete restrict,
  decision_note text check (char_length(decision_note) <= 500),
  constraint pay_later_request_decision check ((decided_at is null) = (decided_by is null))
);
create unique index pay_later_one_open_request
  on public.pay_later_requests (buyer_id) where decided_at is null;
create index pay_later_requests_buyer_idx on public.pay_later_requests (buyer_id, created_at desc);

create trigger pay_later_requests_no_delete
  before delete on public.pay_later_requests
  for each row execute function private.reject_change();
create trigger pay_later_requests_no_truncate
  before truncate on public.pay_later_requests
  for each statement execute function private.reject_change();
create trigger pay_later_requests_protect
  before update on public.pay_later_requests
  for each row execute function private.protect_columns('id', 'buyer_id', 'created_at');
create trigger pay_later_requests_audit
  after insert or update on public.pay_later_requests
  for each row execute function private.audit_row('id');

alter table public.pay_later_requests enable row level security;
revoke all on public.pay_later_requests from anon, authenticated, service_role;

-- What the buyer's request button should show.
create function public.buyer_pay_later_request()
returns table (can_request boolean, is_open boolean, blocked_reason text, declined_note text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  caller uuid := private.require_buyer();
  acct public.pay_later_accounts%rowtype;
  last_req public.pay_later_requests%rowtype;
  open_now boolean := false;
  why text;
begin
  select * into acct from public.pay_later_accounts a where a.buyer_id = caller;
  select * into last_req from public.pay_later_requests r
  where r.buyer_id = caller order by r.created_at desc limit 1;
  if found and last_req.decided_at is null
     and not (acct.buyer_id is not null and acct.status = 'approved' and acct.approved_at >= last_req.created_at) then
    open_now := true;
  end if;

  if acct.buyer_id is not null and acct.status = 'approved' then
    why := 'Pay later is already approved';
  elsif acct.buyer_id is not null and acct.status = 'suspended' then
    why := 'Pay your late orders first';
  elsif not private.is_repeat_buyer(caller) then
    why := 'Pay later opens after your first paid order';
  elsif private.overdue_pay_later(caller) > 0 then
    why := 'Pay your overdue orders first';
  elsif not open_now and last_req.id is not null and last_req.decided_at is not null
        and last_req.decided_at > now() - interval '24 hours' then
    why := 'You can ask again 24 hours after the last answer';
  end if;

  return query select (why is null and not open_now), open_now, why,
    case when last_req.id is not null and last_req.decided_at is not null
              and last_req.decision_note is not null then last_req.decision_note end;
end;
$$;

create function public.buyer_request_pay_later()
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := private.require_buyer();
  state record;
  new_id uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended('paylater-request:' || caller::text, 0));
  select * into state from public.buyer_pay_later_request();
  if state.is_open then
    select r.id into new_id from public.pay_later_requests r
    where r.buyer_id = caller and r.decided_at is null;
    return new_id;
  end if;
  if not state.can_request then
    raise exception '%', state.blocked_reason using errcode = 'DC409';
  end if;
  -- A request left over from before an approval is closed, not reused.
  update public.pay_later_requests set decided_at = now(), decided_by = caller,
         decision_note = 'Closed: approved'
   where buyer_id = caller and decided_at is null;
  insert into public.pay_later_requests (buyer_id) values (caller) returning id into new_id;
  perform private.notify_admins(
    'payment.pay_later_requested', 'Pay-later request',
    'A repeat buyer asked for pay later. Open Pay later to decide.',
    'paylater-request:' || new_id::text);
  return new_id;
end;
$$;

create function public.admin_pay_later_requests()
returns table (
  request_id uuid, buyer_id uuid, buyer_name text, created_at timestamptz,
  paid_orders integer, unpaid integer, overdue integer
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_admin();
  return query
  select r.id, r.buyer_id, p.full_name, r.created_at,
         (select count(*)::integer from public.order_charges c
          join public.orders o on o.id = c.order_id
          where c.buyer_id = r.buyer_id and c.settled_at is not null and o.status <> 'cancelled'),
         private.unpaid_pay_later(r.buyer_id), private.overdue_pay_later(r.buyer_id)
  from public.pay_later_requests r
  join public.profiles p on p.id = r.buyer_id
  where r.decided_at is null
    and not exists (select 1 from public.pay_later_accounts a
                    where a.buyer_id = r.buyer_id and a.status = 'approved'
                      and a.approved_at >= r.created_at)
  order by r.created_at
  limit 100;
end;
$$;

create function public.admin_decline_pay_later_request(p_buyer_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  admin_id uuid := private.require_admin();
  reason text := private.require_note(p_reason);
  req uuid;
begin
  if char_length(reason) > 500 then
    raise exception 'Use 500 characters or fewer' using errcode = 'DC422';
  end if;
  select r.id into req from public.pay_later_requests r
  where r.buyer_id = p_buyer_id and r.decided_at is null for update;
  if req is null then
    raise exception 'There is no open request from this buyer' using errcode = 'DC404';
  end if;
  update public.pay_later_requests
     set decided_at = now(), decided_by = admin_id, decision_note = reason where id = req;
  perform private.notify(p_buyer_id, 'paylater.declined', 'Pay later was not approved',
    'Open an unpaid order to see why.', 'paylater-declined:' || req::text);
end;
$$;

revoke all on function
  public.buyer_pay_later_request(), public.buyer_request_pay_later(),
  public.admin_pay_later_requests(), public.admin_decline_pay_later_request(uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function
  public.buyer_pay_later_request(), public.buyer_request_pay_later(),
  public.admin_pay_later_requests(), public.admin_decline_pay_later_request(uuid, text)
  to authenticated;
