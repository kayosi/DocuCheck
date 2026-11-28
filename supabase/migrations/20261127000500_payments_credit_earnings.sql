-- Buyer charges, payments, website credit, pay-later, seller earnings and payouts.
-- Money is stored as integer KES cents, or exact numeric for provider amounts.

-- KES cents converted to USDT, rounded up to 2 decimal places.
-- Mirrored by src/lib/money.ts.
create function private.kes_cents_to_usdt(kes_cents bigint, kes_per_usdt numeric)
returns numeric
language sql
immutable
strict
set search_path = ''
as $$
  -- div() is exact integer division, so no intermediate rounding can occur.
  select (
    div(kes_cents::numeric * 10000, kes_per_usdt * 10000)
    + case when mod(kes_cents::numeric * 10000, kes_per_usdt * 10000) > 0 then 1 else 0 end
  ) / 100;
$$;

-- Price snapshot for one order. Readable by its buyer and the administrator only.
create table public.order_charges (
  order_id uuid primary key references public.orders (id) on delete restrict,
  buyer_id uuid not null references public.profiles (id) on delete restrict,
  price_kes_cents bigint not null check (price_kes_cents > 0),
  kes_per_usdt numeric(12, 4) not null check (kes_per_usdt > 0),
  price_usdt numeric(20, 6) not null,
  credit_applied_kes_cents bigint not null default 0,
  payment_due_at timestamptz,
  settled_at timestamptz,
  voided_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint order_charges_usdt_matches check (
    price_usdt = private.kes_cents_to_usdt(price_kes_cents, kes_per_usdt)
  ),
  constraint order_charges_credit_range check (
    credit_applied_kes_cents between 0 and price_kes_cents
  ),
  constraint order_charges_single_outcome check (settled_at is null or voided_at is null)
);

create index order_charges_buyer_idx on public.order_charges (buyer_id);

create function private.require_order_buyer()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.orders o
    where o.id = new.order_id and o.buyer_id = new.buyer_id
  ) then
    raise exception 'Buyer does not match the order'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

create trigger order_charges_guard
  before insert on public.order_charges
  for each row execute function private.require_order_buyer();
create trigger order_charges_protect
  before update on public.order_charges
  for each row execute function private.protect_columns(
    'order_id', 'buyer_id', 'price_kes_cents', 'kes_per_usdt', 'price_usdt', 'created_at'
  );
create trigger order_charges_set_updated_at
  before update on public.order_charges
  for each row execute function private.set_updated_at();
create trigger order_charges_no_delete
  before delete on public.order_charges
  for each row execute function private.reject_change();

create table public.payments (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders (id) on delete restrict,
  buyer_id uuid not null references public.profiles (id) on delete restrict,
  provider text not null check (provider ~ '^[a-z0-9_]{2,40}$'),
  -- Plain ASCII only, so padding or look-alike characters cannot disguise reuse.
  provider_transaction_id text not null check (
    provider_transaction_id ~ '^[A-Za-z0-9._:-]{4,128}$'
  ),
  status public.payment_status not null default 'pending',
  -- What the platform asked for.
  currency public.currency_code not null,
  expected_amount numeric(20, 6) not null check (expected_amount > 0),
  expected_receiver text not null check (char_length(expected_receiver) between 3 and 200),
  -- What the trusted payment record says happened.
  received_currency public.currency_code,
  received_amount numeric(20, 6),
  received_by text,
  paid_at timestamptz,
  verification_source public.verification_source,
  verified_at timestamptz,
  verified_by uuid references public.profiles (id) on delete restrict,
  failure_reason text check (char_length(failure_reason) <= 500),
  -- A screenshot is supporting evidence only and never verifies a payment.
  evidence_storage_path text unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint payments_verified_matches_record check (
    status <> 'verified' or (
      received_currency is not null and received_currency = currency
      and received_amount is not null and received_amount = expected_amount
      and received_by is not null and received_by = expected_receiver
      and paid_at is not null
      and verification_source is not null
      and verified_at is not null
    )
  ),
  constraint payments_manual_verifier_recorded check (
    verification_source is distinct from 'admin_manual' or verified_by is not null
  )
);

-- A transaction id can back only one live payment, whatever its letter case.
create unique index payments_transaction_id_unused
  on public.payments (lower(provider_transaction_id))
  where status in ('pending', 'verified');
create unique index payments_one_verified_per_order
  on public.payments (order_id) where status = 'verified';
create index payments_buyer_idx on public.payments (buyer_id, created_at desc);
create index payments_status_idx on public.payments (status, created_at);

create function private.guard_payment_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.status <> 'pending' then
    raise exception 'A % payment is final and cannot be changed', old.status
      using errcode = 'restrict_violation';
  end if;
  return new;
end;
$$;

create trigger payments_guard_insert
  before insert on public.payments
  for each row execute function private.require_order_buyer();
create trigger payments_guard_update
  before update on public.payments
  for each row execute function private.guard_payment_update();
create trigger payments_protect
  before update on public.payments
  for each row execute function private.protect_columns(
    'order_id', 'buyer_id', 'provider', 'provider_transaction_id',
    'currency', 'expected_amount', 'expected_receiver', 'created_at'
  );
