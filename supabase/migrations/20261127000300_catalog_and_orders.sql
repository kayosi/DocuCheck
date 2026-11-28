-- Checking types, administrator-controlled pricing, orders and status history.
--
-- No prices or rates are stored on public.orders: buyers and assigned sellers can
-- both read an order row, so money lives in role-specific tables.

create table public.service_types (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[a-z0-9_]{2,40}$'),
  name text not null check (char_length(name) between 2 and 80),
  description text not null default '' check (char_length(description) <= 500),
  required_report_kinds public.report_kind[] not null
    check (cardinality(required_report_kinds) between 1 and 3),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger service_types_set_updated_at
  before update on public.service_types
  for each row execute function private.set_updated_at();
-- Changing what a check includes would change orders already placed. Retire the
-- type and create a new one instead.
create trigger service_types_protect
  before update on public.service_types
  for each row execute function private.protect_columns('code', 'required_report_kinds');

-- What buyers pay. Never readable by sellers.
create table public.buyer_prices (
  id uuid primary key default gen_random_uuid(),
  service_type_id uuid not null references public.service_types (id) on delete restrict,
  turnaround_minutes integer not null check (turnaround_minutes between 15 and 10080),
  price_kes_cents bigint not null check (price_kes_cents > 0),
  created_by uuid not null references public.profiles (id) on delete restrict,
  created_at timestamptz not null default now(),
  retired_at timestamptz
);

create unique index buyer_prices_one_current
  on public.buyer_prices (service_type_id, turnaround_minutes) where retired_at is null;

create trigger buyer_prices_protect
  before update on public.buyer_prices
  for each row execute function private.protect_columns(
    'service_type_id', 'turnaround_minutes', 'price_kes_cents', 'created_by', 'created_at'
  );
create trigger buyer_prices_no_delete
  before delete on public.buyer_prices
  for each row execute function private.reject_change();

-- KES per 1 USDT, set by the administrator. The latest row is current.
create table public.exchange_rates (
  id bigint generated always as identity primary key,
  kes_per_usdt numeric(12, 4) not null check (kes_per_usdt > 0),
  set_by uuid not null references public.profiles (id) on delete restrict,
  created_at timestamptz not null default now()
);

create trigger exchange_rates_append_only
  before update or delete on public.exchange_rates
  for each row execute function private.reject_change();

-- What sellers earn: proposed by the seller, decided by the administrator.
-- Never readable by buyers.
create table public.seller_rates (
  id uuid primary key default gen_random_uuid(),
  seller_id uuid not null references public.profiles (id) on delete restrict,
  service_type_id uuid not null references public.service_types (id) on delete restrict,
  rate_kes_cents bigint not null check (rate_kes_cents > 0),
  status public.rate_status not null default 'proposed',
  decided_by uuid references public.profiles (id) on delete restrict,
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint seller_rates_decision_recorded check (
    status = 'proposed' or (decided_by is not null and decided_at is not null)
  )
);

create unique index seller_rates_one_approved
  on public.seller_rates (seller_id, service_type_id) where status = 'approved';
create unique index seller_rates_one_proposed
  on public.seller_rates (seller_id, service_type_id) where status = 'proposed';

create trigger seller_rates_protect
  before update on public.seller_rates
  for each row execute function private.protect_columns(
    'seller_id', 'service_type_id', 'rate_kes_cents', 'created_at'
  );
create trigger seller_rates_set_updated_at
  before update on public.seller_rates
  for each row execute function private.set_updated_at();
create trigger seller_rates_no_delete
  before delete on public.seller_rates
  for each row execute function private.reject_change();

create table public.orders (
  id uuid primary key default gen_random_uuid(),
  order_number bigint generated always as identity (start with 1001) unique,
  buyer_id uuid not null references public.profiles (id) on delete restrict,
  service_type_id uuid not null references public.service_types (id) on delete restrict,
  status public.order_status not null default 'awaiting_payment',
  buyer_deadline_at timestamptz not null,
  -- Why sellers may see the file. Null until payment or pay-later is authorised.
  access_basis public.access_basis,
  access_granted_at timestamptz,
  assigned_seller_id uuid references public.profiles (id) on delete restrict,
  upload_due_at timestamptz,
  delivered_at timestamptz,
  completed_at timestamptz,
  cancelled_at timestamptz,
  cancellation_reason text check (char_length(cancellation_reason) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint orders_deadline_after_creation check (buyer_deadline_at > created_at),
  constraint orders_access_complete check (
    (access_basis is null) = (access_granted_at is null)
  ),
  constraint orders_access_required check (
    status in ('awaiting_payment', 'cancelled') or access_basis is not null
  ),
  constraint orders_no_self_assignment check (assigned_seller_id <> buyer_id),
  constraint orders_seller_required check (
    status not in ('assigned', 'delivered', 'completed')
    or (assigned_seller_id is not null and upload_due_at is not null)
  ),
  constraint orders_seller_absent check (
    status not in ('awaiting_payment', 'available') or assigned_seller_id is null
  ),
  constraint orders_upload_due_within_deadline check (upload_due_at <= buyer_deadline_at),
  constraint orders_delivery_recorded check (
    status not in ('delivered', 'completed') or delivered_at is not null
  ),
  constraint orders_completion_recorded check (
    status <> 'completed' or completed_at is not null
  ),
  constraint orders_cancellation_recorded check (
    status <> 'cancelled' or (cancelled_at is not null and cancellation_reason is not null)
  )
);

create index orders_buyer_idx on public.orders (buyer_id, created_at desc);
create index orders_seller_idx on public.orders (assigned_seller_id, status);
create index orders_status_deadline_idx on public.orders (status, buyer_deadline_at);

-- Mirrored by src/features/orders/status.ts; a database test keeps them in step.
create function private.order_transition_allowed(
  from_status public.order_status,
  to_status public.order_status
)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select (from_status::text, to_status::text) in (
    ('awaiting_payment', 'available'),
    ('awaiting_payment', 'cancelled'),
    ('available', 'assigned'),
    ('available', 'cancelled'),
    ('assigned', 'available'),
    ('assigned', 'delivered'),
    ('assigned', 'cancelled'),
    ('delivered', 'completed'),
    ('delivered', 'cancelled')
  );
$$;

create function private.guard_order()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  active_jobs integer;
begin
  if tg_op = 'INSERT' then
    if new.status <> 'awaiting_payment' or new.access_basis is not null then
      raise exception 'New orders must start unpaid in awaiting_payment'
        using errcode = 'check_violation';
    end if;
    if not exists (
      select 1 from public.profiles p
      where p.id = new.buyer_id and p.role = 'buyer' and p.status = 'active'
    ) then
      raise exception 'Only an active buyer account can own an order'
        using errcode = 'check_violation';
    end if;
    return new;
  end if;

  if new.status <> old.status
     and not private.order_transition_allowed(old.status, new.status) then
    raise exception 'Order status cannot change from % to %', old.status, new.status
      using errcode = 'check_violation';
  end if;

  if old.access_basis is not null
     and (new.access_basis is distinct from old.access_basis
          or new.access_granted_at is distinct from old.access_granted_at) then
    raise exception 'Order access authorisation cannot be changed'
      using errcode = 'restrict_violation';
  end if;

  if old.access_basis is null
     and new.access_basis is not null
     and not (old.status = 'awaiting_payment' and new.status = 'available') then
    raise exception 'Access can only be authorised when releasing an unpaid order'
      using errcode = 'check_violation';
  end if;

  -- A booked order can be released, but never handed straight to another seller.
  if old.assigned_seller_id is not null
     and new.assigned_seller_id is not null
     and new.assigned_seller_id <> old.assigned_seller_id then
    raise exception 'Order is already assigned to another seller'
      using errcode = 'unique_violation';
  end if;

  if old.assigned_seller_id is null
     and new.assigned_seller_id is not null
     and not (old.status = 'available' and new.status = 'assigned') then
    raise exception 'A seller can only be assigned when booking an available order'
      using errcode = 'check_violation';
  end if;

  if new.status = 'assigned' and old.status <> 'assigned' then
    -- Serialises concurrent bookings by the same seller.
    perform pg_advisory_xact_lock(
      hashtextextended('seller-jobs:' || new.assigned_seller_id::text, 0)
    );
    if not private.is_active_seller(new.assigned_seller_id) then
      raise exception 'Seller is not approved and active'
        using errcode = 'check_violation';
    end if;
    select count(*) into active_jobs
    from public.orders o
    where o.assigned_seller_id = new.assigned_seller_id
      and o.status = 'assigned'
      and o.id <> new.id;
    if active_jobs >= 2 then
      raise exception 'Seller already has two active jobs'
        using errcode = 'check_violation';
    end if;
    if new.upload_due_at <= now() then
      raise exception 'Upload deadline must be in the future'
        using errcode = 'check_violation';
    end if;
  end if;

  return new;
end;
$$;

create trigger orders_guard
  before insert or update on public.orders
  for each row execute function private.guard_order();
create trigger orders_protect
  before update on public.orders
  for each row execute function private.protect_columns(
    'order_number', 'buyer_id', 'service_type_id', 'created_at'
  );
create trigger orders_set_updated_at
  before update on public.orders
  for each row execute function private.set_updated_at();
create trigger orders_no_delete
  before delete on public.orders
  for each row execute function private.reject_change();

create table public.order_assignments (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders (id) on delete restrict,
  seller_id uuid not null references public.profiles (id) on delete restrict,
  agreed_rate_kes_cents bigint not null check (agreed_rate_kes_cents > 0),
  assigned_at timestamptz not null default now(),
  upload_due_at timestamptz not null,
  released_at timestamptz,
  release_reason public.release_reason,
  constraint order_assignments_release_complete check (
    (released_at is null) = (release_reason is null)
  )
);

create unique index order_assignments_one_open_per_order
  on public.order_assignments (order_id) where released_at is null;
create index order_assignments_seller_idx
  on public.order_assignments (seller_id, assigned_at desc);

create function private.guard_assignment()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if not exists (
      select 1 from public.orders o
      where o.id = new.order_id
        and o.status = 'assigned'
        and o.assigned_seller_id = new.seller_id
    ) then
      raise exception 'Assignment must match the seller booked on the order'
        using errcode = 'check_violation';
    end if;
  elsif old.released_at is not null then
    raise exception 'A released assignment cannot be changed'
      using errcode = 'restrict_violation';
  end if;
  return new;
end;
$$;

create trigger order_assignments_guard
  before insert or update on public.order_assignments
  for each row execute function private.guard_assignment();
create trigger order_assignments_protect
  before update on public.order_assignments
  for each row execute function private.protect_columns(
    'order_id', 'seller_id', 'agreed_rate_kes_cents', 'assigned_at', 'upload_due_at'
  );
create trigger order_assignments_no_delete
  before delete on public.order_assignments
  for each row execute function private.reject_change();

create table public.order_status_history (
  id bigint generated always as identity primary key,
  order_id uuid not null references public.orders (id) on delete restrict,
  from_status public.order_status,
  to_status public.order_status not null,
  seller_id uuid references public.profiles (id) on delete restrict,
  changed_by uuid references public.profiles (id) on delete restrict,
  reason text check (char_length(reason) <= 500),
  created_at timestamptz not null default now()
);

create index order_status_history_order_idx
  on public.order_status_history (order_id, id);

create trigger order_status_history_append_only
  before update or delete on public.order_status_history
  for each row execute function private.reject_change();

-- Records every transition. Server code may set, per transaction:
--   app.actor_id       the user responsible (when using the service role)
--   app.status_reason  why the status changed
create function private.record_order_status()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and new.status = old.status then
    return null;
  end if;

  insert into public.order_status_history
    (order_id, from_status, to_status, seller_id, changed_by, reason)
  values (
    new.id,
    case when tg_op = 'UPDATE' then old.status end,
    new.status,
    coalesce(new.assigned_seller_id,
             case when tg_op = 'UPDATE' then old.assigned_seller_id end),
    coalesce(nullif(current_setting('app.actor_id', true), '')::uuid, auth.uid()),
    nullif(left(current_setting('app.status_reason', true), 500), '')
  );
  return null;
end;
$$;

create trigger orders_record_status
  after insert or update on public.orders
  for each row execute function private.record_order_status();
