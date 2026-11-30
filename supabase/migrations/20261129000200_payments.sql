-- Payment verification, website credit and cash refunds.
--
-- A payment is verified only against a trusted record of money received: one
-- fetched from the payment provider, or one an administrator read from the
-- receiving account. A screenshot is supporting evidence and verifies nothing.
--
-- Three concerns are kept apart:
--   verification  is this money real, and is it what was asked for?
--   settlement    what the order does once it is funded (private.settle_order)
--   bookkeeping   the financial journal, written by triggers (next migration)

-- ---------------------------------------------------------------------------
-- Payment methods say how they are checked
-- ---------------------------------------------------------------------------

alter table public.payment_methods
  add column provider text not null default 'manual'
    check (provider in ('manual', 'binance_pay')),
  add constraint payment_methods_binance_shape check (
    provider <> 'binance_pay' or (currency = 'USDT' and receiver ~ '^[0-9]{4,20}$')
  );

create trigger payment_methods_protect_provider
  before update on public.payment_methods
  for each row execute function private.protect_columns('provider');

-- ---------------------------------------------------------------------------
-- What the buyer was asked to pay
-- ---------------------------------------------------------------------------

-- A snapshot of one way to pay one order: the amount and where to send it.
-- Rows are never edited; a changed amount or account supersedes them.
create table public.payment_requests (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders (id) on delete restrict,
  buyer_id uuid not null references public.profiles (id) on delete restrict,
  payment_method_id uuid not null references public.payment_methods (id) on delete restrict,
  provider text not null,
  method_name text not null,
  currency public.currency_code not null,
  receiver text not null,
  instructions text not null,
  -- The part of the price this payment settles, and the rate it was converted at.
  settles_kes_cents bigint not null check (settles_kes_cents > 0),
  kes_per_usdt numeric(12, 4) not null check (kes_per_usdt > 0),
  amount numeric(20, 6) not null,
  created_at timestamptz not null default now(),
  superseded_at timestamptz,
  constraint payment_requests_amount_matches check (
    amount = case currency
      when 'KES' then settles_kes_cents::numeric / 100
      else private.kes_cents_to_usdt(settles_kes_cents, kes_per_usdt)
    end
  )
);

create unique index payment_requests_one_current
  on public.payment_requests (order_id, currency) where superseded_at is null;
create index payment_requests_order_idx on public.payment_requests (order_id, created_at desc);

create trigger payment_requests_protect
  before update on public.payment_requests
  for each row execute function private.protect_columns(
    'order_id', 'buyer_id', 'payment_method_id', 'provider', 'method_name', 'currency',
    'receiver', 'instructions', 'settles_kes_cents', 'kes_per_usdt', 'amount', 'created_at'
  );
create trigger payment_requests_no_delete
  before delete on public.payment_requests
  for each row execute function private.reject_change();

