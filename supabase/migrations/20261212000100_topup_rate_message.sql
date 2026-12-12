-- Clearer error when a USDT top-up is credited before any exchange rate is set.
-- Previously the buyer-facing text said the currency "cannot be turned into credit".

create or replace function public.admin_fulfil_topup(p_topup_id uuid, p_note text)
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
  if exists (select 1 from public.provider_transactions t
             where t.id = record_id and t.currency = 'USDT')
     and not exists (select 1 from public.exchange_rates) then
    raise exception 'Set the exchange rate under Pricing first, then add the credit'
      using errcode = 'DC422';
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

create or replace function public.admin_fulfil_topup_with_receipt(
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
  if p_currency = 'USDT' and not exists (select 1 from public.exchange_rates) then
    raise exception 'Set the exchange rate under Pricing first, then add the credit'
      using errcode = 'DC422';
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

revoke all on function
  public.admin_fulfil_topup(uuid, text),
  public.admin_fulfil_topup_with_receipt(uuid, public.currency_code, numeric, text, timestamptz, text)
  from public, anon, authenticated, service_role;
grant execute on function
  public.admin_fulfil_topup(uuid, text),
  public.admin_fulfil_topup_with_receipt(uuid, public.currency_code, numeric, text, timestamptz, text)
  to authenticated;
