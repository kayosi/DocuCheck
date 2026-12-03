-- Claims: how a buyer reports a problem, how a checker answers, and how the
-- administrator decides. Lock order: the checker's seller_profiles row, the
-- order, the claim, then money.

create function private.suspend_pending_claim(p_seller_id uuid, p_order_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  number bigint;
begin
  select o.order_number into number from public.orders o where o.id = p_order_id;
  update public.seller_profiles
  set status = 'suspended', suspended_at = now(),
      suspension_reason = 'Suspended while a serious claim about DC-' || number
        || ' is investigated.'
  where user_id = p_seller_id and status = 'active';
  if found then
    perform private.log_decision(
      'seller.suspended_pending_claim', 'seller_profiles', p_seller_id,
      jsonb_build_object('order_id', p_order_id));
    perform private.notify(
      p_seller_id, 'account.suspended', 'Your checker account is suspended',
      'A serious claim about DC-' || number
        || ' is being investigated. The administrator will contact you.',
      'claim-suspended:' || p_seller_id || ':' || p_order_id);
  end if;
end;
$$;

-- Sends a claim to the administrator as a serious matter.
create function private.escalate_claim(p_claim_id uuid, p_role text, p_note text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  item public.claims%rowtype;
  number bigint;
begin
  update public.claims set status = 'escalated', severity = 'serious'
  where id = p_claim_id and status in ('open', 'seller_responded', 'corrected')
  returning * into item;
  if not found then
    return;
  end if;
  select o.order_number into number from public.orders o where o.id = item.order_id;
  perform private.claim_event(p_claim_id, p_role, 'Sent to the administrator', p_note);
  perform private.alert_admins(
    'claim.escalated',
    'Claim needs a decision: ' || private.claim_label(item.category)
      || coalesce(' on DC-' || number, ''),
    coalesce(p_note, 'Open the claim to decide.'),
    'claim-escalated:' || p_claim_id);
  perform private.sync_earning_hold(item.order_id);
end;
$$;

-- A case the system opens itself: an unmatched payment, a failing channel.
-- One open case per key. Returns null when one is already open.
create function private.open_system_case(
  p_category public.claim_category, p_buyer_id uuid, p_order_id uuid, p_key text,
  p_description text, p_channels text[] default array['email', 'telegram']
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  new_id uuid;
begin
  if exists (
    select 1 from public.claims c
    where c.reference_key = p_key and private.claim_is_open(c.status)
  ) then
    return null;
  end if;
  begin
    insert into public.claims
      (order_id, buyer_id, seller_id, category, severity, status, description, source,
       reference_key)
    values
      (p_order_id, p_buyer_id, null, p_category, 'serious', 'escalated',
       left(p_description, 4000), 'system', p_key)
    returning id into new_id;
  exception when unique_violation then
    return null;
  end;
  perform private.claim_event(new_id, 'system', 'Opened automatically', null);
  perform private.alert_admins(
    'claim.system', 'Needs attention: ' || private.claim_label(p_category),
    left(p_description, 500), 'claim-system:' || new_id, p_channels);
  return new_id;
end;
$$;

-- For the application server to report a fault it cannot fix by itself. The
-- same fault is raised once an hour at most.
create function public.record_system_fault(p_key text, p_summary text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  reference text;
begin
  if p_key is null or p_key !~ '^[a-z0-9:_.-]{3,100}$' then
    raise exception 'Invalid fault key' using errcode = 'DC422';
  end if;
  reference := 'fault:' || p_key;
  if exists (
    select 1 from public.claims c
    where c.reference_key = reference
      and (private.claim_is_open(c.status) or c.resolved_at > now() - interval '1 hour')
  ) then
    return false;
  end if;
  return private.open_system_case(
    'system_fault', null, null, reference,
    coalesce(nullif(left(p_summary, 500), ''), 'A fault was reported by the server.'))
    is not null;
end;
$$;

-- ---------------------------------------------------------------------------
-- Buyer
-- ---------------------------------------------------------------------------

create function public.open_claim(
  p_category public.claim_category, p_description text, p_order_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := private.require_buyer();
  description text := btrim(coalesce(p_description, ''));
  target public.orders%rowtype;
  seller uuid;
  new_id uuid;
  problem text;
  standard boolean := p_category in ('missing_report', 'incorrect_report', 'quality', 'other');
  status public.claim_status := 'escalated';
  severity public.claim_severity := 'serious';
  due timestamptz;
  reference text;
begin
  if p_category is null or p_category = 'system_fault' then
    raise exception 'Choose what the problem is about' using errcode = 'DC422';
  end if;
  if char_length(description) not between 10 and 2000 then
    raise exception 'Describe the problem in 10 to 2000 characters' using errcode = 'DC422';
  end if;
  if (
    select count(*) from public.claims c
    where c.buyer_id = caller and c.opened_at > now() - interval '24 hours'
  ) >= 10 then
    raise exception 'Too many reports today. Wait or contact the administrator'
      using errcode = 'DC429';
  end if;

  if p_category in ('payment_problem', 'cash_refund_demand') then
    if p_order_id is not null then
      perform 1 from public.orders o where o.id = p_order_id and o.buyer_id = caller;
      if not found then
        raise exception 'Order not found' using errcode = 'DC404';
      end if;
    end if;
    begin
      insert into public.claims
        (order_id, buyer_id, seller_id, category, severity, status, description, source)
      values (p_order_id, caller, null, p_category, 'serious', 'escalated', description, 'buyer')
      returning id into new_id;
    exception when unique_violation then
      raise exception 'You already have an open report of this kind' using errcode = 'DC409';
    end;
    perform private.claim_event(new_id, 'buyer', 'Reported', null);
    reference := case when p_order_id is null then ''
                      else ' on DC-' || (select o.order_number from public.orders o
                                         where o.id = p_order_id) end;
    perform private.alert_admins(
      'claim.opened', private.claim_label(p_category) || reference,
      left(description, 500), 'claim-opened:' || new_id);
    return new_id;
  end if;

  if p_order_id is null then
    raise exception 'Choose the order this is about' using errcode = 'DC422';
  end if;
  -- The checker who held the file, however the order stands now.
  select a.seller_id into seller from public.order_assignments a
  join public.orders o on o.id = a.order_id
  where a.order_id = p_order_id and o.buyer_id = caller
  order by (a.released_at is null) desc, a.assigned_at desc limit 1;
  if seller is null then
    raise exception 'Order not found' using errcode = 'DC404';
  end if;
  perform 1 from public.seller_profiles s where s.user_id = seller for update;
  select * into target from public.orders o
  where o.id = p_order_id and o.buyer_id = caller for update;

  if standard then
    problem := private.contact_problem(description);
    if problem is not null then
      raise exception 'Remove % from your description', problem using errcode = 'DC422';
    end if;
    if target.status <> 'delivered' or target.review_ends_at is null
       or target.review_ends_at < now() or target.assigned_seller_id is distinct from seller then
      raise exception 'The time to report a problem with these reports has ended. Contact the administrator'
        using errcode = 'DC409';
    end if;
    status := 'open';
    severity := 'standard';
    due := now() + make_interval(mins => private.response_minutes());
  elsif p_category = 'suspected_fake_report' then
    if target.status not in ('delivered', 'completed')
       or target.delivered_at < now() - interval '30 days'
       or target.assigned_seller_id is distinct from seller then
      raise exception 'This order has no recent reports to report' using errcode = 'DC409';
    end if;
  end if;

  begin
    insert into public.claims
      (order_id, buyer_id, seller_id, category, severity, status, description,
       seller_response_due_at, source)
    values (p_order_id, caller, seller, p_category, severity, status, description, due, 'buyer')
    returning id into new_id;
  exception when unique_violation then
    raise exception 'You already have an open report of this kind for this order'
      using errcode = 'DC409';
  end;
  perform private.claim_event(new_id, 'buyer', 'Reported', null);
  reference := 'DC-' || target.order_number;

  if standard then
    perform private.notify(
      seller, 'claim.opened', 'The buyer reported a problem with ' || reference,
      'Send corrected reports or disagree by ' || private.local_time(due) || '.',
      'claim-opened:' || new_id);
    perform private.notify(
      caller, 'claim.opened', 'Your report about ' || reference || ' was sent',
      'The checker has ' || private.response_minutes() || ' minutes to correct it or disagree.',
      'claim-opened-buyer:' || new_id);
  else
    perform private.suspend_pending_claim(seller, p_order_id);
    perform private.sync_earning_hold(p_order_id);
    perform private.alert_admins(
      'claim.opened', private.claim_label(p_category) || ' on ' || reference,
      left(description, 500), 'claim-opened:' || new_id);
    perform private.notify(
      caller, 'claim.opened', 'Your report about ' || reference || ' was sent',
      'The administrator will investigate and write to you.',
      'claim-opened-buyer:' || new_id);
  end if;
  return new_id;
end;
$$;

-- The buyer is satisfied: with the corrected reports, or withdrawing the report.
create function public.close_claim_as_buyer(p_claim_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := private.require_buyer();
  item public.claims%rowtype;
begin
  select * into item from public.claims c where c.id = p_claim_id and c.buyer_id = caller;
  if not found or item.seller_id is null then
    raise exception 'Claim not found' using errcode = 'DC404';
  end if;
  perform 1 from public.seller_profiles s where s.user_id = item.seller_id for update;
  perform 1 from public.orders o where o.id = item.order_id for update;
  select * into item from public.claims c where c.id = p_claim_id for update;
  if item.category not in ('missing_report', 'incorrect_report', 'quality', 'other')
     or item.status not in ('open', 'corrected') then
    raise exception 'This report cannot be closed here' using errcode = 'DC409';
  end if;
  update public.claims
  set status = case when item.status = 'corrected' then 'resolved' else 'withdrawn' end::public.claim_status,
      resolved_at = now(), resolved_by = caller,
      resolution_note = case when item.status = 'corrected'
        then 'The buyer accepted the corrected reports' else 'The buyer withdrew the report' end
  where id = p_claim_id;
  perform private.claim_event(p_claim_id, 'buyer', 'Closed by the buyer');
  if not private.has_open_report_claim(item.order_id) then
    perform private.complete_order(item.order_id, 'The buyer closed the report');
  end if;
end;
$$;

-- The corrected reports did not fix it. The administrator decides.
create function public.reject_correction(p_claim_id uuid, p_note text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := private.require_buyer();
  item public.claims%rowtype;
  note text := btrim(coalesce(p_note, ''));
  problem text;
begin
  if char_length(note) not between 10 and 1000 then
    raise exception 'Describe what is still wrong in 10 to 1000 characters'
      using errcode = 'DC422';
  end if;
  select * into item from public.claims c where c.id = p_claim_id and c.buyer_id = caller;
  if not found or item.seller_id is null then
    raise exception 'Claim not found' using errcode = 'DC404';
  end if;
  perform 1 from public.seller_profiles s where s.user_id = item.seller_id for update;
  perform 1 from public.orders o where o.id = item.order_id for update;
  select * into item from public.claims c where c.id = p_claim_id for update;
  if item.status <> 'corrected'
     or not exists (select 1 from public.orders o
                    where o.id = item.order_id and o.review_ends_at >= now()) then
    raise exception 'The time to answer has ended' using errcode = 'DC409';
  end if;
  perform private.escalate_claim(p_claim_id, 'buyer', note);
end;
$$;

-- ---------------------------------------------------------------------------
-- Checker
-- ---------------------------------------------------------------------------

-- The checker disagrees with a complaint, or adds a statement to a serious one.
create function public.respond_to_claim(p_claim_id uuid, p_note text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := auth.uid();
  item public.claims%rowtype;
  note text := private.require_note(p_note);
  problem text := private.contact_problem(btrim(coalesce(p_note, '')));
  number bigint;
begin
  if private.my_role() is distinct from 'seller' then
    raise exception 'Only a checker can do this' using errcode = 'DC403';
  end if;
  if problem is not null then
    raise exception 'Remove % from your answer', problem using errcode = 'DC422';
  end if;
  select * into item from public.claims c where c.id = p_claim_id and c.seller_id = caller;
  if not found then
    raise exception 'Claim not found' using errcode = 'DC404';
  end if;
  perform 1 from public.seller_profiles s where s.user_id = caller for update;
  perform 1 from public.orders o where o.id = item.order_id for update;
  select * into item from public.claims c where c.id = p_claim_id for update;
  select o.order_number into number from public.orders o where o.id = item.order_id;

  if item.category in ('missing_report', 'incorrect_report', 'quality', 'other')
     and item.status = 'open' and item.seller_action is null
     and item.seller_response_due_at > now() then
    update public.claims
    set status = 'seller_responded', severity = 'serious', seller_action = 'disagreed',
        seller_response = note, seller_responded_at = now()
    where id = item.id;
    perform private.claim_event(item.id, 'seller', 'Disagreed with the report', note);
    perform private.sync_earning_hold(item.order_id);
    perform private.alert_admins(
      'claim.disagreed', 'Checker disagrees with a complaint on DC-' || number,
      left(note, 500), 'claim-disagreed:' || item.id);
    perform private.notify(
      item.buyer_id, 'claim.disagreed', 'The checker disagrees about DC-' || number,
      'The administrator will review both sides and write to you.',
      'claim-disagreed-buyer:' || item.id);
  elsif item.status = 'escalated' and item.seller_action is null then
    update public.claims
    set seller_action = 'disagreed', seller_response = note, seller_responded_at = now()
    where id = item.id;
    perform private.claim_event(item.id, 'seller', 'Sent a statement', note);
    perform private.notify_admins(
      'claim.statement', 'Checker statement on DC-' || number, left(note, 500),
      'claim-statement:' || item.id);
  else
    raise exception 'This claim is not waiting for your answer' using errcode = 'DC409';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Administrator
-- ---------------------------------------------------------------------------

-- action: reject, refund, uphold, send_back or close.
create function public.admin_resolve_claim(p_claim_id uuid, p_action text, p_note text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  admin_id uuid := private.require_admin();
  note text := private.require_note(p_note);
  item public.claims%rowtype;
  target public.orders%rowtype;
  number bigint;
  seller_visible boolean;
  credited bigint;
  label text;
begin
  if p_action is null or p_action not in ('reject', 'refund', 'uphold', 'send_back', 'close') then
    raise exception 'Choose a decision' using errcode = 'DC422';
  end if;
  select * into item from public.claims c where c.id = p_claim_id;
  if not found then
    raise exception 'Claim not found' using errcode = 'DC404';
  end if;
  if item.seller_id is not null then
    perform 1 from public.seller_profiles s where s.user_id = item.seller_id for update;
  end if;
  if item.order_id is not null then
    select * into target from public.orders o where o.id = item.order_id for update;
    number := target.order_number;
  end if;
  select * into item from public.claims c where c.id = p_claim_id for update;
  if not private.claim_is_open(item.status) then
    raise exception 'This claim is already closed' using errcode = 'DC409';
  end if;
  seller_visible := item.seller_id is not null;

  if p_action = 'close' then
    if item.seller_id is not null then
      raise exception 'Use reject, refund or uphold for a checker''s claim'
        using errcode = 'DC409';
    end if;
    update public.claims
    set status = 'resolved', resolved_by = admin_id, resolved_at = now(), resolution_note = note
    where id = item.id;
    label := 'Closed';
  elsif p_action = 'reject' then
    if item.seller_id is null then
      raise exception 'Close this claim instead' using errcode = 'DC409';
    end if;
    update public.claims
    set status = 'rejected', resolved_by = admin_id, resolved_at = now(), resolution_note = note
    where id = item.id;
    label := 'Rejected';
  elsif p_action = 'send_back' then
    if item.category not in ('missing_report', 'incorrect_report', 'quality', 'other')
       or target.status <> 'delivered'
       or not private.is_active_seller(item.seller_id) then
      raise exception 'The checker cannot be asked to correct this one' using errcode = 'DC409';
    end if;
    update public.claims
    set status = 'open', severity = 'standard', seller_action = null, seller_responded_at = null,
        seller_response_due_at = now() + make_interval(mins => private.response_minutes())
    where id = item.id;
    label := 'Sent back to the checker';
  elsif p_action = 'refund' then
    if item.order_id is null or item.seller_id is null then
      raise exception 'Refund applies to a claim about an order' using errcode = 'DC409';
    end if;
    if target.status not in ('available', 'assigned', 'delivered') then
      raise exception 'This order is %. Use uphold, then adjust the buyer''s credit', target.status
        using errcode = 'DC409';
    end if;
    if exists (select 1 from public.payments p
               where p.order_id = item.order_id and p.status = 'pending') then
      raise exception 'Verify or reject the pending payment first' using errcode = 'DC409';
    end if;
    update public.claims
    set status = 'upheld', resolved_by = admin_id, resolved_at = now(), resolution_note = note
    where id = item.id;
    credited := private.cancel_with_credit(item.order_id, 'Refunded after a claim');
    label := case when credited > 0
      then 'Upheld. ' || private.kes_label(credited) || ' was added to the buyer''s credit'
      else 'Upheld. Nothing was owed by the buyer' end;
  else -- uphold
    if item.seller_id is null then
      raise exception 'Close this claim instead' using errcode = 'DC409';
    end if;
    if target.status = 'delivered' then
      raise exception 'Choose refund or send back for an order that is still delivered'
        using errcode = 'DC409';
    end if;
    update public.claims
    set status = 'upheld', resolved_by = admin_id, resolved_at = now(), resolution_note = note
    where id = item.id;
    -- An earning not yet paid out is not owed for work found at fault.
    update public.seller_earnings set status = 'voided', hold_reason = null
    where order_id = item.order_id and status in ('pending', 'payable', 'held');
    label := 'Upheld';
  end if;

  perform private.claim_event(item.id, 'admin', label, note);
  perform private.log_decision(
    'claim.resolved', 'claims', item.id,
    jsonb_build_object('action', p_action, 'category', item.category, 'note', note));
  perform private.sync_earning_hold(item.order_id);

  -- A rejected or closed claim must not leave the order waiting.
  if p_action = 'reject' and target.status = 'delivered'
     and not private.has_open_report_claim(item.order_id) then
    perform private.complete_order(item.order_id, 'The claim was rejected');
  end if;

  if item.buyer_id is not null then
    perform private.notify(
      item.buyer_id, 'claim.resolved',
      'Your report' || coalesce(' about DC-' || number, '') || ' has a decision',
      label || '. ' || note, 'claim-resolved-buyer:' || item.id || ':' || p_action);
  end if;
  if seller_visible and item.category not in ('payment_problem', 'cash_refund_demand') then
    perform private.notify(
      item.seller_id, 'claim.resolved',
      'A claim on DC-' || number || ' has a decision',
      split_part(label, '.', 1) || '. ' || note,
      'claim-resolved-seller:' || item.id || ':' || p_action);
  end if;
end;
$$;

-- A cancelled order has nothing left to correct.
create function private.close_claims_on_cancel()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  item record;
begin
  for item in
    update public.claims c
    set status = 'resolved', resolved_at = now(),
        resolution_note = 'The order was cancelled'
    where c.order_id = new.id
      and c.category in ('missing_report', 'incorrect_report', 'quality', 'other')
      and c.status in ('open', 'seller_responded', 'corrected', 'escalated')
    returning c.id
  loop
    perform private.claim_event(item.id, 'system', 'Closed: the order was cancelled');
  end loop;
  return null;
end;
$$;

create trigger orders_close_claims
  after update of status on public.orders
  for each row
  when (new.status = 'cancelled' and old.status <> 'cancelled')
  execute function private.close_claims_on_cancel();

-- ---------------------------------------------------------------------------
-- Payment problems surface as cases for the administrator
-- ---------------------------------------------------------------------------

create function private.payment_case_trigger()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  number bigint;
begin
  select o.order_number into number from public.orders o where o.id = new.order_id;
  if new.status = 'mismatch' and (tg_op = 'INSERT' or old.status <> 'mismatch') then
    perform private.open_system_case(
      'payment_problem', new.buyer_id, new.order_id, 'payment-mismatch:' || new.id,
      'A payment submitted for DC-' || number || ' does not match the transaction on record '
        || '(amount, currency, receiver or time). The order stays locked. Review the payment.');
  elsif tg_op = 'UPDATE' and old.status in ('pending', 'mismatch')
        and new.status in ('verified', 'rejected') then
    update public.claims
    set status = 'resolved', resolved_at = now(),
        resolution_note = 'The payment was ' || new.status
    where reference_key in ('payment-mismatch:' || new.id, 'payment-pending:' || new.id)
      and status in ('open', 'seller_responded', 'corrected', 'escalated');
  end if;
  return null;
end;
$$;

create trigger payments_cases
  after insert or update of status on public.payments
  for each row execute function private.payment_case_trigger();

create function private.duplicate_payment_case_trigger()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  target public.orders%rowtype;
begin
  select * into target from public.orders o where o.id = new.entity_id::uuid;
  if found then
    perform private.open_system_case(
      'payment_problem', target.buyer_id, target.id, 'payment-duplicate:' || target.id,
      'A transaction ID already used was submitted again for DC-' || target.order_number
        || '. Nothing was unlocked. Check whether this was a mistake or an attempt to reuse a payment.');
  end if;
  return null;
end;
$$;

create trigger audit_duplicate_payment_case
  after insert on public.audit_logs
  for each row when (new.action = 'payment.duplicate_attempt' and new.entity_type = 'orders')
  execute function private.duplicate_payment_case_trigger();

-- Looks for payment trouble nobody has reported. Run it with the deadline job.
create function public.raise_payment_cases()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  raised integer := 0;
  item record;
begin
  for item in
    select p.id, p.buyer_id, p.order_id, o.order_number
    from public.payments p join public.orders o on o.id = p.order_id
    where p.status = 'pending' and p.created_at < now() - interval '30 minutes'
    order by p.created_at limit 50
  loop
    if private.open_system_case(
         'payment_problem', item.buyer_id, item.order_id, 'payment-pending:' || item.id,
         'A payment for DC-' || item.order_number
           || ' has waited more than 30 minutes for verification.') is not null then
      raised := raised + 1;
    end if;
  end loop;

  for item in
    select t.id, t.currency, t.amount from public.unused_payment_records t
    where t.created_at < now() - interval '30 minutes' and not t.claimed_by_pending_payment
    order by t.created_at limit 50
  loop
    -- Raised once per record, even after it is closed.
    if not exists (select 1 from public.claims c
                   where c.reference_key = 'payment-unclaimed:' || item.id)
       and private.open_system_case(
         'payment_problem', null, null, 'payment-unclaimed:' || item.id,
         'Money was received (' || item.currency || ' ' || item.amount::text
           || ') that no order has claimed for more than 30 minutes.') is not null then
      raised := raised + 1;
    end if;
  end loop;

  if exists (
    select 1 from public.provider_sync_state s
    where s.last_error is not null and s.last_attempt_at > now() - interval '30 minutes'
      and coalesce(s.last_success_at, '-infinity') < now() - interval '30 minutes'
  ) and private.open_system_case(
    'system_fault', null, null, 'provider-sync:binance_pay',
    'Automatic payment checking has been failing for more than 30 minutes. '
      || 'Payments can still be verified by hand.') is not null then
    raised := raised + 1;
  end if;
  return raised;
end;
$$;

-- ---------------------------------------------------------------------------
-- Reading
-- ---------------------------------------------------------------------------

create function public.buyer_claims(p_order_id uuid default null)
returns table (
  claim_id uuid,
  order_id uuid,
  order_number bigint,
  category public.claim_category,
  status public.claim_status,
  description text,
  seller_action text,
  seller_response_due_at timestamptz,
  resolution_note text,
  opened_at timestamptz,
  resolved_at timestamptz,
  review_ends_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select c.id, c.order_id, o.order_number, c.category, c.status, c.description,
         c.seller_action, c.seller_response_due_at, c.resolution_note, c.opened_at,
         c.resolved_at, o.review_ends_at
  from public.claims c
  left join public.orders o on o.id = c.order_id
  where c.buyer_id = private.active_uid()
    and (p_order_id is null or c.order_id = p_order_id)
  order by c.opened_at desc
  limit 50;
$$;

-- Never the buyer's identity, and never a payment matter.
create function public.seller_claims(p_order_id uuid default null)
returns table (
  claim_id uuid,
  order_id uuid,
  order_number bigint,
  category public.claim_category,
  status public.claim_status,
  description text,
  seller_action text,
  seller_response_due_at timestamptz,
  seller_response text,
  resolution_note text,
  opened_at timestamptz,
  resolved_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select c.id, c.order_id, o.order_number, c.category, c.status,
         case when c.category in ('missing_report', 'incorrect_report', 'quality', 'other')
              then c.description end,
         c.seller_action, c.seller_response_due_at, c.seller_response, c.resolution_note,
         c.opened_at, c.resolved_at
  from public.claims c
  join public.orders o on o.id = c.order_id
  where c.seller_id = auth.uid()
    and private.my_role() = 'seller'
    and c.category not in ('payment_problem', 'cash_refund_demand', 'system_fault')
    and (p_order_id is null or c.order_id = p_order_id)
  order by c.opened_at desc
  limit 50;
$$;

revoke all on function
  private.suspend_pending_claim(uuid, uuid),
  private.escalate_claim(uuid, text, text),
  private.open_system_case(public.claim_category, uuid, uuid, text, text, text[]),
  private.close_claims_on_cancel(),
  private.payment_case_trigger(),
  private.duplicate_payment_case_trigger(),
  public.record_system_fault(text, text),
  public.raise_payment_cases(),
  public.open_claim(public.claim_category, text, uuid),
  public.close_claim_as_buyer(uuid),
  public.reject_correction(uuid, text),
  public.respond_to_claim(uuid, text),
  public.admin_resolve_claim(uuid, text, text),
  public.buyer_claims(uuid),
  public.seller_claims(uuid)
  from public, anon, authenticated, service_role;

grant execute on function
  public.open_claim(public.claim_category, text, uuid),
  public.close_claim_as_buyer(uuid),
  public.reject_correction(uuid, text),
  public.respond_to_claim(uuid, text),
  public.admin_resolve_claim(uuid, text, text),
  public.buyer_claims(uuid),
  public.seller_claims(uuid)
  to authenticated;

grant execute on function
  public.record_system_fault(text, text),
  public.raise_payment_cases()
  to service_role;
