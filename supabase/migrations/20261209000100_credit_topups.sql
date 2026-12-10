-- Credit top-up requests.
--
-- A buyer who has sent money asks for website credit by giving the transaction
-- ID. Nothing is credited from the claim. The administrator matches the ID to a
-- real payment record (or records the receipt they can see in the payment
-- account) and credit is worth what that record is worth, never what the buyer
-- typed. A screenshot is not part of this flow.

create table public.credit_topup_requests (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null unique,
  buyer_id uuid not null references public.profiles (id) on delete restrict,
  currency public.currency_code not null,
  claimed_amount numeric(24, 8) not null check (claimed_amount > 0 and claimed_amount <= 100000000),
  transaction_id text not null check (transaction_id ~ '^[A-Za-z0-9._:-]{4,128}$'),
  payer_note text not null default '' check (char_length(payer_note) <= 300),
  status text not null default 'pending' check (status in ('pending', 'credited', 'rejected')),
  decided_by uuid references public.profiles (id) on delete restrict,
  decided_at timestamptz,
  decision_note text check (char_length(decision_note) <= 1000),
  credit_record_id uuid references public.provider_transactions (id) on delete restrict,
  created_at timestamptz not null default now(),
  constraint topup_decision_shape check (
    case status
      when 'pending' then decided_at is null and decided_by is null and credit_record_id is null
      when 'credited' then decided_at is not null and decided_by is not null and credit_record_id is not null
      else decided_at is not null and decided_by is not null and decision_note is not null
    end
  )
);

-- One open or credited request per transaction ID. A rejected one frees the ID
-- so a buyer can correct a typing mistake.
create unique index credit_topup_open_txid
  on public.credit_topup_requests (lower(transaction_id)) where status <> 'rejected';
create index credit_topup_buyer_idx on public.credit_topup_requests (buyer_id, created_at desc);
create index credit_topup_status_idx on public.credit_topup_requests (status, created_at);

create trigger credit_topup_no_delete
  before delete on public.credit_topup_requests
  for each row execute function private.reject_change();
create trigger credit_topup_no_truncate
  before truncate on public.credit_topup_requests
  for each statement execute function private.reject_change();
create trigger credit_topup_protect
  before update on public.credit_topup_requests
  for each row execute function private.protect_columns(
    'id', 'request_id', 'buyer_id', 'currency', 'claimed_amount', 'transaction_id',
    'payer_note', 'created_at');
create trigger credit_topup_audit
  after insert or update on public.credit_topup_requests
  for each row execute function private.audit_row('id');

alter table public.credit_topup_requests enable row level security;
revoke all on public.credit_topup_requests from anon, authenticated, service_role;

-- A buyer asks for credit.
create function public.buyer_request_topup(
  p_currency public.currency_code,
  p_amount numeric,
  p_transaction_id text,
  p_payer_note text,
  p_request_id uuid
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := private.require_buyer();
  txid text := btrim(coalesce(p_transaction_id, ''));
  note text := btrim(coalesce(p_payer_note, ''));
  existing public.credit_topup_requests%rowtype;
  new_id uuid;
begin
  if p_request_id is null then
    raise exception 'The request could not be identified. Reload the page' using errcode = 'DC422';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('topup:' || caller::text, 0));

  select * into existing from public.credit_topup_requests r where r.request_id = p_request_id;
  if found then
    if existing.buyer_id = caller and lower(existing.transaction_id) = lower(txid) then
      return existing.id;
    end if;
    raise exception 'This form was already used. Reload the page' using errcode = 'DC409';
  end if;

  if txid !~ '^[A-Za-z0-9._:-]{4,128}$' then
    raise exception 'Enter the transaction ID without spaces' using errcode = 'DC422';
  end if;
  if p_currency is null or p_amount is null or p_amount <= 0 or p_amount > 100000000
     or p_amount <> round(p_amount, 8) then
    raise exception 'Enter the amount you sent' using errcode = 'DC422';
  end if;
  if char_length(note) > 300 then
    raise exception 'Use 300 characters or fewer' using errcode = 'DC422';
  end if;
  if (select count(*) from public.credit_topup_requests r
      where r.buyer_id = caller and r.status = 'pending') >= 3 then
    raise exception 'You have three requests waiting. Wait for a decision' using errcode = 'DC429';
  end if;
  if (select count(*) from public.credit_topup_requests r
      where r.buyer_id = caller and r.created_at > now() - interval '24 hours') >= 8 then
    raise exception 'Too many requests today. Try again tomorrow' using errcode = 'DC429';
  end if;
  -- Money already used for an order or as credit cannot be claimed again.
  if exists (
    select 1 from public.provider_transactions t
    join public.provider_transaction_uses u on u.record_id = t.id
    where lower(t.transaction_id) = lower(txid)
  ) then
    raise exception 'This transaction ID has already been used' using errcode = 'DC409';
  end if;
  if exists (
    select 1 from public.credit_topup_requests r
    where lower(r.transaction_id) = lower(txid) and r.status <> 'rejected'
  ) then
    raise exception 'This transaction ID has already been submitted' using errcode = 'DC409';
  end if;

  insert into public.credit_topup_requests
    (request_id, buyer_id, currency, claimed_amount, transaction_id, payer_note)
  values (p_request_id, caller, p_currency, p_amount, txid, note)
  returning id into new_id;

  perform private.notify_admins(
    'payment.topup_requested', 'Credit top-up waiting',
    'A buyer asked for credit. Open Top-ups to check the payment.',
    'topup:' || new_id::text);
  return new_id;