-- Brings an order's payment instructions in line with what it still owes and
-- with the current payment methods.
create function private.open_payment_requests(p_order_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  charge public.order_charges%rowtype;
  outstanding bigint := 0;
begin
  -- Order first, then charge: the same locking order as every other writer.
  perform 1 from public.orders o where o.id = p_order_id for update;
  select * into charge from public.order_charges c
  where c.order_id = p_order_id for update;
  if found and charge.settled_at is null and charge.voided_at is null then
    outstanding := charge.price_kes_cents - charge.credit_applied_kes_cents;
  end if;

  update public.payment_requests r
  set superseded_at = now()
  where r.order_id = p_order_id and r.superseded_at is null
    and (
      r.settles_kes_cents <> outstanding
      or not exists (
        select 1 from public.payment_methods m
        where m.id = r.payment_method_id and m.retired_at is null
      )
    );

  if outstanding > 0 then
    insert into public.payment_requests
      (order_id, buyer_id, payment_method_id, provider, method_name, currency,
       receiver, instructions, settles_kes_cents, kes_per_usdt, amount)
    select p_order_id, charge.buyer_id, m.id, m.provider, m.name, m.currency,
           m.receiver, m.instructions, outstanding, charge.kes_per_usdt,
           case m.currency
             when 'KES' then outstanding::numeric / 100
             else private.kes_cents_to_usdt(outstanding, charge.kes_per_usdt)
           end
    from public.payment_methods m
    where m.retired_at is null
      and not exists (
        select 1 from public.payment_requests r
        where r.order_id = p_order_id and r.currency = m.currency
          and r.superseded_at is null
      );
  end if;
end;
$$;

create function private.open_requests_for_new_charge()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.open_payment_requests(new.order_id);
  return null;
end;
$$;

create trigger order_charges_open_requests
  after insert on public.order_charges
  for each row execute function private.open_requests_for_new_charge();

create function private.reopen_unpaid_payment_requests()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  target uuid;
begin
  for target in
    select c.order_id from public.order_charges c
    join public.orders o on o.id = c.order_id and o.status <> 'cancelled'
    where c.settled_at is null and c.voided_at is null
    order by c.order_id
  loop
    perform private.open_payment_requests(target);
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- Trusted records of money received
-- ---------------------------------------------------------------------------

create table public.provider_transactions (
  id uuid primary key default gen_random_uuid(),
  provider text not null check (provider in ('manual', 'binance_pay')),
  transaction_id text not null check (transaction_id ~ '^[A-Za-z0-9._:-]{4,128}$'),
  currency text not null check (currency ~ '^[A-Z0-9]{2,12}$'),
  amount numeric(24, 8) not null check (amount > 0),
  receiver text not null check (char_length(receiver) between 3 and 200),
  paid_at timestamptz not null,
  source public.verification_source not null,
  payer_name text check (char_length(payer_name) <= 200),
  note text check (char_length(note) <= 500),
  recorded_by uuid references public.profiles (id) on delete restrict,
  created_at timestamptz not null default now(),
  constraint provider_transactions_origin check (
    case source
      when 'admin_manual' then recorded_by is not null and provider = 'manual'
      else provider <> 'manual'
    end
  )
);

-- One record per transaction id, whatever its source or letter case.
create unique index provider_transactions_id_unique
  on public.provider_transactions (lower(transaction_id));
create index provider_transactions_paid_idx on public.provider_transactions (paid_at desc);

create trigger provider_transactions_append_only
  before update or delete on public.provider_transactions
  for each row execute function private.reject_change();
create trigger provider_transactions_no_truncate
  before truncate on public.provider_transactions
  for each statement execute function private.reject_change();
create trigger provider_transactions_audit
  after insert on public.provider_transactions
  for each row execute function private.audit_row('id');

-- Each record of money can be used once: for one order payment, or as credit.
create table public.provider_transaction_uses (
  record_id uuid primary key references public.provider_transactions (id) on delete restrict,
  used_as text not null check (used_as in ('order_payment', 'buyer_credit')),
  buyer_id uuid not null references public.profiles (id) on delete restrict,
  payment_id uuid unique references public.payments (id) on delete restrict,
  created_at timestamptz not null default now(),
  constraint provider_transaction_uses_shape check (
    (used_as = 'order_payment') = (payment_id is not null)
  )
);

create trigger provider_transaction_uses_append_only
  before update or delete on public.provider_transaction_uses
  for each row execute function private.reject_change();
create trigger provider_transaction_uses_no_truncate
  before truncate on public.provider_transaction_uses
  for each statement execute function private.reject_change();

alter table public.payments
  add column request_id uuid references public.payment_requests (id) on delete restrict,
  add column provider_record_id uuid
    references public.provider_transactions (id) on delete restrict;

create trigger payments_protect_request
  before update on public.payments
  for each row execute function private.protect_columns('request_id');

create unique index payments_one_pending_per_order
  on public.payments (order_id) where status = 'pending';

-- No path, including a direct write by the application server, can mark a
-- payment verified without a record that matches it.
create function private.require_trusted_record()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  money public.provider_transactions%rowtype;
  ordered_at timestamptz;
begin
  select * into money from public.provider_transactions t
  where t.id = new.provider_record_id;
  select o.created_at into ordered_at from public.orders o where o.id = new.order_id;
  if money.id is null
     or lower(money.transaction_id) <> lower(new.provider_transaction_id)
     or money.currency <> new.currency::text
     or money.amount <> new.expected_amount
     or lower(money.receiver) <> lower(new.expected_receiver)
     or money.source is distinct from new.verification_source
     or money.paid_at is distinct from new.paid_at
     or money.paid_at < ordered_at - interval '5 minutes' then
    raise exception 'A verified payment needs a matching trusted payment record'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

create trigger payments_require_record
  before insert or update on public.payments
  for each row
  when (new.status = 'verified')
  execute function private.require_trusted_record();

create function private.consume_record_for_payment()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.provider_transaction_uses (record_id, used_as, buyer_id, payment_id)
  values (new.provider_record_id, 'order_payment', new.buyer_id, new.id);
  return null;
end;
$$;

create trigger payments_consume_record
  after insert or update on public.payments
  for each row
  when (new.status = 'verified')
  execute function private.consume_record_for_payment();

-- An administrator's decision on a mismatched payment that needs no money moved.
create table public.payment_reviews (
  payment_id uuid primary key references public.payments (id) on delete restrict,
  note text not null check (char_length(note) between 5 and 1000),
  reviewed_by uuid not null references public.profiles (id) on delete restrict,
  created_at timestamptz not null default now()
);

create trigger payment_reviews_append_only
  before update or delete on public.payment_reviews
  for each row execute function private.reject_change();
create trigger payment_reviews_audit
  after insert on public.payment_reviews
  for each row execute function private.audit_row('payment_id');

-- ---------------------------------------------------------------------------
-- Credit entries: money converted to credit, and cash refunds
-- ---------------------------------------------------------------------------

alter table public.credit_ledger
  add column provider_record_id uuid
    references public.provider_transactions (id) on delete restrict,
  add column refund_method text
    check (refund_method in ('mpesa', 'binance', 'bank', 'cash', 'other'));

alter table public.credit_ledger drop constraint credit_ledger_entry_rules;
alter table public.credit_ledger add constraint credit_ledger_entry_rules check (
  case entry_type
    when 'cancellation_credit' then amount_kes_cents > 0 and order_id is not null
    when 'order_spend' then amount_kes_cents < 0 and order_id is not null
    when 'cash_refund' then
      amount_kes_cents < 0 and external_reference is not null and created_by is not null
    when 'admin_adjustment' then note is not null and created_by is not null
    when 'payment_credit' then
      amount_kes_cents > 0 and provider_record_id is not null
      and note is not null and created_by is not null
    else false
  end
);

-- The same refund cannot be recorded twice.
create unique index credit_ledger_refund_reference_unused
  on public.credit_ledger (lower(external_reference)) where entry_type = 'cash_refund';

create function private.consume_record_for_credit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.provider_transaction_uses (record_id, used_as, buyer_id)
  values (new.provider_record_id, 'buyer_credit', new.buyer_id);
  return null;
end;
$$;

create trigger credit_ledger_consume_record
  after insert on public.credit_ledger
  for each row
  when (new.provider_record_id is not null)
  execute function private.consume_record_for_credit();

-- ---------------------------------------------------------------------------
-- Screenshots (supporting evidence only)
-- ---------------------------------------------------------------------------

create table public.payment_evidence_uploads (
  id uuid primary key default gen_random_uuid(),
  buyer_id uuid not null references public.profiles (id) on delete restrict,
  order_id uuid not null references public.orders (id) on delete restrict,
  mime_type text not null check (mime_type in ('application/pdf', 'image/png', 'image/jpeg')),
  size_bytes bigint not null check (size_bytes between 1 and 10485760),
  incoming_path text not null unique,
  storage_path text unique,
  sha256 text check (sha256 ~ '^[0-9a-f]{64}$'),
  status public.upload_status not null default 'awaiting',
  rejection_reason text check (char_length(rejection_reason) <= 500),
  payment_id uuid unique references public.payments (id) on delete restrict,
  expires_at timestamptz not null default now() + interval '2 hours',
  created_at timestamptz not null default now(),
  constraint payment_evidence_inspected check (
    status not in ('verified', 'used') or (storage_path is not null and sha256 is not null)
  ),
  constraint payment_evidence_used check ((status = 'used') = (payment_id is not null))
);

create index payment_evidence_buyer_idx
  on public.payment_evidence_uploads (buyer_id, created_at desc);
create index payment_evidence_hash_idx on public.payment_evidence_uploads (sha256);

create trigger payment_evidence_protect
  before update on public.payment_evidence_uploads
  for each row execute function private.protect_columns(
    'buyer_id', 'order_id', 'mime_type', 'size_bytes', 'incoming_path', 'created_at'
  );
create trigger payment_evidence_no_delete
  before delete on public.payment_evidence_uploads
  for each row execute function private.reject_change();

-- ---------------------------------------------------------------------------
-- Order workflow: what funding and cancellation do to an order
-- ---------------------------------------------------------------------------

-- Cancels an order, returning everything the buyer put into it as website credit
-- and removing anything unpaid. The caller holds the order lock and has decided
-- that cancelling is allowed.
create function private.cancel_with_credit(p_order_id uuid, p_reason text)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  target public.orders%rowtype;
  charge public.order_charges%rowtype;
  received bigint := 0;
begin
  select * into target from public.orders o where o.id = p_order_id for update;
  select * into charge from public.order_charges c
  where c.order_id = p_order_id for update;

  if charge.order_id is not null then
    if charge.settled_at is not null then
      received := charge.price_kes_cents;
    else
      received := charge.credit_applied_kes_cents + coalesce((
        select coalesce(r.settles_kes_cents,
                        charge.price_kes_cents - charge.credit_applied_kes_cents)
        from public.payments p
        left join public.payment_requests r on r.id = p.request_id
        where p.order_id = p_order_id and p.status = 'verified'
      ), 0);
    end if;
  end if;

  perform set_config('app.status_reason', left(p_reason, 500), true);
  update public.orders
  set status = 'cancelled', cancelled_at = now(), cancellation_reason = left(p_reason, 500)
  where id = p_order_id;
  update public.order_assignments
  set released_at = now(), release_reason = 'order_cancelled'
  where order_id = p_order_id and released_at is null;

  if received > 0 then
    insert into public.credit_ledger
      (buyer_id, amount_kes_cents, entry_type, order_id, idempotency_key)
    values (target.buyer_id, received, 'cancellation_credit', p_order_id,
            'cancel:' || p_order_id::text);
  end if;
  update public.order_charges set voided_at = now()
  where order_id = p_order_id and voided_at is null and settled_at is null;
  perform private.open_payment_requests(p_order_id);
  return received;
end;
$$;

-- Settles an order once it is fully funded and, for an unpaid order, releases it
-- to checkers. Verification calls this; it decides nothing about the money.
create function private.settle_order(p_order_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  target public.orders%rowtype;
  charge public.order_charges%rowtype;
  paid_by_payment boolean;
begin
  select * into target from public.orders o where o.id = p_order_id for update;
  select * into charge from public.order_charges c
  where c.order_id = p_order_id for update;
  if charge.order_id is null
     or charge.settled_at is not null or charge.voided_at is not null then
    return 'unchanged';
  end if;

  paid_by_payment := exists (
    select 1 from public.payments p
    where p.order_id = p_order_id and p.status = 'verified'
  );
  if not paid_by_payment and charge.credit_applied_kes_cents < charge.price_kes_cents then
    return 'unfunded';
  end if;

  if target.status = 'awaiting_payment' then
    -- Too late to be checked: give the money back instead of releasing the file.
    if target.buyer_deadline_at <= now() then
      perform private.cancel_with_credit(
        p_order_id, 'The deadline passed before payment was confirmed');
      return 'cancelled_late';
    end if;
    update public.order_charges set settled_at = now() where order_id = p_order_id;
    perform set_config('app.status_reason', 'Payment confirmed', true);
    update public.orders
    set status = 'available',
        access_basis = case when paid_by_payment
          then 'verified_payment' else 'website_credit' end::public.access_basis,
        access_granted_at = now()
    where id = p_order_id;
    perform private.open_payment_requests(p_order_id);
    return 'released';
  end if;

  update public.order_charges set settled_at = now() where order_id = p_order_id;
  perform private.open_payment_requests(p_order_id);
  return 'settled';
end;
$$;

-- ---------------------------------------------------------------------------
-- Verification
-- ---------------------------------------------------------------------------

-- Every way the money described differs from what was asked for.
create function private.payment_differences(
  p_payment_id uuid, p_currency text, p_amount numeric, p_receiver text,
  p_paid_at timestamptz
)
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
  select array_remove(array[
    case when p_currency is distinct from p.currency::text then 'currency' end,
    case when p_amount is distinct from p.expected_amount then 'amount' end,
    case when lower(btrim(coalesce(p_receiver, ''))) <> lower(btrim(p.expected_receiver))
      then 'receiving account' end,
    case when p_paid_at is null
           or p_paid_at < o.created_at - interval '5 minutes'
           or p_paid_at > now() + interval '5 minutes'
      then 'payment time' end
  ], null)
  from public.payments p
  join public.orders o on o.id = p.order_id
  where p.id = p_payment_id;
$$;

-- Compares a pending payment with a trusted record and records the outcome.
-- The caller holds the order lock and the payment lock.
create function private.decide_payment(
  p_payment_id uuid, p_record_id uuid, p_actor uuid
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  payment public.payments%rowtype;
  money public.provider_transactions%rowtype;
  differences text[];
begin
  select * into payment from public.payments p where p.id = p_payment_id;
  select * into money from public.provider_transactions t where t.id = p_record_id;

  if exists (
    select 1 from public.provider_transaction_uses u where u.record_id = p_record_id
  ) then
    update public.payments
    set status = 'rejected', failure_reason = 'This transaction has already been used'
    where id = p_payment_id;
    return 'already_used';
  end if;

  differences := private.payment_differences(
    p_payment_id, money.currency, money.amount, money.receiver, money.paid_at);

  if cardinality(differences) > 0 then
    -- Only the names of the fields: the buyer can read this row, and the record
    -- may describe somebody else's money.
    update public.payments
    set status = 'mismatch', provider_record_id = money.id, verified_by = p_actor,
        failure_reason = 'Does not match what was requested: '
          || array_to_string(differences, ', ')
    where id = p_payment_id;
    return 'mismatch';
  end if;

  update public.payments
  set status = 'verified',
      provider_record_id = money.id,
      received_currency = currency,
      received_amount = money.amount,
      received_by = expected_receiver,
      paid_at = money.paid_at,
      verification_source = money.source,
      verified_at = now(),
      verified_by = p_actor
  where id = p_payment_id;
  return private.settle_order(payment.order_id);
end;
$$;

-- Locks the order, then the payment: the same order everywhere, so concurrent
-- checks wait for each other instead of deadlocking.
create function private.lock_payment(p_payment_id uuid)
returns public.payments
language plpgsql
security definer
set search_path = ''
as $$
declare
  payment public.payments%rowtype;
  target uuid;
begin
  select p.order_id into target from public.payments p where p.id = p_payment_id;
  if target is null then
    raise exception 'Payment not found' using errcode = 'DC404';
  end if;
  perform 1 from public.orders o where o.id = target for update;
  select * into payment from public.payments p where p.id = p_payment_id for update;
  return payment;
end;
$$;

-- ---------------------------------------------------------------------------
-- Buyers
-- ---------------------------------------------------------------------------

create function public.register_evidence_upload(
  p_order_id uuid, p_mime_type text, p_size_bytes bigint
)
returns table (upload_id uuid, incoming_path text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := private.require_buyer();
  new_id uuid := gen_random_uuid();
  path text;
begin
  if not exists (
    select 1 from public.orders o
    join public.order_charges c on c.order_id = o.id
    where o.id = p_order_id and o.buyer_id = caller and o.status <> 'cancelled'
      and c.settled_at is null and c.voided_at is null
  ) then
    raise exception 'This order is not awaiting a payment' using errcode = 'DC409';
  end if;
  if p_mime_type is null
     or p_mime_type not in ('application/pdf', 'image/png', 'image/jpeg') then
    raise exception 'Use a PNG, JPEG or PDF file' using errcode = 'DC422';
  end if;
  if p_size_bytes is null or p_size_bytes not between 1 and 10485760 then
    raise exception 'The file must be 10 MB or smaller' using errcode = 'DC422';
  end if;
  if (
    select count(*) from public.payment_evidence_uploads u
    where u.buyer_id = caller and u.created_at > now() - interval '1 hour'
  ) >= 20 then
    raise exception 'Too many uploads. Try again in an hour' using errcode = 'DC429';
  end if;

  path := 'incoming/' || caller::text || '/' || new_id::text;
  insert into public.payment_evidence_uploads
    (id, buyer_id, order_id, mime_type, size_bytes, incoming_path)
  values (new_id, caller, p_order_id, p_mime_type, p_size_bytes, path);
  return query select new_id, path;
end;
$$;

-- Returns 'submitted', or 'duplicate' when the transaction id is already taken.
-- A duplicate is returned rather than raised so that the attempt is recorded.
create function public.submit_payment(
  p_request_id uuid, p_transaction_id text, p_evidence_upload_id uuid default null
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := private.require_buyer();
  txid text := btrim(coalesce(p_transaction_id, ''));
  request public.payment_requests%rowtype;
  target public.orders%rowtype;
  charge public.order_charges%rowtype;
  pending public.payments%rowtype;
  evidence public.payment_evidence_uploads%rowtype;
  new_payment_id uuid;
begin
  select * into request from public.payment_requests r
  where r.id = p_request_id and r.buyer_id = caller;
  if not found then
    raise exception 'Payment instructions not found' using errcode = 'DC404';
  end if;
  if txid !~ '^[A-Za-z0-9._:-]{4,128}$' then
    raise exception 'Enter the transaction ID exactly as shown, without spaces'
      using errcode = 'DC422';
  end if;

  select * into target from public.orders o where o.id = request.order_id for update;
  select * into charge from public.order_charges c where c.order_id = request.order_id;
  if target.status = 'cancelled'
     or charge.settled_at is not null or charge.voided_at is not null then
    raise exception 'This order is not awaiting a payment' using errcode = 'DC409';
  end if;

  select * into pending from public.payments p
  where p.order_id = target.id and p.status = 'pending';
  if found then
    -- A repeated submission changes nothing.
    if lower(pending.provider_transaction_id) = lower(txid) then
      return 'submitted';
    end if;
    raise exception 'A payment for this order is already being checked'
      using errcode = 'DC409';
  end if;

  if request.settles_kes_cents <> charge.price_kes_cents - charge.credit_applied_kes_cents
  then
    raise exception 'The amount due has changed. Reload and follow the current instructions'
      using errcode = 'DC409';
  end if;

  -- Slows down anyone guessing at other people's transaction ids.
  if (
    select count(*) from public.payments p
    where p.buyer_id = caller and p.created_at > now() - interval '1 hour'
  ) + (
    select count(*) from public.audit_logs a
    where a.actor_id = caller and a.action = 'payment.duplicate_attempt'
      and a.created_at > now() - interval '1 hour'
  ) >= 8 then
    raise exception 'Too many payment submissions. Try again in an hour'
      using errcode = 'DC429';
  end if;

  if p_evidence_upload_id is not null then
    select * into evidence from public.payment_evidence_uploads u
    where u.id = p_evidence_upload_id and u.buyer_id = caller
      and u.order_id = target.id
    for update;
    if not found or evidence.status <> 'verified' or evidence.expires_at <= now() then
      raise exception 'Attach the screenshot again' using errcode = 'DC409';
    end if;
  end if;

  if exists (
    select 1 from public.payments p
    where lower(p.provider_transaction_id) = lower(txid)
      and p.status in ('pending', 'verified')
  ) or exists (
    select 1 from public.provider_transaction_uses u
    join public.provider_transactions t on t.id = u.record_id
    where lower(t.transaction_id) = lower(txid)
  ) then
    perform private.log_decision(
      'payment.duplicate_attempt', 'orders', target.id,
      jsonb_build_object('transaction_id', txid));
    return 'duplicate';
  end if;

  begin
    insert into public.payments
      (order_id, buyer_id, provider, provider_transaction_id, currency,
       expected_amount, expected_receiver, request_id, evidence_storage_path)
    values (target.id, caller, request.provider, txid, request.currency,
            request.amount, request.receiver, request.id, evidence.storage_path)
    returning id into new_payment_id;
  exception when unique_violation then
    -- Another order claimed the same id a moment ago.
    perform private.log_decision(
      'payment.duplicate_attempt', 'orders', target.id,
      jsonb_build_object('transaction_id', txid));
    return 'duplicate';
  end;

  if evidence.id is not null then
    update public.payment_evidence_uploads
    set status = 'used', payment_id = new_payment_id
    where id = evidence.id;
  end if;
  return 'submitted';
end;
$$;

-- For a mistyped transaction id.
create function public.withdraw_payment(p_payment_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := private.require_buyer();
  payment public.payments%rowtype;
begin
  if not exists (
    select 1 from public.payments p where p.id = p_payment_id and p.buyer_id = caller
  ) then
    raise exception 'Payment not found' using errcode = 'DC404';
  end if;
  payment := private.lock_payment(p_payment_id);
  if payment.status <> 'pending' then
    raise exception 'This payment has already been checked' using errcode = 'DC409';
  end if;
  update public.payments
  set status = 'rejected', failure_reason = 'Withdrawn by you'
  where id = p_payment_id;
end;
$$;

-- Spends as much website credit as the order still needs. The amount is what the
-- buyer was shown, so a repeated submission cannot spend more than once.
create function public.apply_credit(p_order_id uuid, p_amount_kes_cents bigint)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := private.require_buyer();
  target public.orders%rowtype;
  charge public.order_charges%rowtype;
  balance bigint;
  spend bigint;
begin
  select * into target from public.orders o
  where o.id = p_order_id and o.buyer_id = caller for update;
  if not found then
    raise exception 'Order not found' using errcode = 'DC404';
  end if;
  select * into charge from public.order_charges c
  where c.order_id = p_order_id for update;
  if target.status = 'cancelled'
     or charge.settled_at is not null or charge.voided_at is not null then
    raise exception 'This order is not awaiting a payment' using errcode = 'DC409';
  end if;
  if target.status = 'awaiting_payment' and target.buyer_deadline_at <= now() then
    raise exception 'The deadline for this order has passed' using errcode = 'DC409';
  end if;
  if exists (
    select 1 from public.payments p
    where p.order_id = p_order_id and p.status = 'pending'
  ) then
    raise exception 'A payment for this order is being checked. Wait for the result'
      using errcode = 'DC409';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('buyer-credit:' || caller::text, 0));
  select coalesce(sum(l.amount_kes_cents), 0) into balance
  from public.credit_ledger l where l.buyer_id = caller;
  spend := least(balance, charge.price_kes_cents - charge.credit_applied_kes_cents);
  if spend <= 0 then
    raise exception 'You have no website credit to use' using errcode = 'DC409';
  end if;
  if spend is distinct from p_amount_kes_cents then
    raise exception 'The amount has changed. Check it and confirm again'
      using errcode = 'DC409';
  end if;

  insert into public.credit_ledger
    (buyer_id, amount_kes_cents, entry_type, order_id, idempotency_key)
  values (caller, -spend, 'order_spend', p_order_id,
          'spend:' || p_order_id::text || ':'
            || (charge.credit_applied_kes_cents + spend)::text);
  update public.order_charges
  set credit_applied_kes_cents = credit_applied_kes_cents + spend
  where order_id = p_order_id;

  if private.settle_order(p_order_id) = 'released' then
    return 'released';
  end if;
  perform private.open_payment_requests(p_order_id);
  return case when charge.credit_applied_kes_cents + spend = charge.price_kes_cents
    then 'settled' else 'applied' end;
end;
$$;

-- Replaces the Phase 3 version: credit already applied to the order comes back.
create or replace function public.cancel_order(p_order_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := private.require_buyer();
  target public.orders%rowtype;
begin
  select * into target from public.orders o
  where o.id = p_order_id and o.buyer_id = caller for update;
  if not found then
    raise exception 'Order not found' using errcode = 'DC404';
  end if;
  if target.status = 'cancelled' then
    return;
  end if;
  if target.status <> 'awaiting_payment' then
    raise exception 'This order can no longer be cancelled' using errcode = 'DC409';
  end if;
  if exists (
    select 1 from public.payments p
    where p.order_id = p_order_id and p.status in ('pending', 'verified')
  ) then
    raise exception 'A payment is being checked for this order, so it cannot be cancelled here'
      using errcode = 'DC409';
  end if;
  perform private.cancel_with_credit(p_order_id, 'Cancelled by buyer');
end;
$$;

-- ---------------------------------------------------------------------------
-- Application server only
-- ---------------------------------------------------------------------------

create function public.record_evidence_inspection(
  p_upload_id uuid,
  p_accepted boolean,
  p_sha256 text,
  p_storage_path text default null,
  p_reason text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.payment_evidence_uploads
  set status = case when p_accepted then 'verified' else 'rejected' end::public.upload_status,
      storage_path = case when p_accepted then p_storage_path end,
      sha256 = p_sha256,
      rejection_reason = left(p_reason, 500)
  where id = p_upload_id and status = 'awaiting';
  if not found then
    raise exception 'This upload has already been processed' using errcode = 'DC409';
  end if;
end;
$$;

-- Saves a record fetched from a provider's own API. Fetching the same
-- transaction again is harmless; the first record stands.
create function public.record_provider_transaction(
  p_provider text,
  p_transaction_id text,
  p_currency text,
  p_amount numeric,
  p_receiver text,
  p_paid_at timestamptz,
  p_payer_name text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  record_id uuid;
begin
  if p_provider is distinct from 'binance_pay' then
    raise exception 'Unknown payment provider' using errcode = 'DC422';
  end if;
  insert into public.provider_transactions
    (provider, transaction_id, currency, amount, receiver, paid_at, source, payer_name)
  values (p_provider, p_transaction_id, p_currency, p_amount, p_receiver, p_paid_at,
          'provider_record', left(p_payer_name, 200))
  on conflict (lower(transaction_id)) do nothing
  returning id into record_id;
  if record_id is null then
    select t.id into record_id from public.provider_transactions t
    where lower(t.transaction_id) = lower(p_transaction_id);
  end if;
  return record_id;
end;
$$;

-- Automatic verification: only a provider's own record may be used.
create function public.verify_pending_payment(p_payment_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  payment public.payments%rowtype := private.lock_payment(p_payment_id);
  record_id uuid;
begin
  if payment.status <> 'pending' then
    return 'unchanged';
  end if;
  select t.id into record_id from public.provider_transactions t
  where lower(t.transaction_id) = lower(payment.provider_transaction_id)
    and t.source = 'provider_record' and t.provider = payment.provider;
  if record_id is null then
    return 'not_found';
  end if;
  return private.decide_payment(p_payment_id, record_id, null);
end;
$$;

-- Limits how often a provider's API is called, across every server instance.
create table public.provider_sync_state (
  provider text primary key check (provider in ('binance_pay')),
  next_allowed_at timestamptz not null default now(),
  last_attempt_at timestamptz,
  last_success_at timestamptz,
  last_error text check (char_length(last_error) <= 300),
  last_record_count integer
);

create function public.claim_provider_sync(p_provider text, p_interval_seconds integer)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.provider_sync_state (provider) values (p_provider)
  on conflict (provider) do nothing;
  update public.provider_sync_state
  set next_allowed_at = now() + make_interval(secs => greatest(p_interval_seconds, 1)),
      last_attempt_at = now()
  where provider = p_provider and next_allowed_at <= now();
  return found;
end;
$$;

create function public.finish_provider_sync(
  p_provider text,
  p_record_count integer default null,
  p_error text default null,
  p_retry_after_seconds integer default null
)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.provider_sync_state
  set last_success_at = case when p_error is null then now() else last_success_at end,
      last_record_count = coalesce(p_record_count, last_record_count),
      last_error = left(p_error, 300),
      next_allowed_at = greatest(
        next_allowed_at,
        now() + make_interval(secs => coalesce(p_retry_after_seconds, 0)))
  where provider = p_provider;
$$;

-- ---------------------------------------------------------------------------
-- Administrator
-- ---------------------------------------------------------------------------

-- Confirms a pending payment against the provider's record, or against what the
-- administrator reads in the receiving account. A difference never unlocks the
-- order; it is only saved when the administrator states the details are exact.
create function public.admin_confirm_payment(
  p_payment_id uuid,
  p_currency public.currency_code default null,
  p_amount numeric default null,
  p_receiver text default null,
  p_paid_at timestamptz default null,
  p_record_mismatch boolean default false
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  admin_id uuid := private.require_admin();
  payment public.payments%rowtype := private.lock_payment(p_payment_id);
  money public.provider_transactions%rowtype;
  entered boolean := p_currency is not null or p_amount is not null
    or p_receiver is not null or p_paid_at is not null;
  differences text[];
  outcome text;
begin
  if payment.status <> 'pending' then
    raise exception 'This payment has already been decided' using errcode = 'DC409';
  end if;

  select * into money from public.provider_transactions t
  where lower(t.transaction_id) = lower(payment.provider_transaction_id);

  if money.id is not null then
    if exists (
      select 1 from public.provider_transaction_uses u where u.record_id = money.id
    ) then
      raise exception 'This transaction has already been used. Reject the payment'
        using errcode = 'DC409';
    end if;
    if entered and (
      p_currency::text is distinct from money.currency
      or p_amount is distinct from money.amount
      or lower(btrim(coalesce(p_receiver, ''))) <> lower(money.receiver)
    ) then
      raise exception
        'A payment record with this ID already exists with different details. Review that record'
        using errcode = 'DC409';
    end if;
  else
    if p_currency is null or p_amount is null or p_paid_at is null
       or char_length(btrim(coalesce(p_receiver, ''))) not between 3 and 200 then
      raise exception 'Enter the amount, receiving account and time from your own account'
        using errcode = 'DC422';
    end if;
    if p_amount <= 0 or p_amount > 100000000 or p_amount <> round(p_amount, 8) then
      raise exception 'Check the amount' using errcode = 'DC422';
    end if;
  end if;

  differences := private.payment_differences(
    p_payment_id,
    coalesce(money.currency, p_currency::text),
    coalesce(money.amount, p_amount),
    coalesce(money.receiver, p_receiver),
    coalesce(money.paid_at, p_paid_at));
  if cardinality(differences) > 0 and not coalesce(p_record_mismatch, false) then
    raise exception 'Not confirmed. These differ from what was requested: %',
      array_to_string(differences, ', ') using errcode = 'DC422';
  end if;

  if money.id is null then
    if p_paid_at > now() + interval '5 minutes' then
      raise exception 'The payment time is in the future' using errcode = 'DC422';
    end if;
    insert into public.provider_transactions
      (provider, transaction_id, currency, amount, receiver, paid_at, source, recorded_by)
    values ('manual', payment.provider_transaction_id, p_currency::text, p_amount,
            btrim(p_receiver), p_paid_at, 'admin_manual', admin_id)
    returning * into money;
  end if;

  outcome := private.decide_payment(p_payment_id, money.id, admin_id);
  perform private.log_decision(
    'payment.reviewed', 'payments', p_payment_id,
    jsonb_build_object('outcome', outcome, 'record_id', money.id,
                       'source', money.source));
  return outcome;
end;
$$;

-- The reason is shown to the buyer.
create function public.admin_reject_payment(p_payment_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  admin_id uuid := private.require_admin();
  reason text := private.require_note(p_reason);
  payment public.payments%rowtype := private.lock_payment(p_payment_id);
begin
  if payment.status <> 'pending' then
    raise exception 'This payment has already been decided' using errcode = 'DC409';
  end if;
  if char_length(reason) > 500 then
    raise exception 'Use 500 characters or fewer' using errcode = 'DC422';
  end if;
  update public.payments
  set status = 'rejected', failure_reason = reason, verified_by = admin_id
  where id = p_payment_id;
  perform private.log_decision(
    'payment.rejected', 'payments', p_payment_id, jsonb_build_object('reason', reason));
end;
$$;

-- Closes a mismatched payment for which no money will be credited.
create function public.admin_dismiss_mismatch(p_payment_id uuid, p_note text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  admin_id uuid := private.require_admin();
  note text := private.require_note(p_note);
begin
  if not exists (
    select 1 from public.payments p
    where p.id = p_payment_id and p.status = 'mismatch'
  ) then
    raise exception 'Only a mismatched payment can be closed' using errcode = 'DC409';
  end if;
  insert into public.payment_reviews (payment_id, note, reviewed_by)
  values (p_payment_id, note, admin_id)
  on conflict (payment_id) do nothing;
  if not found then
    raise exception 'This mismatch is already closed' using errcode = 'DC409';
  end if;
end;
$$;

-- What a record of money is worth in KES cents, rounded down.
create function private.record_value_kes_cents(
  p_currency text, p_amount numeric, p_kes_per_usdt numeric
)
returns bigint
language sql
immutable
set search_path = ''
as $$
  select case p_currency
    when 'KES' then floor(p_amount * 100)::bigint
    when 'USDT' then floor(p_amount * p_kes_per_usdt * 100)::bigint
  end;
$$;

-- The rate for turning a record into credit: the one the buyer was quoted when
-- they submitted that transaction, otherwise today's.
create function private.record_rate(p_record_id uuid, p_buyer_id uuid)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (
      select c.kes_per_usdt
      from public.provider_transactions t
      join public.payments p
        on lower(p.provider_transaction_id) = lower(t.transaction_id)
        and p.buyer_id = p_buyer_id
      join public.order_charges c on c.order_id = p.order_id
      where t.id = p_record_id
      order by p.created_at desc limit 1
    ),
    (select r.kes_per_usdt from public.exchange_rates r order by r.id desc limit 1)
  );
$$;

-- For the confirmation screen: what crediting this record would give.
create function public.admin_quote_record_credit(p_record_id uuid, p_buyer_id uuid)
returns bigint
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_admin();
  return (
    select private.record_value_kes_cents(
      t.currency, t.amount, private.record_rate(p_record_id, p_buyer_id))
    from public.provider_transactions t where t.id = p_record_id
  );
end;
$$;

create function private.credit_record(
  p_record_id uuid, p_buyer_id uuid, p_note text, p_admin uuid
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  money public.provider_transactions%rowtype;
  value bigint;
begin
  -- Two requests to credit the same money are handled one after the other.
  perform pg_advisory_xact_lock(hashtextextended('payment-record:' || p_record_id::text, 0));
  select * into money from public.provider_transactions t where t.id = p_record_id;
  if not found then
    raise exception 'Payment record not found' using errcode = 'DC404';
  end if;
  if not exists (
    select 1 from public.profiles p where p.id = p_buyer_id and p.role = 'buyer'
  ) then
    raise exception 'Choose a buyer account' using errcode = 'DC422';
  end if;
  if exists (
    select 1 from public.provider_transaction_uses u where u.record_id = p_record_id
  ) then
    raise exception 'This money has already been used' using errcode = 'DC409';
  end if;
  if exists (
    select 1 from public.payments p
    where lower(p.provider_transaction_id) = lower(money.transaction_id)
      and p.status = 'pending'
  ) then
    raise exception 'A payment with this ID is waiting to be checked. Decide it first'
      using errcode = 'DC409';
  end if;
  value := private.record_value_kes_cents(
    money.currency, money.amount, private.record_rate(p_record_id, p_buyer_id));
  if value is null or value <= 0 then
    raise exception 'This currency cannot be turned into credit. Refund it directly'
      using errcode = 'DC422';
  end if;

  insert into public.credit_ledger
    (buyer_id, amount_kes_cents, entry_type, provider_record_id, note,
     idempotency_key, created_by)
  values (p_buyer_id, value, 'payment_credit', p_record_id, p_note,
          'record:' || p_record_id::text, p_admin);
  perform private.log_decision(
    'payment.credited', 'provider_transactions', p_record_id,
    jsonb_build_object('buyer_id', p_buyer_id, 'amount_kes_cents', value));
  return value;
end;
$$;

-- Gives a buyer credit for money received that no order could accept: a wrong
-- amount, a payment for a cancelled order, or one nobody submitted.
create function public.admin_credit_record(
  p_record_id uuid, p_buyer_id uuid, p_note text
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  admin_id uuid := private.require_admin();
  note text := private.require_note(p_note);
begin
  if char_length(note) > 500 then
    raise exception 'Use 500 characters or fewer' using errcode = 'DC422';
  end if;
  return private.credit_record(p_record_id, p_buyer_id, note, admin_id);
end;
$$;

-- Records money the administrator received that is in no record yet, and gives
-- the buyer credit for it.
create function public.admin_record_receipt(
  p_buyer_id uuid,
  p_transaction_id text,
  p_currency public.currency_code,
  p_amount numeric,
  p_receiver text,
  p_paid_at timestamptz,
  p_note text
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  admin_id uuid := private.require_admin();
  note text := private.require_note(p_note);
  txid text := btrim(coalesce(p_transaction_id, ''));
  record_id uuid;
begin
  if char_length(note) > 500 then
    raise exception 'Use 500 characters or fewer' using errcode = 'DC422';
  end if;
  if txid !~ '^[A-Za-z0-9._:-]{4,128}$' then
    raise exception 'Enter the transaction ID without spaces' using errcode = 'DC422';
  end if;
  if p_currency is null or p_amount is null or p_amount <= 0 or p_amount > 100000000
     or p_amount <> round(p_amount, 8) or p_paid_at is null
     or p_paid_at > now() + interval '5 minutes'
     or char_length(btrim(coalesce(p_receiver, ''))) not between 3 and 200 then
    raise exception 'Check the payment details' using errcode = 'DC422';
  end if;
  insert into public.provider_transactions
    (provider, transaction_id, currency, amount, receiver, paid_at, source, recorded_by)
  values ('manual', txid, p_currency::text, p_amount, btrim(p_receiver), p_paid_at,
          'admin_manual', admin_id)
  on conflict (lower(transaction_id)) do nothing
  returning id into record_id;
  if record_id is null then
    raise exception 'This transaction ID is already on record' using errcode = 'DC409';
  end if;
  return private.credit_record(record_id, p_buyer_id, note, admin_id);
end;
$$;

-- p_request_id is created with the form, so submitting twice changes nothing.
create function public.admin_adjust_credit(
  p_buyer_id uuid, p_amount_kes_cents bigint, p_note text, p_request_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  admin_id uuid := private.require_admin();
  note text := private.require_note(p_note);
  existing public.credit_ledger%rowtype;
  balance bigint;
begin
  if char_length(note) > 500 then
    raise exception 'Use 500 characters or fewer' using errcode = 'DC422';
  end if;
  if p_amount_kes_cents is null or p_amount_kes_cents = 0
     or abs(p_amount_kes_cents) > 10000000 or p_request_id is null then
    raise exception 'Enter an amount up to KES 100,000' using errcode = 'DC422';
  end if;
  if not exists (
    select 1 from public.profiles p where p.id = p_buyer_id and p.role = 'buyer'
  ) then
    raise exception 'Choose a buyer account' using errcode = 'DC422';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('buyer-credit:' || p_buyer_id::text, 0));
  select * into existing from public.credit_ledger l
  where l.idempotency_key = 'adjust:' || p_request_id::text;
  if found then
    if existing.buyer_id = p_buyer_id and existing.amount_kes_cents = p_amount_kes_cents
    then
      return;
    end if;
    raise exception 'This form was already used. Reload the page' using errcode = 'DC409';
  end if;
  select coalesce(sum(l.amount_kes_cents), 0) into balance
  from public.credit_ledger l where l.buyer_id = p_buyer_id;
  if balance + p_amount_kes_cents < 0 then
    raise exception 'The buyer does not have that much credit' using errcode = 'DC409';
  end if;

  insert into public.credit_ledger
    (buyer_id, amount_kes_cents, entry_type, note, idempotency_key, created_by)
  values (p_buyer_id, p_amount_kes_cents, 'admin_adjustment', note,
          'adjust:' || p_request_id::text, admin_id);
  perform private.log_decision(
    'credit.adjusted', 'profiles', p_buyer_id,
    jsonb_build_object('amount_kes_cents', p_amount_kes_cents, 'note', note));
end;
$$;

-- Records cash the administrator has already sent back. It sends nothing.
create function public.admin_record_cash_refund(
  p_buyer_id uuid,
  p_amount_kes_cents bigint,
  p_method text,
  p_external_reference text,
  p_note text,
  p_request_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  admin_id uuid := private.require_admin();
  note text := private.require_note(p_note);
  reference text := btrim(coalesce(p_external_reference, ''));
  existing public.credit_ledger%rowtype;
  balance bigint;
begin
  if char_length(note) > 500 then
    raise exception 'Use 500 characters or fewer' using errcode = 'DC422';
  end if;
  if p_amount_kes_cents is null or p_amount_kes_cents <= 0 or p_request_id is null then
    raise exception 'Enter the amount refunded' using errcode = 'DC422';
  end if;
  if p_method is null or p_method not in ('mpesa', 'binance', 'bank', 'cash', 'other') then
    raise exception 'Choose how the money was sent' using errcode = 'DC422';
  end if;
  if char_length(reference) not between 3 and 200 then
    raise exception 'Enter the reference of the refund transaction' using errcode = 'DC422';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('buyer-credit:' || p_buyer_id::text, 0));
  select * into existing from public.credit_ledger l
  where l.idempotency_key = 'refund:' || p_request_id::text;
  if found then
    if existing.buyer_id = p_buyer_id and existing.amount_kes_cents = -p_amount_kes_cents
       and existing.external_reference = reference then
      return;
    end if;
    raise exception 'This form was already used. Reload the page' using errcode = 'DC409';
  end if;
  if exists (
    select 1 from public.credit_ledger l
    where l.entry_type = 'cash_refund'
      and lower(l.external_reference) = lower(reference)
  ) then
    raise exception 'A refund with this reference is already recorded' using errcode = 'DC409';
  end if;
  select coalesce(sum(l.amount_kes_cents), 0) into balance
  from public.credit_ledger l where l.buyer_id = p_buyer_id;
  if balance < p_amount_kes_cents then
    raise exception 'A refund cannot exceed the buyer''s credit' using errcode = 'DC409';
  end if;

  insert into public.credit_ledger
    (buyer_id, amount_kes_cents, entry_type, external_reference, refund_method, note,
     idempotency_key, created_by)
  values (p_buyer_id, -p_amount_kes_cents, 'cash_refund', reference, p_method, note,
          'refund:' || p_request_id::text, admin_id);
  perform private.log_decision(
    'credit.cash_refunded', 'profiles', p_buyer_id,
    jsonb_build_object('amount_kes_cents', p_amount_kes_cents, 'method', p_method,
                       'reference', reference));
end;
$$;

-- Cancels an order and credits the buyer with everything paid into it.
create function public.admin_cancel_order(p_order_id uuid, p_reason text)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  admin_id uuid := private.require_admin();
  reason text := private.require_note(p_reason);
  target public.orders%rowtype;
  credited bigint;
begin
  if char_length(reason) > 500 then
    raise exception 'Use 500 characters or fewer' using errcode = 'DC422';
  end if;
  select * into target from public.orders o where o.id = p_order_id for update;
  if not found then
    raise exception 'Order not found' using errcode = 'DC404';
  end if;
  if target.status in ('cancelled', 'completed') then
    raise exception 'This order can no longer be cancelled' using errcode = 'DC409';
  end if;
  if exists (
    select 1 from public.payments p
    where p.order_id = p_order_id and p.status = 'pending'
  ) then
    raise exception 'Decide the pending payment for this order first' using errcode = 'DC409';
  end if;
  credited := private.cancel_with_credit(p_order_id, reason);
  perform private.log_decision(
    'order.cancelled_by_admin', 'orders', p_order_id,
    jsonb_build_object('reason', reason, 'credited_kes_cents', credited));
  return credited;
end;
$$;

-- Payment methods now say how payments to them are checked, and unpaid orders
-- are moved to the new details.
drop function public.set_payment_method(public.currency_code, text, text, text);

create function public.set_payment_method(
  p_currency public.currency_code,
  p_name text,
  p_receiver text,
  p_instructions text,
  p_provider text default 'manual'
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  admin_id uuid := private.require_admin();
  method_id uuid;
begin
  if char_length(btrim(coalesce(p_name, ''))) not between 2 and 80
     or char_length(btrim(coalesce(p_receiver, ''))) not between 3 and 200
     or char_length(btrim(coalesce(p_instructions, ''))) > 1000
     or p_currency is null
     or p_provider is null or p_provider not in ('manual', 'binance_pay') then
    raise exception 'Check the payment method details' using errcode = 'DC422';
  end if;
  if p_provider = 'binance_pay'
     and (p_currency <> 'USDT' or btrim(p_receiver) !~ '^[0-9]{4,20}$') then
    raise exception 'Binance Pay needs USDT and your numeric Binance ID'
      using errcode = 'DC422';
  end if;

  update public.payment_methods set retired_at = now()
  where currency = p_currency and retired_at is null;
  insert into public.payment_methods
    (currency, name, receiver, instructions, provider, created_by)
  values (p_currency, btrim(p_name), btrim(p_receiver),
          btrim(coalesce(p_instructions, '')), p_provider, admin_id)
  returning id into method_id;
  perform private.reopen_unpaid_payment_requests();

  perform private.log_decision(
    'payment_method.set', 'payment_methods', method_id,
    jsonb_build_object('currency', p_currency, 'name', btrim(p_name),
                       'receiver', btrim(p_receiver), 'provider', p_provider)
  );
  return method_id;
end;
$$;

create or replace function public.retire_payment_method(p_method_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  admin_id uuid := private.require_admin();
  method public.payment_methods%rowtype;
begin
  update public.payment_methods set retired_at = now()
  where id = p_method_id and retired_at is null
  returning * into method;
  if not found then
    raise exception 'That payment method was already removed' using errcode = 'DC409';
  end if;
  perform private.reopen_unpaid_payment_requests();
  perform private.log_decision(
    'payment_method.retired', 'payment_methods', p_method_id,
    jsonb_build_object('currency', method.currency, 'name', method.name)
  );
end;
$$;

-- Finds buyer accounts by name, email or phone. With no search text, lists
-- those that have had website credit.
create function public.admin_find_buyers(p_search text default '')
returns table (
  buyer_id uuid, full_name text, email text, phone text, balance_kes_cents bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  term text := btrim(coalesce(p_search, ''));
  pattern text := '%' || replace(replace(replace(term, '\', '\\'), '%', '\%'), '_', '\_') || '%';
begin
  perform private.require_admin();
  return query
  select p.id, p.full_name, u.email::text, coalesce(p.phone, u.phone::text),
         coalesce(b.balance, 0)::bigint
  from public.profiles p
  join auth.users u on u.id = p.id
  left join (
    select l.buyer_id as id, sum(l.amount_kes_cents) as balance
    from public.credit_ledger l group by l.buyer_id
  ) b on b.id = p.id
  where p.role = 'buyer'
    and case when term = '' then b.id is not null
      else p.full_name ilike pattern or u.email ilike pattern
        or p.phone ilike pattern or u.phone ilike pattern
        or p.id::text = lower(term) end
  order by coalesce(b.balance, 0) desc, p.created_at desc
  limit 50;
end;
$$;

-- Notes on credit entries are the administrator's own. Buyers read their
-- entries, so this is the only way a signed-in user can read a note.
create function public.admin_credit_notes(p_buyer_id uuid)
returns table (entry_id bigint, note text)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_admin();
  return query
  select l.id, l.note from public.credit_ledger l
  where l.buyer_id = p_buyer_id and l.note is not null
  order by l.id desc
  limit 200;
end;
$$;

-- ---------------------------------------------------------------------------
-- Administrator queues
-- ---------------------------------------------------------------------------

-- Money on record that has not been used for anything.
create view public.unused_payment_records
with (security_invoker = true)
as
  select t.*,
    exists (
      select 1 from public.payments p
      where lower(p.provider_transaction_id) = lower(t.transaction_id)
        and p.status = 'pending'
    ) as claimed_by_pending_payment
  from public.provider_transactions t
  where not exists (
    select 1 from public.provider_transaction_uses u where u.record_id = t.id
  );

-- Mismatched payments the administrator has not dealt with.
create view public.open_payment_mismatches
with (security_invoker = true)
as
  select p.*
  from public.payments p
  where p.status = 'mismatch'
    and not exists (select 1 from public.payment_reviews v where v.payment_id = p.id)
    and not exists (
      select 1 from public.provider_transaction_uses u
      where u.record_id = p.provider_record_id
    );

-- ---------------------------------------------------------------------------
-- Existing unpaid orders get payment instructions
-- ---------------------------------------------------------------------------

select private.reopen_unpaid_payment_requests();

-- ---------------------------------------------------------------------------
-- Privileges and row level security
-- ---------------------------------------------------------------------------

revoke all on
  public.payment_requests, public.provider_transactions,
  public.provider_transaction_uses, public.payment_reviews,
  public.payment_evidence_uploads, public.provider_sync_state,
  public.unused_payment_records, public.open_payment_mismatches
  from anon, authenticated, service_role;
-- Every write to these goes through a function above.
grant select on
  public.payment_requests, public.provider_transactions,
  public.provider_transaction_uses, public.payment_reviews,
  public.payment_evidence_uploads, public.provider_sync_state,
  public.unused_payment_records, public.open_payment_mismatches
  to service_role;
grant select on
  public.payment_requests, public.provider_transactions,
  public.provider_transaction_uses, public.payment_reviews,
  public.payment_evidence_uploads, public.provider_sync_state,
  public.unused_payment_records, public.open_payment_mismatches
  to authenticated;

alter table public.payment_requests enable row level security;
alter table public.provider_transactions enable row level security;
alter table public.provider_transaction_uses enable row level security;
alter table public.payment_reviews enable row level security;
alter table public.payment_evidence_uploads enable row level security;
alter table public.provider_sync_state enable row level security;

create policy payment_requests_read on public.payment_requests
  for select to authenticated
  using (buyer_id = (select private.active_uid()) or (select private.is_admin()));
create policy provider_transactions_read on public.provider_transactions
  for select to authenticated using ((select private.is_admin()));
create policy provider_transaction_uses_read on public.provider_transaction_uses
  for select to authenticated using ((select private.is_admin()));
create policy payment_reviews_read on public.payment_reviews
  for select to authenticated using ((select private.is_admin()));
create policy payment_evidence_read on public.payment_evidence_uploads
  for select to authenticated
  using (buyer_id = (select private.active_uid()) or (select private.is_admin()));
create policy provider_sync_state_read on public.provider_sync_state
  for select to authenticated using ((select private.is_admin()));

-- Every column of a credit entry except the administrator's note.
revoke select on public.credit_ledger from authenticated;
grant select (
  id, buyer_id, amount_kes_cents, entry_type, order_id, external_reference,
  refund_method, provider_record_id, idempotency_key, created_by, created_at
) on public.credit_ledger to authenticated;

-- PostgreSQL grants new functions to everyone, so revoke first.
revoke all on function
  private.open_payment_requests(uuid),
  private.open_requests_for_new_charge(),
  private.reopen_unpaid_payment_requests(),
  private.require_trusted_record(),
  private.consume_record_for_payment(),
  private.consume_record_for_credit(),
  private.cancel_with_credit(uuid, text),
  private.settle_order(uuid),
  private.payment_differences(uuid, text, numeric, text, timestamptz),
  private.decide_payment(uuid, uuid, uuid),
  private.lock_payment(uuid),
  private.record_value_kes_cents(text, numeric, numeric),
  private.record_rate(uuid, uuid),
  private.credit_record(uuid, uuid, text, uuid),
  public.admin_find_buyers(text),
  public.admin_credit_notes(uuid),
  public.register_evidence_upload(uuid, text, bigint),
  public.submit_payment(uuid, text, uuid),
  public.withdraw_payment(uuid),
  public.apply_credit(uuid, bigint),
  public.record_evidence_inspection(uuid, boolean, text, text, text),
  public.record_provider_transaction(
    text, text, text, numeric, text, timestamptz, text),
  public.verify_pending_payment(uuid),
  public.claim_provider_sync(text, integer),
  public.finish_provider_sync(text, integer, text, integer),
  public.admin_confirm_payment(
    uuid, public.currency_code, numeric, text, timestamptz, boolean),
  public.admin_reject_payment(uuid, text),
  public.admin_dismiss_mismatch(uuid, text),
  public.admin_quote_record_credit(uuid, uuid),
  public.admin_credit_record(uuid, uuid, text),
  public.admin_record_receipt(
    uuid, text, public.currency_code, numeric, text, timestamptz, text),
  public.admin_adjust_credit(uuid, bigint, text, uuid),
  public.admin_record_cash_refund(uuid, bigint, text, text, text, uuid),
  public.admin_cancel_order(uuid, text),
  public.set_payment_method(public.currency_code, text, text, text, text)
  from public, anon, authenticated, service_role;

grant execute on function
  public.register_evidence_upload(uuid, text, bigint),
  public.submit_payment(uuid, text, uuid),
  public.withdraw_payment(uuid),
  public.apply_credit(uuid, bigint),
  public.admin_confirm_payment(
    uuid, public.currency_code, numeric, text, timestamptz, boolean),
  public.admin_reject_payment(uuid, text),
  public.admin_dismiss_mismatch(uuid, text),
  public.admin_quote_record_credit(uuid, uuid),
  public.admin_credit_record(uuid, uuid, text),
  public.admin_record_receipt(
    uuid, text, public.currency_code, numeric, text, timestamptz, text),
  public.admin_adjust_credit(uuid, bigint, text, uuid),
  public.admin_record_cash_refund(uuid, bigint, text, text, text, uuid),
  public.admin_cancel_order(uuid, text),
  public.admin_find_buyers(text),
  public.admin_credit_notes(uuid),
  public.set_payment_method(public.currency_code, text, text, text, text)
  to authenticated;

grant execute on function
  public.record_evidence_inspection(uuid, boolean, text, text, text),
  public.record_provider_transaction(
    text, text, text, numeric, text, timestamptz, text),
  public.verify_pending_payment(uuid),
  public.claim_provider_sync(text, integer),
  public.finish_provider_sync(text, integer, text, integer)
  to service_role;
