-- The financial journal: double-entry bookkeeping in KES cents.
--
-- Every movement of money, credit and seller earnings is posted by a trigger on
-- the table where it happens, so no code path can forget it. The journal is
-- append-only, every entry balances, and nobody holds the right to write it.
--
-- Sign convention: a debit is positive, a credit is negative.

create type public.ledger_account as enum (
  'cash',                -- money received less money paid out
  'order_funds',         -- paid for orders not yet delivered (owed to buyers)
  'buyer_receivable',    -- delivered but not yet paid for
  'buyer_credit',        -- website credit owed to buyers
  'seller_payable',      -- earnings owed to checkers
  'sales',               -- revenue from delivered orders
  'seller_cost',         -- what delivered orders cost in checker earnings
  'credit_adjustments'   -- credit granted or removed by the administrator
);

create type public.ledger_event as enum (
  'payment_received', 'credit_spent', 'money_credited', 'cancellation_credit',
  'credit_adjusted', 'cash_refunded', 'sale', 'seller_earning',
  'seller_earning_reversed', 'seller_payout', 'debt_cancelled'
);

create table public.ledger_journal (
  id bigint generated always as identity primary key,
  event public.ledger_event not null,
  order_id uuid references public.orders (id) on delete restrict,
  buyer_id uuid references public.profiles (id) on delete restrict,
  seller_id uuid references public.profiles (id) on delete restrict,
  -- The row this entry was posted from.
  source_table text not null,
  source_id text not null,
  -- What actually moved, when it was not KES.
  currency text,
  currency_amount numeric(24, 8),
  actor_id uuid references public.profiles (id) on delete restrict,
  idempotency_key text not null unique,
  -- Lines may only be added by the transaction that created the entry.
  posted_xid xid8 not null default pg_current_xact_id(),
  created_at timestamptz not null default now()
);

create index ledger_journal_order_idx on public.ledger_journal (order_id);
create index ledger_journal_buyer_idx on public.ledger_journal (buyer_id, id desc);

create table public.ledger_lines (
  id bigint generated always as identity primary key,
  journal_id bigint not null references public.ledger_journal (id) on delete restrict,
  account public.ledger_account not null,
  amount_kes_cents bigint not null check (amount_kes_cents <> 0)
);

create index ledger_lines_journal_idx on public.ledger_lines (journal_id);
create index ledger_lines_account_idx on public.ledger_lines (account);

create trigger ledger_journal_append_only
  before update or delete on public.ledger_journal
  for each row execute function private.reject_change();
create trigger ledger_journal_no_truncate
  before truncate on public.ledger_journal
  for each statement execute function private.reject_change();
create trigger ledger_lines_append_only
  before update or delete on public.ledger_lines
  for each row execute function private.reject_change();
create trigger ledger_lines_no_truncate
  before truncate on public.ledger_lines
  for each statement execute function private.reject_change();

create function private.require_open_journal_entry()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.ledger_journal j
    where j.id = new.journal_id and j.posted_xid = pg_current_xact_id()
  ) then
    raise exception 'Lines cannot be added to a posted journal entry'
      using errcode = 'restrict_violation';
  end if;
  return new;
end;
$$;

create trigger ledger_lines_open_entry
  before insert on public.ledger_lines
  for each row execute function private.require_open_journal_entry();

create function private.require_balanced_entry()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  entry bigint := (to_jsonb(new) ->> tg_argv[0])::bigint;
begin
  if (
    select count(*) < 2 or coalesce(sum(l.amount_kes_cents), 0) <> 0
    from public.ledger_lines l where l.journal_id = entry
  ) then
    raise exception 'Journal entry % does not balance', entry
      using errcode = 'check_violation';
  end if;
  return null;
end;
$$;

create constraint trigger ledger_journal_balanced
  after insert on public.ledger_journal
  deferrable initially deferred
  for each row execute function private.require_balanced_entry('id');
create constraint trigger ledger_lines_balanced
  after insert on public.ledger_lines
  deferrable initially deferred
  for each row execute function private.require_balanced_entry('journal_id');

