-- Buyer ordering: administrator pricing and payment instructions, document
-- uploads, order creation and cancellation.
--
-- People change data through their own session (auth.uid() identifies them).
-- Facts only the application server can know, such as what is inside an uploaded
-- file, are recorded through functions that only the service role may call.
-- "DC" error codes carry messages that are safe to show.

alter table public.orders
  add column turnaround_minutes integer check (turnaround_minutes between 15 and 10080),
  add column requires_screenshot boolean not null default false,
  -- Read by the buyer, the assigned checker and the administrator.
  add column evidence_note text not null default ''
    check (char_length(evidence_note) <= 500);

-- What was ordered cannot change afterwards.
create trigger orders_protect_requirements
  before update on public.orders
  for each row execute function private.protect_columns(
    'turnaround_minutes', 'requires_screenshot', 'evidence_note', 'buyer_deadline_at'
  );

-- A screenshot the buyer asked for is as mandatory as the check's own reports.
create or replace function private.require_complete_reports()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  missing text;
begin
  select string_agg(required.kind::text, ', ' order by required.kind)
  into missing
  from (
    select unnest(s.required_report_kinds) as kind
    from public.service_types s
    where s.id = new.service_type_id
    union
    select 'screenshot'::public.report_kind
    where new.requires_screenshot
  ) as required
  where not exists (
    select 1 from public.reports r
    where r.order_id = new.id
      and r.seller_id = new.assigned_seller_id
      and r.kind = required.kind
      and r.scan_status = 'clean'
      and r.superseded_at is null
  );

  if missing is not null then
    raise exception 'Order cannot be delivered. Missing reports: %', missing
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

-- No payment can be opened against a cancelled order.
create function private.guard_payment_order()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  order_status public.order_status;
begin
  -- Waits for a cancellation that is in progress.
  select o.status into order_status
  from public.orders o where o.id = new.order_id for share;
  if order_status = 'cancelled' and new.status in ('pending', 'verified') then
    raise exception 'This order has been cancelled' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

create trigger payments_guard_order
  before insert on public.payments
  for each row execute function private.guard_payment_order();

-- Where buyers send money. One current method per currency.
create table public.payment_methods (
  id uuid primary key default gen_random_uuid(),
  currency public.currency_code not null,
  name text not null check (char_length(name) between 2 and 80),
  receiver text not null check (char_length(receiver) between 3 and 200),
  instructions text not null default '' check (char_length(instructions) <= 1000),
  created_by uuid not null references public.profiles (id) on delete restrict,
  created_at timestamptz not null default now(),
  retired_at timestamptz
);

create unique index payment_methods_one_current
  on public.payment_methods (currency) where retired_at is null;

create trigger payment_methods_protect
  before update on public.payment_methods
  for each row execute function private.protect_columns(
    'currency', 'name', 'receiver', 'instructions', 'created_by', 'created_at'
  );
create trigger payment_methods_no_delete
  before delete on public.payment_methods
  for each row execute function private.reject_change();
create trigger payment_methods_audit
  after insert or update on public.payment_methods
  for each row execute function private.audit_row('id');

-- A file on its way to becoming an order's document.
create type public.upload_status as enum ('awaiting', 'verified', 'rejected', 'used');