end;
$$;

create function public.buyer_topups()
returns table (
  id uuid, currency public.currency_code, claimed_amount numeric,
  transaction_id text, status text, decision_note text,
  credited_kes_cents bigint, created_at timestamptz, decided_at timestamptz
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
  select r.id, r.currency, r.claimed_amount, r.transaction_id, r.status,
         -- The buyer sees the reason only for a rejection.
         case when r.status = 'rejected' then r.decision_note end,
         (select l.amount_kes_cents from public.credit_ledger l
          where l.provider_record_id = r.credit_record_id
            and l.entry_type = 'payment_credit' limit 1),
         r.created_at, r.decided_at
  from public.credit_topup_requests r
  where r.buyer_id = caller
  order by r.created_at desc
  limit 30;
end;
$$;

-- The queue. For each request it shows whether a payment record with that ID
-- exists and what it says, so the administrator compares the claim to evidence.
create function public.admin_topups(p_status text default 'pending')
returns table (
  id uuid, buyer_id uuid, buyer_name text, buyer_email text,
  currency public.currency_code, claimed_amount numeric, transaction_id text,
  payer_note text, status text, decision_note text,
  created_at timestamptz, decided_at timestamptz,
  record_id uuid, record_currency text, record_amount numeric,
  record_receiver text, record_paid_at timestamptz, record_payer text,
  record_used boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_admin();
  if p_status is null or p_status not in ('pending', 'credited', 'rejected', 'all') then
    raise exception 'Choose a status' using errcode = 'DC422';
  end if;
  return query
  select r.id, r.buyer_id, pr.full_name, u.email::text, r.currency, r.claimed_amount,
         r.transaction_id, r.payer_note, r.status, r.decision_note,
         r.created_at, r.decided_at,
         t.id, t.currency, t.amount, t.receiver, t.paid_at, t.payer_name,
         exists (select 1 from public.provider_transaction_uses u where u.record_id = t.id)
  from public.credit_topup_requests r
  join public.profiles pr on pr.id = r.buyer_id
  join auth.users u on u.id = r.buyer_id
  left join public.provider_transactions t on lower(t.transaction_id) = lower(r.transaction_id)
  where p_status = 'all' or r.status = p_status
  order by r.created_at desc
  limit 100;
end;
$$;

-- Credit from an existing payment record that matches the request.
create function public.admin_fulfil_topup(p_topup_id uuid, p_note text)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  admin_id uuid := private.require_admin();
  note text := private.require_note(p_note);
  req public.credit_topup_requests%rowtype;
  record_id uuid;
  value bigint;
begin
  if char_length(note) > 500 then
    raise exception 'Use 500 characters or fewer' using errcode = 'DC422';
  end if;
  select * into req from public.credit_topup_requests r where r.id = p_topup_id for update;
  if not found then
    raise exception 'Request not found' using errcode = 'DC404';
  end if;
  if req.status <> 'pending' then
    raise exception 'This request has already been decided' using errcode = 'DC409';
  end if;
  select t.id into record_id from public.provider_transactions t
  where lower(t.transaction_id) = lower(req.transaction_id);
  if record_id is null then
    raise exception 'No payment record has this ID yet. Record the receipt or wait for the payment'
      using errcode = 'DC404';
  end if;
  value := private.credit_record(record_id, req.buyer_id, note, admin_id);
  update public.credit_topup_requests
     set status = 'credited', decided_by = admin_id, decided_at = now(),
         decision_note = note, credit_record_id = record_id
   where id = req.id;
  perform private.notify(req.buyer_id, 'payment.topup_credited', 'Credit added',
    'Your payment was confirmed and credit was added to your account.',
    'topup-credited:' || req.id::text);
  return value;
end;
$$;

-- The administrator can see the money in the payment account but no record
-- exists: record the receipt as seen and credit it, in one step.
create function public.admin_fulfil_topup_with_receipt(
  p_topup_id uuid,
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
  req public.credit_topup_requests%rowtype;
  record_id uuid;
  value bigint;
begin
  if char_length(note) > 500 then
    raise exception 'Use 500 characters or fewer' using errcode = 'DC422';
  end if;
  select * into req from public.credit_topup_requests r where r.id = p_topup_id for update;
  if not found then
    raise exception 'Request not found' using errcode = 'DC404';
  end if;
  if req.status <> 'pending' then
    raise exception 'This request has already been decided' using errcode = 'DC409';
  end if;
  if p_currency is null or p_amount is null or p_amount <= 0 or p_amount > 100000000
     or p_amount <> round(p_amount, 8) or p_paid_at is null
     or p_paid_at > now() + interval '5 minutes'
     or char_length(btrim(coalesce(p_receiver, ''))) not between 3 and 200 then
    raise exception 'Check the payment details' using errcode = 'DC422';
  end if;
  insert into public.provider_transactions
    (provider, transaction_id, currency, amount, receiver, paid_at, source, recorded_by)
  values ('manual', req.transaction_id, p_currency::text, p_amount, btrim(p_receiver),
          p_paid_at, 'admin_manual', admin_id)
  on conflict (lower(transaction_id)) do nothing
  returning id into record_id;
  if record_id is null then
    raise exception 'A payment record with this ID already exists. Use it instead'
      using errcode = 'DC409';
  end if;
  value := private.credit_record(record_id, req.buyer_id, note, admin_id);
  update public.credit_topup_requests
     set status = 'credited', decided_by = admin_id, decided_at = now(),
         decision_note = note, credit_record_id = record_id
   where id = req.id;
  perform private.notify(req.buyer_id, 'payment.topup_credited', 'Credit added',
    'Your payment was confirmed and credit was added to your account.',
    'topup-credited:' || req.id::text);
  return value;
end;
$$;

create function public.admin_reject_topup(p_topup_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  admin_id uuid := private.require_admin();
  reason text := private.require_note(p_reason);
  req public.credit_topup_requests%rowtype;
begin
  if char_length(reason) > 500 then
    raise exception 'Use 500 characters or fewer' using errcode = 'DC422';
  end if;
  select * into req from public.credit_topup_requests r where r.id = p_topup_id for update;
  if not found then
    raise exception 'Request not found' using errcode = 'DC404';
  end if;
  if req.status <> 'pending' then
    raise exception 'This request has already been decided' using errcode = 'DC409';
  end if;
  update public.credit_topup_requests
     set status = 'rejected', decided_by = admin_id, decided_at = now(),
         decision_note = reason
   where id = req.id;
  perform private.notify(req.buyer_id, 'payment.topup_rejected', 'Top-up not confirmed',
    'We could not confirm your payment. Open Add credit to see why.',
    'topup-rejected:' || req.id::text);
end;
$$;

revoke all on function
  public.buyer_request_topup(public.currency_code, numeric, text, text, uuid),
  public.buyer_topups(), public.admin_topups(text),
  public.admin_fulfil_topup(uuid, text),
  public.admin_fulfil_topup_with_receipt(uuid, public.currency_code, numeric, text, timestamptz, text),
  public.admin_reject_topup(uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function
  public.buyer_request_topup(public.currency_code, numeric, text, text, uuid),
  public.buyer_topups(), public.admin_topups(text),
  public.admin_fulfil_topup(uuid, text),
  public.admin_fulfil_topup_with_receipt(uuid, public.currency_code, numeric, text, timestamptz, text),
  public.admin_reject_topup(uuid, text)
  to authenticated;