create trigger payments_set_updated_at
  before update on public.payments
  for each row execute function private.set_updated_at();
create trigger payments_no_delete
  before delete on public.payments
  for each row execute function private.reject_change();

-- Website credit is an append-only ledger. The balance is always the sum.
create table public.credit_ledger (
  id bigint generated always as identity primary key,
  buyer_id uuid not null references public.profiles (id) on delete restrict,
  amount_kes_cents bigint not null check (amount_kes_cents <> 0),
  entry_type public.credit_entry_type not null,
  order_id uuid references public.orders (id) on delete restrict,
  external_reference text check (char_length(external_reference) between 3 and 200),
  note text check (char_length(note) <= 500),
  idempotency_key text not null unique check (char_length(idempotency_key) between 8 and 200),
  created_by uuid references public.profiles (id) on delete restrict,
  created_at timestamptz not null default now(),
  constraint credit_ledger_entry_rules check (
    case entry_type
      when 'cancellation_credit' then amount_kes_cents > 0 and order_id is not null
      when 'order_spend' then amount_kes_cents < 0 and order_id is not null
      when 'cash_refund' then
        amount_kes_cents < 0 and external_reference is not null and created_by is not null
      when 'admin_adjustment' then note is not null and created_by is not null
    end
  )
);

create unique index credit_ledger_one_cancellation_credit
  on public.credit_ledger (order_id) where entry_type = 'cancellation_credit';
create index credit_ledger_buyer_idx on public.credit_ledger (buyer_id, id desc);

create function private.guard_credit_entry()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  balance numeric;
begin
  -- Serialises concurrent spending by the same buyer.
  perform pg_advisory_xact_lock(hashtextextended('buyer-credit:' || new.buyer_id::text, 0));

  if new.order_id is not null and not exists (
    select 1 from public.orders o
    where o.id = new.order_id and o.buyer_id = new.buyer_id
  ) then
    raise exception 'Buyer does not match the order' using errcode = 'check_violation';
  end if;

  if not exists (
    select 1 from public.profiles p where p.id = new.buyer_id and p.role = 'buyer'
  ) then
    raise exception 'Only buyer accounts can hold credit' using errcode = 'check_violation';
  end if;

  select coalesce(sum(amount_kes_cents), 0) into balance
  from public.credit_ledger where buyer_id = new.buyer_id;

  if balance + new.amount_kes_cents < 0 then
    raise exception 'Insufficient website credit' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

create trigger credit_ledger_guard
  before insert on public.credit_ledger
  for each row execute function private.guard_credit_entry();
create trigger credit_ledger_append_only
  before update or delete on public.credit_ledger
  for each row execute function private.reject_change();

create view public.buyer_credit_balances
with (security_invoker = true)
as
  select buyer_id, sum(amount_kes_cents)::bigint as balance_kes_cents
  from public.credit_ledger
  group by buyer_id;

create table public.pay_later_accounts (
  buyer_id uuid primary key references public.profiles (id) on delete restrict,
  status public.pay_later_status not null default 'approved',
  approved_by uuid not null references public.profiles (id) on delete restrict,
  approved_at timestamptz not null default now(),
  status_reason text check (char_length(status_reason) <= 500),
  updated_at timestamptz not null default now()
);

create trigger pay_later_accounts_set_updated_at
  before update on public.pay_later_accounts
  for each row execute function private.set_updated_at();
create trigger pay_later_accounts_no_delete
  before delete on public.pay_later_accounts
  for each row execute function private.reject_change();

-- The access gate: sellers may only see a file once the stated basis is real.
create function private.verify_order_access()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  charge public.order_charges%rowtype;
  unpaid integer;
begin
  select * into charge from public.order_charges c where c.order_id = new.id;
  if not found or charge.voided_at is not null then
    raise exception 'Order has no payable charge' using errcode = 'check_violation';
  end if;

  if new.access_basis = 'verified_payment' then
    if not exists (
      select 1 from public.payments p
      where p.order_id = new.id
        and p.status = 'verified'
        and p.expected_amount >= case p.currency
          when 'KES' then
            (charge.price_kes_cents - charge.credit_applied_kes_cents)::numeric / 100
          else private.kes_cents_to_usdt(
            charge.price_kes_cents - charge.credit_applied_kes_cents, charge.kes_per_usdt)
        end
    ) then
      raise exception 'No verified payment covers this order' using errcode = 'check_violation';
    end if;
    -- Any credit counted against the price must really have been spent.
    if charge.credit_applied_kes_cents > coalesce((
      select -sum(l.amount_kes_cents) from public.credit_ledger l
      where l.order_id = new.id and l.entry_type = 'order_spend'
    ), 0) then
      raise exception 'Applied website credit has not been spent'
        using errcode = 'check_violation';
    end if;

  elsif new.access_basis = 'website_credit' then
    if charge.credit_applied_kes_cents <> charge.price_kes_cents
       or charge.price_kes_cents > coalesce((
         select -sum(l.amount_kes_cents) from public.credit_ledger l
         where l.order_id = new.id and l.entry_type = 'order_spend'
       ), 0) then
      raise exception 'Website credit does not cover this order'
        using errcode = 'check_violation';
    end if;

  elsif new.access_basis = 'pay_later' then
    -- Locks the approval row so concurrent orders are counted one at a time.
    perform 1 from public.pay_later_accounts a
    where a.buyer_id = new.buyer_id and a.status = 'approved'
    for update;
    if not found then
      raise exception 'Buyer is not approved for pay later' using errcode = 'check_violation';
    end if;
    select count(*) into unpaid
    from public.orders o
    join public.order_charges c on c.order_id = o.id
    where o.buyer_id = new.buyer_id
      and o.id <> new.id
      and o.access_basis = 'pay_later'
      and o.status <> 'cancelled'
      and c.settled_at is null
      and c.voided_at is null;
    if unpaid >= 5 then
      raise exception 'Buyer already has five unpaid pay-later orders'
        using errcode = 'check_violation';
    end if;
  end if;

  return new;