create table public.document_uploads (
  id uuid primary key default gen_random_uuid(),
  buyer_id uuid not null references public.profiles (id) on delete restrict,
  original_filename text not null check (
    char_length(original_filename) between 1 and 255
    and original_filename !~ '[/\\[:cntrl:]]'
  ),
  mime_type text not null check (mime_type in (
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  )),
  size_bytes bigint not null check (size_bytes between 1 and 26214400),
  -- Where the browser may write once.
  incoming_path text not null unique,
  -- Where the server moves the file before inspecting it. Never sent to browsers
  -- as a writable location.
  storage_path text unique,
  sha256 text check (sha256 ~ '^[0-9a-f]{64}$'),
  scan_status public.scan_status not null default 'pending',
  scanned_at timestamptz,
  status public.upload_status not null default 'awaiting',
  rejection_reason text check (char_length(rejection_reason) <= 500),
  order_id uuid unique references public.orders (id) on delete restrict,
  expires_at timestamptz not null default now() + interval '2 hours',
  created_at timestamptz not null default now(),
  constraint document_uploads_inspected check (
    status not in ('verified', 'used') or (storage_path is not null and sha256 is not null)
  ),
  constraint document_uploads_used check ((status = 'used') = (order_id is not null)),
  constraint document_uploads_scan_recorded check (
    (scan_status = 'pending') = (scanned_at is null)
  )
);

create index document_uploads_buyer_idx
  on public.document_uploads (buyer_id, created_at desc);

create trigger document_uploads_protect
  before update on public.document_uploads
  for each row execute function private.protect_columns(
    'buyer_id', 'original_filename', 'mime_type', 'size_bytes', 'incoming_path', 'created_at'
  );
create trigger document_uploads_no_delete
  before delete on public.document_uploads
  for each row execute function private.reject_change();

-- Locks the caller's profile, so one buyer's requests are handled one at a time.
create function private.require_buyer()
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := auth.uid();
begin
  perform 1 from public.profiles p
  where p.id = caller and p.role = 'buyer' and p.status = 'active'
  -- Does not block foreign key checks, so payment inserts cannot deadlock on it.
  for no key update;
  if not found then
    raise exception 'Only an active buyer account can do this' using errcode = 'DC403';
  end if;
  return caller;
end;
$$;

-- ---------------------------------------------------------------------------
-- Buyers
-- ---------------------------------------------------------------------------

