-- Foundations for delivery and disputes: keeping contact details out of
-- messages between buyers and checkers, queuing email and Telegram messages, and
-- widening claims to cover every matter the administrator must decide.

-- ---------------------------------------------------------------------------
-- Contact details
-- ---------------------------------------------------------------------------

-- What a message contains that would let the two sides deal outside the
-- platform, or null. A filter, not a guarantee: files are not read, and a
-- determined person can disguise a number.
create function private.contact_problem(p_text text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  plain text := lower(coalesce(p_text, ''));
  joined text;
  word constant text :=
    '(zero|oh|one|two|three|four|five|six|seven|eight|nine|sifuri|moja|mbili|tatu|nne|tano|sita|saba|nane|tisa)';
begin
  -- Invisible characters used to split a number or an address.
  plain := regexp_replace(plain, U&'[\00AD\200B\200C\200D\2060\FEFF]', '', 'g');
  -- Digits separated by spacing or punctuation read as one number.
  joined := regexp_replace(plain, '([0-9])[ \t\r\n().*_/-]+(?=[0-9])', '\1', 'g');

  if plain ~ '[a-z0-9._%+-]+\s*(@|\(\s*at\s*\)|\[\s*at\s*\])\s*[a-z0-9-]+\s*(\.|\(\s*dot\s*\)|\[\s*dot\s*\]|\sdot\s)\s*[a-z]{2,}'
     or plain ~ '[a-z0-9._-]+\s+at\s+(gmail|yahoo|outlook|hotmail|icloud|protonmail)\M' then
    return 'an email address';
  end if;
  if plain ~ '(https?://|www\.)\S'
     or plain ~ '\m[a-z0-9-]+\.(com|net|org|ke|io|co|me|ly|info|biz|app|link|xyz|online|site|gg)\M'
     or plain ~ '[a-z0-9-]+\s*(\(dot\)|\[dot\]|\sdot\s)\s*(com|net|org)\M' then
    return 'a link or web address';
  end if;
  if joined ~ '(^|[^0-9])(\+?254|0)[17][0-9]{8}($|[^0-9])'
     or joined ~ '(^|[^0-9])[17][0-9]{8}($|[^0-9])'
     or joined ~ '\+[0-9]{9,15}'
     or plain ~ ('(' || word || '[\s,.-]+){6,}' || word) then
    return 'a phone number';
  end if;
  if plain ~ '(^|\s)@[a-z][a-z0-9_.]{3,}' then
    return 'a social media name';
  end if;
  return null;
end;
$$;

-- Delivered, but shown to the administrator.
create function private.contact_flag(p_text text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when lower(coalesce(p_text, '')) ~
      '\m(whats\s*app|telegram|instagram|facebook|tiktok|snapchat|skype|m-?pesa|paypal|paybill|till number|call me|text me|dm me|inbox me|pay me)\M'
    then 'Mentions contact or payment outside the platform'
  end;
$$;

-- ---------------------------------------------------------------------------
-- Email and Telegram outbox. Rows are written in the same transaction as the
-- event; the application server sends them afterwards and records the result.
-- ---------------------------------------------------------------------------

create function private.queue_outbound(
  p_user_id uuid, p_channel public.notification_channel, p_kind text, p_title text,
  p_body text, p_dedupe_key text
)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.notifications (user_id, channel, kind, title, body, dedupe_key)
  values (p_user_id, p_channel, p_kind, left(p_title, 160), left(p_body, 2000), p_dedupe_key)
  on conflict (dedupe_key) do nothing;
$$;

-- For matters that cannot wait: in the app, by email to each administrator and
-- once to the administrator's Telegram chat.
create function private.alert_admins(
  p_kind text, p_title text, p_body text, p_dedupe_key text,
  p_channels text[] default array['email', 'telegram']
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  admin record;
  first_admin uuid;
begin
  perform private.notify_admins(p_kind, p_title, p_body, p_dedupe_key);
  for admin in
    select p.id from public.profiles p
    where p.role = 'admin' and p.status = 'active' order by p.created_at, p.id
  loop
    first_admin := coalesce(first_admin, admin.id);
    if 'email' = any (p_channels) then
      perform private.queue_outbound(
        admin.id, 'email', p_kind, p_title, p_body, p_dedupe_key || ':email:' || admin.id);
    end if;
  end loop;
  if first_admin is not null and 'telegram' = any (p_channels) then
    perform private.queue_outbound(
      first_admin, 'telegram', p_kind, p_title, p_body, p_dedupe_key || ':telegram');
  end if;
end;
$$;

-- Takes queued messages for sending. A taken message is not offered again for
-- five minutes, so two servers do not send it twice.
create function public.claim_outbound(p_channels text[], p_limit integer default 20)
returns table (
  notification_id uuid, channel text, title text, body text, email text
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- News older than a day is no longer worth sending.
  update public.notifications n set status = 'cancelled'
  where n.status = 'queued' and n.channel <> 'in_app'
    and n.created_at < now() - interval '24 hours';
  -- An account without an email address cannot be emailed.
  update public.notifications n set status = 'cancelled', last_error = 'No email address'
  where n.status = 'queued' and n.channel = 'email'
    and not exists (
      select 1 from auth.users u where u.id = n.user_id and u.email is not null);

  return query
    with due as (
      select n.id from public.notifications n
      where n.status = 'queued' and n.channel <> 'in_app'
        and n.channel::text = any (p_channels) and n.scheduled_for <= now()
      order by n.scheduled_for, n.created_at, n.id
      limit least(greatest(coalesce(p_limit, 20), 1), 100)
      for update skip locked
    ), taken as (
      update public.notifications n
      set attempts = n.attempts + 1, scheduled_for = now() + interval '5 minutes'
      from due where n.id = due.id
      returning n.id, n.user_id, n.channel, n.title, n.body
    )
    select t.id, t.channel::text, t.title, t.body, u.email::text
    from taken t left join auth.users u on u.id = t.user_id;
end;
$$;

create function public.record_outbound_result(
  p_notification_id uuid, p_ok boolean, p_error text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  message public.notifications%rowtype;
begin
  select * into message from public.notifications n
  where n.id = p_notification_id and n.status = 'queued' and n.channel <> 'in_app'
  for update;
  if not found then
    return;
  end if;
  if p_ok then
    update public.notifications
    set status = 'sent', sent_at = now(), last_error = null
    where id = message.id;
    return;
  end if;

  update public.notifications
  set status = case when message.attempts >= 5 then 'failed' else 'queued' end
        ::public.notification_status,
      last_error = left(p_error, 1000),
      scheduled_for = now() + make_interval(mins => message.attempts * message.attempts)
  where id = message.id;

  -- Repeated failure is itself a fault, reported by the other channel.
  if message.attempts >= 3 then
    perform private.open_system_case(
      'system_fault', null, null, 'delivery:' || message.channel,
      initcap(message.channel::text) || ' messages are failing to send. Check the settings and the server log.',
      array[case when message.channel = 'telegram' then 'email' else 'telegram' end]);
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Claims: report problems, privacy and payment matters, and system faults.
-- ---------------------------------------------------------------------------

alter table public.claims
  alter column order_id drop not null,
  alter column buyer_id drop not null,
  alter column seller_id drop not null,
  alter column seller_response_due_at drop not null,
  add column source text not null default 'buyer' check (source in ('buyer', 'system')),
  add column seller_action text check (seller_action in ('corrected', 'disagreed')),
  -- Stops the same automatic matter being raised twice.
  add column reference_key text check (char_length(reference_key) between 3 and 200);

alter table public.claims drop constraint claims_serious_categories;
alter table public.claims add constraint claims_serious_categories check (
  category not in (
    'suspected_fake_report', 'privacy_leak', 'payment_problem', 'cash_refund_demand',
    'system_fault')
  or severity = 'serious'
);
alter table public.claims drop constraint claims_resolution_recorded;
alter table public.claims add constraint claims_resolution_recorded check (
  (status not in ('upheld', 'rejected') or (resolved_by is not null and resolved_at is not null))
  and (status <> 'resolved' or resolved_at is not null)
);
alter table public.claims add constraint claims_parties check (
  case
    when category = 'system_fault' then source = 'system'
    when category = 'payment_problem' then buyer_id is not null or source = 'system'
    when category = 'cash_refund_demand' then buyer_id is not null
    else order_id is not null and buyer_id is not null and seller_id is not null
  end
);

drop index public.claims_one_open_per_order;
create unique index claims_one_open_report_problem on public.claims (order_id)
  where category in ('missing_report', 'incorrect_report', 'quality', 'other')
    and status in ('open', 'seller_responded', 'corrected', 'escalated');
create unique index claims_one_open_per_category on public.claims (order_id, category)
  where order_id is not null and source = 'buyer'
    and status in ('open', 'seller_responded', 'corrected', 'escalated');
create unique index claims_one_open_without_order on public.claims (buyer_id, category)
  where order_id is null and source = 'buyer'
    and status in ('open', 'seller_responded', 'corrected', 'escalated');
create unique index claims_one_open_reference on public.claims (reference_key)
  where reference_key is not null
    and status in ('open', 'seller_responded', 'corrected', 'escalated');
create index claims_order_idx on public.claims (order_id);
create index claims_seller_idx on public.claims (seller_id, opened_at desc);
create index claims_buyer_idx on public.claims (buyer_id, opened_at desc);

create or replace function private.guard_claim()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  valid boolean;
begin
  if new.category = 'system_fault' then
    return new;
  end if;
  if new.category in ('payment_problem', 'cash_refund_demand') then
    valid := new.order_id is null or exists (
      select 1 from public.orders o
      where o.id = new.order_id and o.buyer_id = new.buyer_id);
  elsif new.category = 'privacy_leak' then
    -- A document can leak at any time after somebody has held it.
    valid := exists (
      select 1 from public.orders o
      join public.order_assignments a on a.order_id = o.id and a.seller_id = new.seller_id
      where o.id = new.order_id and o.buyer_id = new.buyer_id);
  else
    valid := exists (
      select 1 from public.orders o
      where o.id = new.order_id
        and o.buyer_id = new.buyer_id
        and o.assigned_seller_id = new.seller_id
        and o.status in ('delivered', 'completed'));
  end if;
  if not valid then
    raise exception 'The claim does not match the order, buyer and checker'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

create trigger claims_protect_origin
  before update on public.claims
  for each row execute function private.protect_columns('category', 'source', 'reference_key');

create table public.claim_events (
  id bigint generated always as identity primary key,
  claim_id uuid not null references public.claims (id) on delete restrict,
  actor_id uuid references public.profiles (id) on delete restrict,
  actor_role text not null check (actor_role in ('buyer', 'seller', 'admin', 'system')),
  event text not null check (char_length(event) between 3 and 80),
  note text check (char_length(note) <= 4000),
  created_at timestamptz not null default now()
);
create index claim_events_claim_idx on public.claim_events (claim_id, id);
create trigger claim_events_append_only
  before update or delete on public.claim_events
  for each row execute function private.reject_change();
create trigger claim_events_no_truncate
  before truncate on public.claim_events
  for each statement execute function private.reject_change();

alter table public.claim_events enable row level security;
revoke all on public.claim_events from anon, authenticated, service_role;
grant select on public.claim_events to authenticated, service_role;
create policy claim_events_read on public.claim_events for select to authenticated
  using ((select private.is_admin()));

-- Buyers and checkers read claims through functions that leave out the other
-- side's identity.
drop policy claims_read on public.claims;
create policy claims_read on public.claims for select to authenticated
  using ((select private.is_admin()));

create function private.claim_event(
  p_claim_id uuid, p_role text, p_event text, p_note text default null
)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.claim_events (claim_id, actor_id, actor_role, event, note)
  values (p_claim_id, case when p_role <> 'system' then auth.uid() end, p_role, p_event, p_note);
$$;

create function private.claim_is_open(p_status public.claim_status)
returns boolean
language sql
immutable
set search_path = ''
as $$ select p_status in ('open', 'seller_responded', 'corrected', 'escalated') $$;

-- Problems with the delivered work. While one is open the order is not completed.
create function private.is_report_claim(p_category public.claim_category)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_category in (
    'missing_report', 'incorrect_report', 'quality', 'suspected_fake_report', 'other')
$$;

create function private.claim_label(p_category public.claim_category)
returns text
language sql
immutable
set search_path = ''
as $$
  select case p_category
    when 'missing_report' then 'Missing report'
    when 'incorrect_report' then 'Incorrect report'
    when 'quality' then 'Poor or unreadable report'
    when 'suspected_fake_report' then 'Fake or edited report'
    when 'privacy_leak' then 'Document leaked or shared'
    when 'payment_problem' then 'Payment problem'
    when 'cash_refund_demand' then 'Cash refund demand'
    when 'system_fault' then 'Website fault'
    else 'Other problem'
  end
$$;

create function private.has_open_report_claim(p_order_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.claims c
    where c.order_id = p_order_id and private.is_report_claim(c.category)
      and private.claim_is_open(c.status))
$$;

create function private.has_open_serious_claim(p_order_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.claims c
    where c.order_id = p_order_id and c.severity = 'serious'
      and private.claim_is_open(c.status))
$$;

-- Holds a checker's earning while a serious claim is open on the order, and
-- releases it when none is. Only holds placed here are released here.
create function private.sync_earning_hold(p_order_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  reason constant text := 'A serious claim on this order is under review';
begin
  if p_order_id is null then
    return;
  end if;
  if private.has_open_serious_claim(p_order_id) then
    update public.seller_earnings set status = 'held', hold_reason = reason
    where order_id = p_order_id and status in ('pending', 'payable');
  else
    update public.seller_earnings set status = 'payable', hold_reason = null
    where order_id = p_order_id and status = 'held' and hold_reason = reason;
  end if;
end;
$$;

-- PostgreSQL grants new functions to everyone, so revoke first.
revoke all on function
  private.contact_problem(text),
  private.contact_flag(text),
  private.queue_outbound(uuid, public.notification_channel, text, text, text, text),
  private.alert_admins(text, text, text, text, text[]),
  private.claim_event(uuid, text, text, text),
  private.claim_is_open(public.claim_status),
  private.is_report_claim(public.claim_category),
  private.claim_label(public.claim_category),
  private.has_open_report_claim(uuid),
  private.has_open_serious_claim(uuid),
  private.sync_earning_hold(uuid),
  public.claim_outbound(text[], integer),
  public.record_outbound_result(uuid, boolean, text)
  from public, anon, authenticated, service_role;

grant execute on function
  public.claim_outbound(text[], integer),
  public.record_outbound_result(uuid, boolean, text)
  to service_role;