end;
$$;

create trigger orders_verify_access
  before update on public.orders
  for each row
  when (old.access_basis is null and new.access_basis is not null)
  execute function private.verify_order_access();

create table public.seller_payouts (
  id uuid primary key default gen_random_uuid(),
  seller_id uuid not null references public.profiles (id) on delete restrict,
  amount_kes_cents bigint not null check (amount_kes_cents > 0),
  method text not null check (method ~ '^[a-z0-9_]{2,40}$'),
  external_reference text not null check (char_length(external_reference) between 3 and 200),
  note text check (char_length(note) <= 500),
  paid_at timestamptz not null,
  recorded_by uuid not null references public.profiles (id) on delete restrict,
  created_at timestamptz not null default now()
);

create unique index seller_payouts_reference_unused
  on public.seller_payouts (method, lower(external_reference));
create index seller_payouts_seller_idx on public.seller_payouts (seller_id, paid_at desc);

create trigger seller_payouts_append_only
  before update or delete on public.seller_payouts
  for each row execute function private.reject_change();

create table public.seller_earnings (
  id uuid primary key default gen_random_uuid(),
  seller_id uuid not null references public.profiles (id) on delete restrict,
  order_id uuid not null references public.orders (id) on delete restrict,
  amount_kes_cents bigint not null check (amount_kes_cents > 0),
  status public.earning_status not null default 'pending',
  hold_reason text check (char_length(hold_reason) <= 500),
  payout_id uuid references public.seller_payouts (id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint seller_earnings_hold_explained check (
    status <> 'held' or hold_reason is not null
  ),
  constraint seller_earnings_payout_linked check ((status = 'paid') = (payout_id is not null))
);

create unique index seller_earnings_one_live_per_order
  on public.seller_earnings (order_id) where status <> 'voided';
create index seller_earnings_seller_idx on public.seller_earnings (seller_id, status);

create function private.guard_earning()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if not exists (
      select 1 from public.order_assignments a
      where a.order_id = new.order_id
        and a.seller_id = new.seller_id
        and a.released_at is null
        and a.agreed_rate_kes_cents = new.amount_kes_cents
    ) then
      raise exception 'Earning must match the seller and agreed rate of the assignment'
        using errcode = 'check_violation';
    end if;
  else
    if old.status in ('paid', 'voided') then
      raise exception 'A % earning is final and cannot be changed', old.status
        using errcode = 'restrict_violation';
    end if;
    if new.payout_id is not null and not exists (
      select 1 from public.seller_payouts p
      where p.id = new.payout_id and p.seller_id = new.seller_id
    ) then
      raise exception 'Payout belongs to a different seller' using errcode = 'check_violation';
    end if;
    if new.status = 'paid' and old.status <> 'payable' then
      raise exception 'Only a payable earning can be paid' using errcode = 'check_violation';
    end if;
  end if;
  return new;
end;
$$;

create trigger seller_earnings_guard
  before insert or update on public.seller_earnings
  for each row execute function private.guard_earning();
create trigger seller_earnings_protect
  before update on public.seller_earnings
  for each row execute function private.protect_columns(
    'seller_id', 'order_id', 'amount_kes_cents', 'created_at'
  );
create trigger seller_earnings_set_updated_at
  before update on public.seller_earnings
  for each row execute function private.set_updated_at();
create trigger seller_earnings_no_delete
  before delete on public.seller_earnings
  for each row execute function private.reject_change();

-- An account never moves between the buying and selling sides once it has
-- activity, because it could then compare buyer prices with seller rates.
create function private.guard_role_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.role = 'seller' and (
    exists (select 1 from public.orders o where o.buyer_id = new.id)
    or exists (select 1 from public.credit_ledger l where l.buyer_id = new.id)
  ) then
    raise exception 'An account with buyer activity cannot become a seller'
      using errcode = 'check_violation';
  end if;
  if new.role = 'buyer'
     and exists (select 1 from public.order_assignments a where a.seller_id = new.id) then
    raise exception 'An account with seller activity cannot become a buyer'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

create trigger profiles_guard_role_change
  before update on public.profiles
  for each row
  when (old.role is distinct from new.role)
  execute function private.guard_role_change();