create function public.register_upload(
  p_filename text, p_mime_type text, p_size_bytes bigint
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
  if p_size_bytes is null or p_size_bytes not between 1 and 26214400 then
    raise exception 'The file must be 25 MB or smaller' using errcode = 'DC422';
  end if;
  if (
    select count(*) from public.document_uploads u
    where u.buyer_id = caller and u.created_at > now() - interval '1 hour'
  ) >= 20 then
    raise exception 'Too many uploads. Try again in an hour' using errcode = 'DC429';
  end if;

  path := 'incoming/' || caller::text || '/' || new_id::text;
  insert into public.document_uploads
    (id, buyer_id, original_filename, mime_type, size_bytes, incoming_path)
  values (new_id, caller, p_filename, p_mime_type, p_size_bytes, path);

  return query select new_id, path;
end;
$$;

-- Creates the order, its price snapshot and its document together. The price and
-- exchange rate are the ones the buyer was shown, and must still be current.
create function public.place_order(
  p_upload_id uuid,
  p_price_id uuid,
  p_exchange_rate_id bigint,
  p_requires_screenshot boolean,
  p_evidence_note text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := private.require_buyer();
  upload public.document_uploads%rowtype;
  price public.buyer_prices%rowtype;
  rate public.exchange_rates%rowtype;
  note text := btrim(coalesce(p_evidence_note, ''));
  new_order uuid;
begin
  select * into upload from public.document_uploads u
  where u.id = p_upload_id and u.buyer_id = caller for update;
  if not found then
    raise exception 'Upload not found' using errcode = 'DC404';
  end if;
  -- A repeated submission returns the order already created.
  if upload.status = 'used' then
    return upload.order_id;
  end if;
  if upload.status <> 'verified' or upload.scan_status = 'infected' then
    raise exception 'This file cannot be used. Upload it again' using errcode = 'DC409';
  end if;
  if upload.expires_at <= now() then
    raise exception 'This upload has expired. Upload the file again' using errcode = 'DC409';
  end if;
  if char_length(note) > 500 then
    raise exception 'Use 500 characters or fewer' using errcode = 'DC422';
  end if;
  -- An order nobody can pay for would only expire.
  if not exists (select 1 from public.payment_methods m where m.retired_at is null) then
    raise exception 'Ordering is not available yet' using errcode = 'DC409';
  end if;

  -- The lock holds back a price change until this order is saved.
  select p.* into price
  from public.buyer_prices p
  join public.service_types s on s.id = p.service_type_id and s.is_active
  where p.id = p_price_id and p.retired_at is null
  for share of p;
  if not found then
    raise exception 'That price has changed. Check the new amount and confirm again'
      using errcode = 'DC409';
  end if;

  select * into rate from public.exchange_rates r order by r.id desc limit 1;
  if not found then
    raise exception 'Ordering is not available yet' using errcode = 'DC409';
  end if;
  if rate.id is distinct from p_exchange_rate_id then
    raise exception 'The exchange rate has changed. Check the new amount and confirm again'
      using errcode = 'DC409';
  end if;

  if (
    select count(*) from public.orders o
    where o.buyer_id = caller and o.status = 'awaiting_payment'
      and o.buyer_deadline_at > now()
  ) >= 10 then
    raise exception 'You have 10 unpaid orders. Pay for or cancel one first'
      using errcode = 'DC429';
  end if;

  perform set_config('app.status_reason', 'Order placed', true);
  insert into public.orders
    (buyer_id, service_type_id, buyer_deadline_at, turnaround_minutes,
     requires_screenshot, evidence_note)
  values (
    caller, price.service_type_id,
    now() + make_interval(mins => price.turnaround_minutes),
    price.turnaround_minutes, coalesce(p_requires_screenshot, false), note
  )
  returning id into new_order;

  insert into public.order_charges
    (order_id, buyer_id, price_kes_cents, kes_per_usdt, price_usdt)
  values (
    new_order, caller, price.price_kes_cents, rate.kes_per_usdt,
    private.kes_cents_to_usdt(price.price_kes_cents, rate.kes_per_usdt)
  );

  insert into public.documents
    (order_id, uploaded_by, storage_path, original_filename, mime_type,
     size_bytes, sha256, scan_status, scanned_at)
  values (
    new_order, caller, upload.storage_path, upload.original_filename, upload.mime_type,
    upload.size_bytes, upload.sha256, upload.scan_status, upload.scanned_at
  );

  update public.document_uploads
  set status = 'used', order_id = new_order
  where id = upload.id;

  return new_order;
end;
$$;

-- A buyer may cancel only while nothing has been paid or released.
create function public.cancel_order(p_order_id uuid)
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
  ) or exists (
    select 1 from public.credit_ledger l where l.order_id = p_order_id
  ) then
    raise exception 'A payment is recorded for this order, so it cannot be cancelled here'
      using errcode = 'DC409';
  end if;

  perform set_config('app.status_reason', 'Cancelled by buyer', true);
  update public.orders
  set status = 'cancelled', cancelled_at = now(), cancellation_reason = 'Cancelled by buyer'
  where id = p_order_id;
  update public.order_charges set voided_at = now()
  where order_id = p_order_id and voided_at is null and settled_at is null;
end;
$$;

-- A buyer's view of their order history: no checker or staff identities.
create function public.order_timeline(p_order_id uuid)
returns table (to_status public.order_status, created_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select h.to_status, h.created_at
  from public.order_status_history h
  join public.orders o on o.id = h.order_id
  where h.order_id = p_order_id
    and (o.buyer_id = private.active_uid() or private.is_admin())
  order by h.id;
$$;

-- ---------------------------------------------------------------------------
-- Application server only
-- ---------------------------------------------------------------------------

create function public.record_upload_inspection(
  p_upload_id uuid,
  p_accepted boolean,
  p_sha256 text,
  p_scan_status public.scan_status,
  -- Where an accepted file was stored, or why a file was rejected.
  p_storage_path text default null,
  p_reason text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.document_uploads
  set status = case when p_accepted then 'verified' else 'rejected' end::public.upload_status,
      storage_path = case when p_accepted then p_storage_path end,
      sha256 = p_sha256,
      scan_status = p_scan_status,
      scanned_at = case when p_scan_status <> 'pending' then now() end,
      rejection_reason = left(p_reason, 500)
  where id = p_upload_id and status = 'awaiting';
  if not found then
    raise exception 'This upload has already been processed' using errcode = 'DC409';
  end if;
end;
$$;

-- For a scanner that reports after the order exists. A clean or infected result
-- is final.
create function public.record_document_scan(
  p_document_id uuid, p_status public.scan_status
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_status is null or p_status = 'pending' then
    raise exception 'A scan result is required' using errcode = 'DC422';
  end if;
  update public.documents
  set scan_status = p_status, scanned_at = now()
  where id = p_document_id and scan_status in ('pending', 'failed');
  if not found then
    raise exception 'This document has no scan outstanding' using errcode = 'DC409';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Administrator
-- ---------------------------------------------------------------------------

create function public.set_buyer_price(
  p_service_type_id uuid, p_turnaround_minutes integer, p_price_kes_cents bigint
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  admin_id uuid := private.require_admin();
  previous bigint;
  price_id uuid;
begin
  if p_turnaround_minutes is null or p_turnaround_minutes not between 15 and 10080 then
    raise exception 'Choose a turnaround time' using errcode = 'DC422';
  end if;
  if p_price_kes_cents is null or p_price_kes_cents not between 100 and 10000000 then
    raise exception 'A price must be between KES 1 and KES 100,000' using errcode = 'DC422';
  end if;
  -- Serialises price changes for one check type.
  perform 1 from public.service_types s
  where s.id = p_service_type_id and s.is_active for update;
  if not found then
    raise exception 'That check type is not available' using errcode = 'DC422';
  end if;

  select p.price_kes_cents into previous from public.buyer_prices p
  where p.service_type_id = p_service_type_id
    and p.turnaround_minutes = p_turnaround_minutes and p.retired_at is null;
  if previous = p_price_kes_cents then
    raise exception 'That is already the price' using errcode = 'DC409';
  end if;

  update public.buyer_prices set retired_at = now()
  where service_type_id = p_service_type_id
    and turnaround_minutes = p_turnaround_minutes and retired_at is null;
  insert into public.buyer_prices
    (service_type_id, turnaround_minutes, price_kes_cents, created_by)
  values (p_service_type_id, p_turnaround_minutes, p_price_kes_cents, admin_id)
  returning id into price_id;

  perform private.log_decision(
    'buyer_price.set', 'buyer_prices', price_id,
    jsonb_build_object(
      'service_type_id', p_service_type_id,
      'turnaround_minutes', p_turnaround_minutes,
      'price_kes_cents', p_price_kes_cents,
      'previous_price_kes_cents', previous
    )
  );
  return price_id;
end;
$$;

create function public.retire_buyer_price(p_price_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  admin_id uuid := private.require_admin();
  price public.buyer_prices%rowtype;
begin
  update public.buyer_prices set retired_at = now()
  where id = p_price_id and retired_at is null
  returning * into price;
  if not found then
    raise exception 'That price was already withdrawn' using errcode = 'DC409';
  end if;
  perform private.log_decision(
    'buyer_price.retired', 'buyer_prices', p_price_id,
    jsonb_build_object(
      'turnaround_minutes', price.turnaround_minutes,
      'price_kes_cents', price.price_kes_cents
    )
  );
end;
$$;

create function public.set_exchange_rate(p_kes_per_usdt numeric)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  admin_id uuid := private.require_admin();
  previous numeric;
  rate_id bigint;
begin
  if p_kes_per_usdt is null or p_kes_per_usdt not between 1 and 100000
     or p_kes_per_usdt <> round(p_kes_per_usdt, 4) then
    raise exception 'Enter KES per USDT between 1 and 100,000, with up to 4 decimals'
      using errcode = 'DC422';
  end if;
  select r.kes_per_usdt into previous
  from public.exchange_rates r order by r.id desc limit 1;
  if previous = p_kes_per_usdt then
    raise exception 'That is already the exchange rate' using errcode = 'DC409';
  end if;

  insert into public.exchange_rates (kes_per_usdt, set_by)
  values (p_kes_per_usdt, admin_id)
  returning id into rate_id;

  insert into public.audit_logs (actor_id, action, entity_type, entity_id, metadata)
  values (admin_id, 'exchange_rate.set', 'exchange_rates', rate_id::text,
    jsonb_strip_nulls(jsonb_build_object(
      'kes_per_usdt', p_kes_per_usdt, 'previous_kes_per_usdt', previous)));
  return rate_id;
end;
$$;

create function public.set_payment_method(
  p_currency public.currency_code, p_name text, p_receiver text, p_instructions text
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
     or p_currency is null then
    raise exception 'Check the payment method details' using errcode = 'DC422';
  end if;

  update public.payment_methods set retired_at = now()
  where currency = p_currency and retired_at is null;
  insert into public.payment_methods (currency, name, receiver, instructions, created_by)
  values (p_currency, btrim(p_name), btrim(p_receiver),
          btrim(coalesce(p_instructions, '')), admin_id)
  returning id into method_id;

  perform private.log_decision(
    'payment_method.set', 'payment_methods', method_id,
    jsonb_build_object('currency', p_currency, 'name', btrim(p_name),
                       'receiver', btrim(p_receiver))
  );
  return method_id;
end;
$$;

create function public.retire_payment_method(p_method_id uuid)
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
  perform private.log_decision(
    'payment_method.retired', 'payment_methods', p_method_id,
    jsonb_build_object('currency', method.currency, 'name', method.name)
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges and row level security
-- ---------------------------------------------------------------------------

revoke all on public.payment_methods, public.document_uploads
  from anon, authenticated, service_role;
grant select, insert, update on public.payment_methods, public.document_uploads
  to service_role;
grant select on public.payment_methods, public.document_uploads to authenticated;

alter table public.payment_methods enable row level security;
alter table public.document_uploads enable row level security;

create policy payment_methods_read on public.payment_methods for select to authenticated
  using (
    ((select private.my_role()) = 'buyer' and retired_at is null)
    or (select private.is_admin())
  );

create policy document_uploads_read on public.document_uploads
  for select to authenticated
  using (buyer_id = (select private.active_uid()) or (select private.is_admin()));

-- PostgreSQL grants new functions to everyone, so revoke first.
revoke all on function
  private.guard_payment_order(),
  private.require_buyer(),
  public.register_upload(text, text, bigint),
  public.place_order(uuid, uuid, bigint, boolean, text),
  public.cancel_order(uuid),
  public.order_timeline(uuid),
  public.record_upload_inspection(uuid, boolean, text, public.scan_status, text, text),
  public.record_document_scan(uuid, public.scan_status),
  public.set_buyer_price(uuid, integer, bigint),
  public.retire_buyer_price(uuid),
  public.set_exchange_rate(numeric),
  public.set_payment_method(public.currency_code, text, text, text),
  public.retire_payment_method(uuid)
  from public, anon, authenticated, service_role;

grant execute on function
  public.register_upload(text, text, bigint),
  public.place_order(uuid, uuid, bigint, boolean, text),
  public.cancel_order(uuid),
  public.order_timeline(uuid),
  public.set_buyer_price(uuid, integer, bigint),
  public.retire_buyer_price(uuid),
  public.set_exchange_rate(numeric),
  public.set_payment_method(public.currency_code, text, text, text),
  public.retire_payment_method(uuid)
  to authenticated;

grant execute on function
  public.record_upload_inspection(uuid, boolean, text, public.scan_status, text, text),
  public.record_document_scan(uuid, public.scan_status)
  to service_role;