-- Posts one entry. Zero amounts are left out; an entry with nothing in it, or one
-- already posted under the same key, is skipped.
create function private.post_entry(
  p_event public.ledger_event,
  p_key text,
  p_source_table text,
  p_source_id text,
  p_lines jsonb,
  p_order_id uuid default null,
  p_buyer_id uuid default null,
  p_seller_id uuid default null,
  p_actor_id uuid default null,
  p_currency text default null,
  p_currency_amount numeric default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  entry bigint;
begin
  if not exists (
    select 1 from jsonb_each_text(p_lines) as l where l.value::bigint <> 0
  ) then
    return;
  end if;
  insert into public.ledger_journal
    (event, order_id, buyer_id, seller_id, source_table, source_id, currency,
     currency_amount, actor_id, idempotency_key)
  values (p_event, p_order_id, p_buyer_id, p_seller_id, p_source_table, p_source_id,
          p_currency, p_currency_amount, p_actor_id, p_key)
  on conflict (idempotency_key) do nothing
  returning id into entry;
  if entry is null then
    return;
  end if;
  insert into public.ledger_lines (journal_id, account, amount_kes_cents)
  select entry, l.key::public.ledger_account, l.value::bigint
  from jsonb_each_text(p_lines) as l
  where l.value::bigint <> 0;
end;
$$;

-- What an account currently holds for one order (debits positive).
create function private.order_account_balance(
  p_order_id uuid, p_account public.ledger_account
)
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(l.amount_kes_cents), 0)::bigint
  from public.ledger_lines l
  join public.ledger_journal j on j.id = l.journal_id
  where j.order_id = p_order_id and l.account = p_account;
$$;

-- Money arriving for an order first clears what is owed on it, and the rest is
-- held for the order.
create function private.post_funding(
  p_event public.ledger_event, p_key text, p_source_table text, p_source_id text,
  p_debit public.ledger_account, p_amount bigint, p_order_id uuid, p_buyer_id uuid,
  p_actor_id uuid default null, p_currency text default null,
  p_currency_amount numeric default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  owed bigint := least(
    greatest(private.order_account_balance(p_order_id, 'buyer_receivable'), 0), p_amount);
begin
  perform private.post_entry(
    p_event, p_key, p_source_table, p_source_id,
    jsonb_build_object(
      p_debit, p_amount,
      'buyer_receivable', -owed,
      'order_funds', -(p_amount - owed)),
    p_order_id, p_buyer_id, null, p_actor_id, p_currency, p_currency_amount);
end;
$$;

create function private.post_payment(p_payment_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  payment public.payments%rowtype;
  value bigint;
begin
  select * into payment from public.payments p where p.id = p_payment_id;
  select coalesce(
    (select r.settles_kes_cents from public.payment_requests r where r.id = payment.request_id),
    c.price_kes_cents - c.credit_applied_kes_cents)
  into value
  from public.order_charges c where c.order_id = payment.order_id;
  perform private.post_funding(
    'payment_received', 'payment:' || payment.id::text, 'payments', payment.id::text,
    'cash', value, payment.order_id, payment.buyer_id, payment.verified_by,
    payment.currency::text, payment.received_amount);
end;
$$;

create function private.post_credit_entry(p_entry_id bigint)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  entry public.credit_ledger%rowtype;
  money public.provider_transactions%rowtype;
  held bigint;
  from_funds bigint;
  key text;
  amount bigint;
begin
  select * into entry from public.credit_ledger l where l.id = p_entry_id;
  key := 'credit:' || entry.id::text;
  amount := entry.amount_kes_cents;

  case entry.entry_type
    when 'order_spend' then
      perform private.post_funding(
        'credit_spent', key, 'credit_ledger', entry.id::text,
        'buyer_credit', -amount, entry.order_id, entry.buyer_id, entry.created_by);

    when 'cancellation_credit' then
      -- Comes out of what is held for the order, then out of recorded sales.
      held := greatest(-private.order_account_balance(entry.order_id, 'order_funds'), 0);
      from_funds := least(held, amount);
      perform private.post_entry(
        'cancellation_credit', key, 'credit_ledger', entry.id::text,
        jsonb_build_object(
          'order_funds', from_funds,
          case when exists (
            select 1 from public.ledger_journal j
            where j.order_id = entry.order_id and j.event = 'sale'
          ) then 'sales' else 'credit_adjustments' end, amount - from_funds,
          'buyer_credit', -amount),
        entry.order_id, entry.buyer_id, null, entry.created_by);

    when 'payment_credit' then
      select * into money from public.provider_transactions t
      where t.id = entry.provider_record_id;
      perform private.post_entry(
        'money_credited', key, 'credit_ledger', entry.id::text,
        jsonb_build_object('cash', amount, 'buyer_credit', -amount),
        null, entry.buyer_id, null, entry.created_by, money.currency, money.amount);

    when 'admin_adjustment' then
      perform private.post_entry(
        'credit_adjusted', key, 'credit_ledger', entry.id::text,
        jsonb_build_object('credit_adjustments', amount, 'buyer_credit', -amount),
        entry.order_id, entry.buyer_id, null, entry.created_by);

    when 'cash_refund' then
      perform private.post_entry(
        'cash_refunded', key, 'credit_ledger', entry.id::text,
        jsonb_build_object('buyer_credit', -amount, 'cash', amount),
        entry.order_id, entry.buyer_id, null, entry.created_by);
  end case;
end;
$$;

-- A checker's earning marks an order as delivered work: the sale is recognised
-- once, and the earning becomes a cost owed to the checker. Checkers earn it
-- whether or not the buyer has paid.
create function private.post_earning(p_earning_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  earning public.seller_earnings%rowtype;
  charge public.order_charges%rowtype;
  from_funds bigint;
begin
  select * into earning from public.seller_earnings e where e.id = p_earning_id;
  select * into charge from public.order_charges c where c.order_id = earning.order_id;
  if charge.order_id is not null and charge.voided_at is null then
    from_funds := least(
      greatest(-private.order_account_balance(earning.order_id, 'order_funds'), 0),
      charge.price_kes_cents);
    perform private.post_entry(
      'sale', 'sale:' || earning.order_id::text, 'order_charges', earning.order_id::text,
      jsonb_build_object(
        'order_funds', from_funds,
        'buyer_receivable', charge.price_kes_cents - from_funds,
        'sales', -charge.price_kes_cents),
      earning.order_id, charge.buyer_id);
  end if;
  perform private.post_entry(
    'seller_earning', 'earning:' || earning.id::text, 'seller_earnings', earning.id::text,
    jsonb_build_object(
      'seller_cost', earning.amount_kes_cents,
      'seller_payable', -earning.amount_kes_cents),
    earning.order_id, null, earning.seller_id);
end;
$$;

create function private.post_earning_reversal(p_earning_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  earning public.seller_earnings%rowtype;
begin
  select * into earning from public.seller_earnings e where e.id = p_earning_id;
  perform private.post_entry(
    'seller_earning_reversed', 'earning-void:' || earning.id::text,
    'seller_earnings', earning.id::text,
    jsonb_build_object(
      'seller_payable', earning.amount_kes_cents,
      'seller_cost', -earning.amount_kes_cents),
    earning.order_id, null, earning.seller_id);
end;
$$;

create function private.post_payout(p_payout_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  payout public.seller_payouts%rowtype;
begin
  select * into payout from public.seller_payouts p where p.id = p_payout_id;
  perform private.post_entry(
    'seller_payout', 'payout:' || payout.id::text, 'seller_payouts', payout.id::text,
    jsonb_build_object(
      'seller_payable', payout.amount_kes_cents,
      'cash', -payout.amount_kes_cents),
    null, null, payout.seller_id, payout.recorded_by);
end;
$$;

-- An unpaid order that is cancelled stops being owed.
create function private.post_debt_cancellation(p_order_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  owed bigint := greatest(
    private.order_account_balance(p_order_id, 'buyer_receivable'), 0);
begin
  perform private.post_entry(
    'debt_cancelled', 'void:' || p_order_id::text, 'order_charges', p_order_id::text,
    jsonb_build_object('sales', owed, 'buyer_receivable', -owed),
    p_order_id,
    (select c.buyer_id from public.order_charges c where c.order_id = p_order_id));
end;
$$;

create function private.ledger_from_row()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  case tg_table_name
    when 'payments' then perform private.post_payment(new.id);
    when 'credit_ledger' then perform private.post_credit_entry(new.id);
    when 'seller_payouts' then perform private.post_payout(new.id);
    when 'order_charges' then perform private.post_debt_cancellation(new.order_id);
    when 'seller_earnings' then
      if tg_op = 'INSERT' then
        perform private.post_earning(new.id);
      else
        perform private.post_earning_reversal(new.id);
      end if;
  end case;
  return null;
end;
$$;

create trigger payments_ledger
  after insert or update on public.payments
  for each row when (new.status = 'verified')
  execute function private.ledger_from_row();
create trigger credit_ledger_post
  after insert on public.credit_ledger
  for each row execute function private.ledger_from_row();
create trigger seller_earnings_ledger
  after insert on public.seller_earnings
  for each row execute function private.ledger_from_row();
create trigger seller_earnings_ledger_void
  after update on public.seller_earnings
  for each row when (old.status <> 'voided' and new.status = 'voided')
  execute function private.ledger_from_row();
create trigger seller_payouts_ledger
  after insert on public.seller_payouts
  for each row execute function private.ledger_from_row();
create trigger order_charges_ledger_void
  after update on public.order_charges
  for each row when (old.voided_at is null and new.voided_at is not null)
  execute function private.ledger_from_row();

-- ---------------------------------------------------------------------------
-- Reading the books (administrator only)
-- ---------------------------------------------------------------------------

create view public.ledger_balances
with (security_invoker = true)
as
  select l.account, sum(l.amount_kes_cents)::bigint as balance_kes_cents
  from public.ledger_lines l
  group by l.account;

-- Cross-checks the journal against the records it was posted from.
create function public.admin_ledger_check()
returns table (check_name text, passed boolean, difference_count bigint)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_admin();
  return query
  with totals as (
    select l.account, sum(l.amount_kes_cents) as total
    from public.ledger_lines l group by l.account
  ),
  results (name, problems) as (
    select 'entries_balance', (
      select count(*) from (
        select j.id from public.ledger_journal j
        left join public.ledger_lines l on l.journal_id = j.id
        group by j.id
        having count(l.id) < 2 or coalesce(sum(l.amount_kes_cents), 0) <> 0
      ) as unbalanced)
    union all
    select 'verified_payments_posted', (
      select count(*) from public.payments p
      where p.status = 'verified' and not exists (
        select 1 from public.ledger_journal j
        where j.idempotency_key = 'payment:' || p.id::text))
    union all
    select 'credit_entries_posted', (
      select count(*) from public.credit_ledger c
      where not exists (
        select 1 from public.ledger_journal j
        where j.idempotency_key = 'credit:' || c.id::text))
    union all
    select 'credit_balance_matches', (
      select case when
        -coalesce((select t.total from totals t where t.account = 'buyer_credit'), 0)
        = coalesce((select sum(c.amount_kes_cents) from public.credit_ledger c), 0)
      then 0 else 1 end)
    union all
    select 'seller_balance_matches', (
      select case when
        -coalesce((select t.total from totals t where t.account = 'seller_payable'), 0)
        = coalesce((select sum(e.amount_kes_cents) from public.seller_earnings e
                    where e.status <> 'voided'), 0)
          - coalesce((select sum(s.amount_kes_cents) from public.seller_payouts s), 0)
      then 0 else 1 end)
  )
  select r.name, r.problems = 0, r.problems from results r;
end;
$$;

revoke all on public.ledger_journal, public.ledger_lines, public.ledger_balances
  from anon, authenticated, service_role;
grant select on public.ledger_journal, public.ledger_lines, public.ledger_balances
  to authenticated, service_role;

alter table public.ledger_journal enable row level security;
alter table public.ledger_lines enable row level security;

create policy ledger_journal_read on public.ledger_journal
  for select to authenticated using ((select private.is_admin()));
create policy ledger_lines_read on public.ledger_lines
  for select to authenticated using ((select private.is_admin()));

revoke all on function
  private.require_open_journal_entry(),
  private.require_balanced_entry(),
  private.post_entry(
    public.ledger_event, text, text, text, jsonb, uuid, uuid, uuid, uuid, text, numeric),
  private.order_account_balance(uuid, public.ledger_account),
  private.post_funding(
    public.ledger_event, text, text, text, public.ledger_account, bigint, uuid, uuid,
    uuid, text, numeric),
  private.post_payment(uuid),
  private.post_credit_entry(bigint),
  private.post_earning(uuid),
  private.post_earning_reversal(uuid),
  private.post_payout(uuid),
  private.post_debt_cancellation(uuid),
  private.ledger_from_row(),
  public.admin_ledger_check()
  from public, anon, authenticated, service_role;

grant execute on function public.admin_ledger_check() to authenticated;

-- ---------------------------------------------------------------------------
-- Existing records
-- ---------------------------------------------------------------------------
-- Last in this file: posting leaves balance checks pending until commit, and a
-- table with pending checks cannot be altered.

-- Records created before the journal existed are posted in the order they happened.
do $$
declare
  item record;
begin
  for item in
    select 'payment' as kind, p.id::text as id, p.verified_at as at
    from public.payments p where p.status = 'verified'
    union all
    select 'credit', l.id::text, l.created_at from public.credit_ledger l
    union all
    select 'earning', e.id::text, e.created_at from public.seller_earnings e
    union all
    select 'reversal', e.id::text, e.updated_at
    from public.seller_earnings e where e.status = 'voided'
    union all
    select 'payout', s.id::text, s.created_at from public.seller_payouts s
    union all
    select 'void', c.order_id::text, c.voided_at
    from public.order_charges c where c.voided_at is not null
    order by 3, 1
  loop
    case item.kind
      when 'payment' then perform private.post_payment(item.id::uuid);
      when 'credit' then perform private.post_credit_entry(item.id::bigint);
      when 'earning' then perform private.post_earning(item.id::uuid);
      when 'reversal' then perform private.post_earning_reversal(item.id::uuid);
      when 'payout' then perform private.post_payout(item.id::uuid);
      when 'void' then perform private.post_debt_cancellation(item.id::uuid);
    end case;
  end loop;
end;
$$;
