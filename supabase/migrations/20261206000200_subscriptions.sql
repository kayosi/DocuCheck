-- Phase 9: subscriptions to DocuCheck's own AI services.
--
-- These are services DocuCheck runs itself through a provider API it pays for.
-- No third party account is shared or resold. Each buyer has a private
-- workspace, and what they type is deleted 24 hours after each message.
--
-- Subscriptions are bought with website credit, so the money moves through the
-- same append-only credit ledger and double-entry journal as everything else.
-- The administrator can also grant a subscription, recorded with a reason.
-- Buyers never see provider keys; the administrator never reads chat content.

-- ---------------------------------------------------------------------------
-- Services and plans
-- ---------------------------------------------------------------------------

create table public.ai_services (
  code text primary key check (code ~ '^[a-z][a-z_]{1,30}$'),
  name text not null check (char_length(name) between 2 and 80),
  description text not null check (char_length(description) between 2 and 400),
  kind text not null check (kind in ('assistant', 'editor', 'design')),
  provider text not null default 'anthropic' check (provider in ('anthropic', 'openai')),
  -- Entered by the administrator from the provider's own list of models.
  model text not null default '' check (char_length(model) <= 100),
  system_prompt text not null check (char_length(system_prompt) between 10 and 4000),
  enabled boolean not null default false,
  sort_order integer not null default 100,
  updated_at timestamptz not null default now(),
  constraint ai_services_enabled_needs_model check (not enabled or btrim(model) <> '')
);

create trigger ai_services_set_updated_at
  before update on public.ai_services
  for each row execute function private.set_updated_at();
create trigger ai_services_no_delete
  before delete on public.ai_services
  for each row execute function private.reject_change();
create trigger ai_services_audit
  after insert or update on public.ai_services
  for each row execute function private.audit_row('code');

insert into public.ai_services (code, name, description, kind, system_prompt, sort_order) values
  ('assistant', 'AI assistant',
   'Ask questions, summarise, plan and brainstorm in a private chat.',
   'assistant',
   'You are a careful, honest assistant for students and professionals. Give clear, accurate answers. Say when you are unsure and do not invent sources, quotations or statistics. Do not claim that any tool can prove who wrote a text. Keep answers focused.',
   10),
  ('editor', 'Grammar and editing',
   'Paste text to fix spelling, grammar and clarity while keeping your meaning.',
   'editor',
   'You are a writing editor. Correct spelling, grammar, punctuation and clarity in the text the user provides. Keep the author''s meaning, voice and facts. Show the corrected text first, then a short list of the main changes. Do not add new claims.',
   20),
  ('design', 'Design helper',
   'Get layout, colour, wording and structure ideas for slides, posters and documents.',
   'design',
   'You help people plan visual work such as presentations, posters, CVs and documents. Suggest structure, layout, colour palettes, font pairings and wording. You work in text only and cannot create or edit image files; say so if asked.',
   30);

create table public.subscription_plans (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[a-z0-9][a-z0-9_-]{1,40}$'),
  name text not null check (char_length(name) between 2 and 80),
  description text not null default '' check (char_length(description) <= 400),
  price_kes_cents bigint not null check (price_kes_cents > 0),
  duration_days integer not null check (duration_days between 1 and 366),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger subscription_plans_set_updated_at
  before update on public.subscription_plans
  for each row execute function private.set_updated_at();
create trigger subscription_plans_no_delete
  before delete on public.subscription_plans
  for each row execute function private.reject_change();
create trigger subscription_plans_audit
  after insert or update on public.subscription_plans
  for each row execute function private.audit_row('id');

-- What a plan includes. A bundle lists every service; a single plan lists one.
create table public.plan_services (
  plan_id uuid not null references public.subscription_plans (id) on delete restrict,
  service_code text not null references public.ai_services (code) on delete restrict,
  message_quota integer not null check (message_quota between 1 and 100000),
  primary key (plan_id, service_code)
);

-- ---------------------------------------------------------------------------
-- Subscriptions. What was bought is fixed at purchase: later changes to a plan
-- never alter an existing subscription.
-- ---------------------------------------------------------------------------

create table public.subscriptions (
  id uuid primary key default gen_random_uuid(),
  buyer_id uuid not null references public.profiles (id) on delete restrict,
  plan_id uuid not null references public.subscription_plans (id) on delete restrict,
  plan_name text not null,
  source text not null check (source in ('credit', 'admin_grant')),
  price_kes_cents bigint not null check (price_kes_cents >= 0),
  credit_entry_id bigint unique references public.credit_ledger (id) on delete restrict,
  granted_by uuid references public.profiles (id) on delete restrict,
  note text check (char_length(note) <= 500),
  starts_at timestamptz not null default now(),
  ends_at timestamptz not null,
  cancelled_at timestamptz,
  cancelled_reason text check (char_length(cancelled_reason) <= 500),
  created_at timestamptz not null default now(),
  constraint subscriptions_period check (ends_at > starts_at),
  constraint subscriptions_source_rules check (
    case source
      when 'credit' then credit_entry_id is not null and price_kes_cents > 0
      when 'admin_grant' then
        credit_entry_id is null and price_kes_cents = 0
        and granted_by is not null and note is not null
    end
  ),
  constraint subscriptions_cancel_rules check (
    (cancelled_at is null) = (cancelled_reason is null)
  )
);

create index subscriptions_buyer_idx on public.subscriptions (buyer_id, ends_at desc);

create trigger subscriptions_protect_terms
  before update on public.subscriptions
  for each row execute function private.protect_columns(
    'buyer_id', 'plan_id', 'plan_name', 'source', 'price_kes_cents', 'credit_entry_id',
    'granted_by', 'note', 'starts_at', 'ends_at', 'created_at'
  );
create trigger subscriptions_no_delete
  before delete on public.subscriptions
  for each row execute function private.reject_change();
create trigger subscriptions_no_truncate
  before truncate on public.subscriptions
  for each statement execute function private.reject_change();
create trigger subscriptions_audit
  after insert or update on public.subscriptions
  for each row execute function private.audit_row('id');

create table public.subscription_services (
  subscription_id uuid not null references public.subscriptions (id) on delete restrict,
  service_code text not null references public.ai_services (code) on delete restrict,
  message_quota integer not null check (message_quota between 1 and 100000),
  primary key (subscription_id, service_code)
);

create trigger subscription_services_no_change
  before update or delete on public.subscription_services
  for each row execute function private.reject_change();
create trigger subscription_services_no_truncate
  before truncate on public.subscription_services
  for each statement execute function private.reject_change();

-- ---------------------------------------------------------------------------
-- Private chats. Every message expires 24 hours after it was written. Usage is
-- recorded as counts only, so quotas survive the deletion of the text.
-- ---------------------------------------------------------------------------

create table public.ai_conversations (
  id uuid primary key default gen_random_uuid(),
  buyer_id uuid not null references public.profiles (id) on delete restrict,
  service_code text not null references public.ai_services (code) on delete restrict,
  title text check (char_length(title) <= 80),
  created_at timestamptz not null default now(),
  last_message_at timestamptz not null default now()
);

create index ai_conversations_buyer_idx
  on public.ai_conversations (buyer_id, service_code, last_message_at desc);

create table public.ai_messages (
  id bigint generated always as identity primary key,
  conversation_id uuid not null references public.ai_conversations (id) on delete cascade,
  role text not null check (role in ('user', 'assistant')),
  content text not null check (char_length(content) between 1 and 20000),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '24 hours'
);

create index ai_messages_conversation_idx on public.ai_messages (conversation_id, id);
create index ai_messages_expiry_idx on public.ai_messages (expires_at);

create table public.ai_usage (
  id uuid primary key default gen_random_uuid(),
  buyer_id uuid not null references public.profiles (id) on delete restrict,
  subscription_id uuid not null references public.subscriptions (id) on delete restrict,
  service_code text not null references public.ai_services (code) on delete restrict,
  conversation_id uuid references public.ai_conversations (id) on delete set null,
  -- A failed provider call does not use up the buyer's quota.
  status text not null default 'reserved' check (status in ('reserved', 'done', 'failed')),
  input_chars integer not null default 0 check (input_chars >= 0),
  output_chars integer not null default 0 check (output_chars >= 0),
  created_at timestamptz not null default now(),
  finished_at timestamptz
);

create index ai_usage_quota_idx on public.ai_usage (subscription_id, service_code, status);
create index ai_usage_buyer_idx on public.ai_usage (buyer_id, created_at desc);

alter table public.ai_services enable row level security;
alter table public.subscription_plans enable row level security;
alter table public.plan_services enable row level security;
alter table public.subscriptions enable row level security;
alter table public.subscription_services enable row level security;
alter table public.ai_conversations enable row level security;
alter table public.ai_messages enable row level security;
alter table public.ai_usage enable row level security;

-- Nobody reads or writes these tables directly. Every access goes through the
-- functions below, which check who is asking.
revoke all on
  public.ai_services, public.subscription_plans, public.plan_services,
  public.subscriptions, public.subscription_services, public.ai_conversations,
  public.ai_messages, public.ai_usage
  from anon, authenticated, service_role;
revoke all on sequence public.ai_messages_id_seq from anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- The ledger: a subscription bought with credit is a sale.
-- ---------------------------------------------------------------------------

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
    when 'subscription_spend' then
      amount_kes_cents < 0 and order_id is null and created_by is not null
    else false
  end
);

create or replace function private.post_credit_entry(p_entry_id bigint)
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

    when 'subscription_spend' then
      -- The amount is negative: credit owed to the buyer falls, and sales rise.
      perform private.post_entry(
        'subscription_sale', key, 'credit_ledger', entry.id::text,
        jsonb_build_object('buyer_credit', -amount, 'sales', amount),
        null, entry.buyer_id, null, entry.created_by);
  end case;
end;
$$;

revoke all on function private.post_credit_entry(bigint)
  from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Buyer: what is for sale and what the buyer has
-- ---------------------------------------------------------------------------

-- Plans on sale. A plan is shown only if something in it can be used today.
create function public.buyer_plans()
returns table (
  plan_id uuid, code text, name text, description text,
  price_kes_cents bigint, duration_days integer, services jsonb
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_buyer();
  return query
    select p.id, p.code, p.name, p.description, p.price_kes_cents, p.duration_days,
           jsonb_agg(jsonb_build_object(
             'code', s.code, 'name', s.name, 'quota', ps.message_quota)
             order by s.sort_order)
    from public.subscription_plans p
    join public.plan_services ps on ps.plan_id = p.id
    join public.ai_services s on s.code = ps.service_code and s.enabled
    where p.active
    group by p.id
    order by p.price_kes_cents, p.name;
end;
$$;

-- The buyer's subscriptions with how much of each service has been used.
create function public.buyer_subscriptions()
returns table (
  id uuid, plan_name text, source text, starts_at timestamptz, ends_at timestamptz,
  status text, services jsonb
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
    select s.id, s.plan_name, s.source, s.starts_at, s.ends_at,
           case when s.cancelled_at is not null then 'cancelled'
                when now() >= s.ends_at then 'expired'
                else 'active' end,
           coalesce((
             select jsonb_agg(jsonb_build_object(
               'code', ss.service_code, 'name', a.name, 'quota', ss.message_quota,
               'used', (select count(*) from public.ai_usage u
                        where u.subscription_id = s.id and u.service_code = ss.service_code
                          and u.status in ('reserved', 'done'))
             ) order by a.sort_order)
             from public.subscription_services ss
             join public.ai_services a on a.code = ss.service_code
             where ss.subscription_id = s.id), '[]'::jsonb)
    from public.subscriptions s
    where s.buyer_id = caller
    order by s.created_at desc
    limit 50;
end;
$$;

-- Every service that is switched on, with what the buyer can still use of it.
create function public.buyer_ai_services()
returns table (
  code text, name text, description text, kind text,
  remaining integer, ends_at timestamptz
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
    select a.code, a.name, a.description, a.kind,
           coalesce(u.remaining, 0)::integer, u.ends_at
    from public.ai_services a
    left join lateral (
      select sum(greatest(ss.message_quota - (
               select count(*) from public.ai_usage x
               where x.subscription_id = s.id and x.service_code = ss.service_code
                 and x.status in ('reserved', 'done')), 0)) as remaining,
             max(s.ends_at) as ends_at
      from public.subscriptions s
      join public.subscription_services ss
        on ss.subscription_id = s.id and ss.service_code = a.code
      where s.buyer_id = caller and s.cancelled_at is null
        and now() >= s.starts_at and now() < s.ends_at
    ) u on true
    where a.enabled
    order by a.sort_order;
end;
$$;

-- Pays for a plan with website credit. Safe to send twice: the request id makes
-- a repeat return the subscription that was already bought.
create function public.buy_subscription(
  p_plan_id uuid, p_expected_price_kes_cents bigint, p_request_id uuid
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := private.require_buyer();
  plan public.subscription_plans%rowtype;
  key text := 'subscription:' || p_request_id::text;
  existing uuid;
  balance bigint;
  entry bigint;
  new_id uuid := gen_random_uuid();
begin
  if p_request_id is null then
    raise exception 'The request could not be identified. Reload the page' using errcode = 'DC422';
  end if;
  select s.id into existing
  from public.credit_ledger l join public.subscriptions s on s.credit_entry_id = l.id
  where l.idempotency_key = key and s.buyer_id = caller;
  if found then
    return existing;
  end if;

  select * into plan from public.subscription_plans p where p.id = p_plan_id and p.active;
  if not found or not exists (
    select 1 from public.plan_services ps
    join public.ai_services a on a.code = ps.service_code and a.enabled
    where ps.plan_id = plan.id
  ) then
    raise exception 'This plan is not available' using errcode = 'DC404';
  end if;
  if plan.price_kes_cents is distinct from p_expected_price_kes_cents then
    raise exception 'The price has changed. Check it and confirm again' using errcode = 'DC409';
  end if;
  -- One copy at a time, so a double click cannot buy the same thing twice.
  if exists (
    select 1 from public.subscriptions s
    where s.buyer_id = caller and s.plan_id = plan.id and s.cancelled_at is null
      and s.ends_at > now() + interval '3 days'
  ) then
    raise exception 'You already have this plan. You can renew it in its last three days'
      using errcode = 'DC409';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('buyer-credit:' || caller::text, 0));
  select coalesce(sum(l.amount_kes_cents), 0) into balance
  from public.credit_ledger l where l.buyer_id = caller;
  if balance < plan.price_kes_cents then
    raise exception 'You do not have enough website credit for this plan' using errcode = 'DC409';
  end if;

  insert into public.credit_ledger
    (buyer_id, amount_kes_cents, entry_type, note, idempotency_key, created_by)
  values (caller, -plan.price_kes_cents, 'subscription_spend',
          left('Subscription: ' || plan.name, 500), key, caller)
  returning id into entry;

  insert into public.subscriptions
    (id, buyer_id, plan_id, plan_name, source, price_kes_cents, credit_entry_id, ends_at)
  values (new_id, caller, plan.id, plan.name, 'credit', plan.price_kes_cents, entry,
          now() + make_interval(days => plan.duration_days));
  insert into public.subscription_services (subscription_id, service_code, message_quota)
  select new_id, ps.service_code, ps.message_quota
  from public.plan_services ps where ps.plan_id = plan.id;

  perform private.notify(
    caller, 'account.subscription_started', 'Your subscription is active',
    plan.name || ' is active for ' || plan.duration_days || ' days. Chats are deleted automatically 24 hours after each message.',
    'subscription-started:' || new_id);
  return new_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Buyer: private chats
-- ---------------------------------------------------------------------------

create function public.buyer_ai_conversations(p_service text)
returns table (id uuid, title text, last_message_at timestamptz, expires_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  caller uuid := private.require_buyer();
begin
  return query
    select c.id, c.title, c.last_message_at, c.last_message_at + interval '24 hours'
    from public.ai_conversations c
    where c.buyer_id = caller and c.service_code = p_service
      and c.last_message_at > now() - interval '24 hours'
    order by c.last_message_at desc
    limit 30;
end;
$$;

create function public.buyer_ai_messages(p_conversation_id uuid)
returns table (
  id bigint, role text, content text, created_at timestamptz, expires_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  caller uuid := private.require_buyer();
begin
  if not exists (
    select 1 from public.ai_conversations c
    where c.id = p_conversation_id and c.buyer_id = caller
  ) then
    raise exception 'Conversation not found' using errcode = 'DC404';
  end if;
  return query
    select m.id, m.role, m.content, m.created_at, m.expires_at
    from public.ai_messages m
    where m.conversation_id = p_conversation_id and m.expires_at > now()
    order by m.id;
end;
$$;

create function public.start_ai_conversation(p_service text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := private.require_buyer();
  new_id uuid := gen_random_uuid();
begin
  if not exists (select 1 from public.ai_services a where a.code = p_service and a.enabled) then
    raise exception 'This service is not available right now' using errcode = 'DC404';
  end if;
  if not exists (
    select 1 from public.subscriptions s
    join public.subscription_services ss on ss.subscription_id = s.id
    where s.buyer_id = caller and ss.service_code = p_service and s.cancelled_at is null
      and now() >= s.starts_at and now() < s.ends_at
  ) then
    raise exception 'Your plan does not include this service' using errcode = 'DC403';
  end if;
  if (
    select count(*) from public.ai_conversations c
    where c.buyer_id = caller and c.service_code = p_service
      and c.created_at > now() - interval '24 hours'
  ) >= 20 then
    raise exception 'You have started many chats today. Continue one of them' using errcode = 'DC429';
  end if;
  insert into public.ai_conversations (id, buyer_id, service_code) values (new_id, caller, p_service);
  return new_id;
end;
$$;

-- Step one of sending a message: checks the plan, uses one message from the
-- quota, stores the buyer's text and returns what the server needs to ask the
-- provider. The provider is called by the server, never by the browser.
create function public.begin_ai_message(p_conversation_id uuid, p_content text)
returns table (
  usage_id uuid, service_code text, provider text, model text,
  system_prompt text, history jsonb
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := private.require_buyer();
  conv public.ai_conversations%rowtype;
  service public.ai_services%rowtype;
  sub_id uuid;
  usage_key uuid := gen_random_uuid();
  body text := btrim(coalesce(p_content, ''));
begin
  if char_length(body) not between 1 and 8000 then
    raise exception 'Write between 1 and 8000 characters' using errcode = 'DC422';
  end if;
  select * into conv from public.ai_conversations c
  where c.id = p_conversation_id and c.buyer_id = caller for update;
  if not found then
    raise exception 'Conversation not found' using errcode = 'DC404';
  end if;
  select * into service from public.ai_services a where a.code = conv.service_code and a.enabled;
  if not found then
    raise exception 'This service is not available right now' using errcode = 'DC409';
  end if;

  if exists (
    select 1 from public.ai_usage u
    where u.buyer_id = caller and u.status = 'reserved'
      and u.created_at > now() - interval '5 minutes'
  ) then
    raise exception 'Wait for the previous answer before sending another message'
      using errcode = 'DC409';
  end if;
  if (
    select count(*) from public.ai_usage u
    where u.buyer_id = caller and u.created_at > now() - interval '1 minute'
  ) >= 6 then
    raise exception 'You are sending messages too quickly. Wait a minute' using errcode = 'DC429';
  end if;

  -- The caller's profile row is locked, so two requests cannot both take the
  -- last message of a quota.
  select s.id into sub_id
  from public.subscriptions s
  join public.subscription_services ss
    on ss.subscription_id = s.id and ss.service_code = conv.service_code
  where s.buyer_id = caller and s.cancelled_at is null
    and now() >= s.starts_at and now() < s.ends_at
    and (select count(*) from public.ai_usage u
         where u.subscription_id = s.id and u.service_code = ss.service_code
           and u.status in ('reserved', 'done')) < ss.message_quota
  order by s.ends_at
  limit 1;
  if sub_id is null then
    raise exception 'Your plan has no messages left for this service' using errcode = 'DC409';
  end if;

  insert into public.ai_messages (conversation_id, role, content)
  values (conv.id, 'user', body);
  update public.ai_conversations
  set last_message_at = now(), title = coalesce(title, left(body, 60))
  where id = conv.id;
  insert into public.ai_usage
    (id, buyer_id, subscription_id, service_code, conversation_id, input_chars)
  values (usage_key, caller, sub_id, conv.service_code, conv.id, char_length(body));

  return query
    select usage_key, service.code, service.provider, service.model, service.system_prompt,
           coalesce((
             select jsonb_agg(jsonb_build_object('role', h.role, 'content', h.content)
                              order by h.id)
             from (
               select m.id, m.role, m.content from public.ai_messages m
               where m.conversation_id = conv.id and m.expires_at > now()
               order by m.id desc limit 20
             ) h), '[]'::jsonb);
end;
$$;

-- Step two: stores the provider's answer and closes the usage record.
create function public.finish_ai_message(p_usage_id uuid, p_content text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := private.require_buyer();
  used public.ai_usage%rowtype;
  answer text := left(btrim(coalesce(p_content, '')), 20000);
begin
  select * into used from public.ai_usage u
  where u.id = p_usage_id and u.buyer_id = caller for update;
  if not found then
    raise exception 'Message not found' using errcode = 'DC404';
  end if;
  if used.status <> 'reserved' then
    raise exception 'This message was already finished' using errcode = 'DC409';
  end if;
  if answer = '' then
    raise exception 'The service returned an empty answer' using errcode = 'DC409';
  end if;
  if used.conversation_id is not null then
    insert into public.ai_messages (conversation_id, role, content)
    values (used.conversation_id, 'assistant', answer);
    update public.ai_conversations set last_message_at = now() where id = used.conversation_id;
  end if;
  update public.ai_usage
  set status = 'done', output_chars = char_length(answer), finished_at = now()
  where id = used.id;
end;
$$;

-- The provider did not answer: the message does not count against the plan.
create function public.fail_ai_message(p_usage_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := private.require_buyer();
begin
  update public.ai_usage
  set status = 'failed', finished_at = now()
  where id = p_usage_id and buyer_id = caller and status = 'reserved';
end;
$$;

-- Deletes a chat now, without waiting for the 24 hours.
create function public.delete_ai_conversation(p_conversation_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := private.require_buyer();
begin
  delete from public.ai_conversations c
  where c.id = p_conversation_id and c.buyer_id = caller;
  if not found then
    raise exception 'Conversation not found' using errcode = 'DC404';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Administrator
-- ---------------------------------------------------------------------------

create function public.admin_ai_services()
returns table (
  code text, name text, description text, kind text, provider text, model text,
  system_prompt text, enabled boolean, sort_order integer
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_admin();
  return query
    select a.code, a.name, a.description, a.kind, a.provider, a.model,
           a.system_prompt, a.enabled, a.sort_order
    from public.ai_services a order by a.sort_order;
end;
$$;

create function public.admin_save_ai_service(
  p_code text, p_name text, p_description text, p_provider text, p_model text,
  p_system_prompt text, p_enabled boolean
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.require_admin();
  if p_provider not in ('anthropic', 'openai') then
    raise exception 'Choose a provider from the list' using errcode = 'DC422';
  end if;
  if p_enabled and btrim(coalesce(p_model, '')) = '' then
    raise exception 'Enter the model name before switching the service on' using errcode = 'DC422';
  end if;
  update public.ai_services
  set name = btrim(p_name), description = btrim(p_description), provider = p_provider,
      model = btrim(coalesce(p_model, '')), system_prompt = btrim(p_system_prompt),
      enabled = p_enabled
  where code = p_code;
  if not found then
    raise exception 'Service not found' using errcode = 'DC404';
  end if;
end;
$$;

create function public.admin_plans()
returns table (
  plan_id uuid, code text, name text, description text, price_kes_cents bigint,
  duration_days integer, active boolean, services jsonb, subscribers bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_admin();
  return query
    select p.id, p.code, p.name, p.description, p.price_kes_cents, p.duration_days, p.active,
           coalesce((
             select jsonb_agg(jsonb_build_object(
               'code', ps.service_code, 'quota', ps.message_quota) order by ps.service_code)
             from public.plan_services ps where ps.plan_id = p.id), '[]'::jsonb),
           (select count(*) from public.subscriptions s
            where s.plan_id = p.id and s.cancelled_at is null and s.ends_at > now())
    from public.subscription_plans p
    order by p.price_kes_cents, p.name;
end;
$$;

-- Creates a plan, or changes one. Existing subscriptions keep what they bought.
create function public.admin_save_plan(
  p_code text, p_name text, p_description text,
  p_price_kes_cents bigint, p_duration_days integer, p_active boolean, p_services jsonb,
  p_plan_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  admin_id uuid := private.require_admin();
  target uuid := p_plan_id;
  item jsonb;
begin
  if p_services is null or jsonb_typeof(p_services) <> 'array'
     or jsonb_array_length(p_services) = 0 then
    raise exception 'Choose at least one service for the plan' using errcode = 'DC422';
  end if;
  for item in select * from jsonb_array_elements(p_services) loop
    if not exists (select 1 from public.ai_services a where a.code = item ->> 'code') then
      raise exception 'Unknown service in the plan' using errcode = 'DC422';
    end if;
    if (item ->> 'quota') !~ '^[0-9]{1,6}$' or (item ->> 'quota')::integer < 1 then
      raise exception 'Each service needs a message quota of at least 1' using errcode = 'DC422';
    end if;
  end loop;
  if (select count(distinct x ->> 'code') from jsonb_array_elements(p_services) x)
     <> jsonb_array_length(p_services) then
    raise exception 'A service is listed twice' using errcode = 'DC422';
  end if;

  if target is null then
    insert into public.subscription_plans
      (code, name, description, price_kes_cents, duration_days, active)
    values (lower(btrim(p_code)), btrim(p_name), btrim(coalesce(p_description, '')),
            p_price_kes_cents, p_duration_days, p_active)
    returning id into target;
  else
    update public.subscription_plans
    set name = btrim(p_name), description = btrim(coalesce(p_description, '')),
        price_kes_cents = p_price_kes_cents, duration_days = p_duration_days, active = p_active
    where id = target;
    if not found then
      raise exception 'Plan not found' using errcode = 'DC404';
    end if;
    delete from public.plan_services where plan_id = target;
  end if;

  insert into public.plan_services (plan_id, service_code, message_quota)
  select target, x ->> 'code', (x ->> 'quota')::integer
  from jsonb_array_elements(p_services) x;

  insert into public.audit_logs (actor_id, action, entity_type, entity_id, metadata)
  values (admin_id, 'subscription_plans.services_set', 'subscription_plans', target::text,
          jsonb_build_object('services', p_services));
  return target;
end;
$$;

create function public.admin_subscriptions(p_limit integer default 100)
returns table (
  id uuid, buyer_id uuid, buyer_name text, plan_name text, source text,
  price_kes_cents bigint, starts_at timestamptz, ends_at timestamptz,
  status text, messages_used bigint, note text, cancelled_reason text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_admin();
  return query
    select s.id, s.buyer_id, p.full_name, s.plan_name, s.source, s.price_kes_cents,
           s.starts_at, s.ends_at,
           case when s.cancelled_at is not null then 'cancelled'
                when now() >= s.ends_at then 'expired' else 'active' end,
           (select count(*) from public.ai_usage u
            where u.subscription_id = s.id and u.status in ('reserved', 'done')),
           s.note, s.cancelled_reason
    from public.subscriptions s
    join public.profiles p on p.id = s.buyer_id
    order by s.created_at desc
    limit least(greatest(coalesce(p_limit, 100), 1), 500);
end;
$$;

-- One row of real numbers. No chat content is ever read here.
create function public.admin_subscription_summary()
returns table (
  active_subscriptions bigint, sold_30d bigint, revenue_30d_kes_cents bigint,
  messages_30d bigint, failed_30d bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_admin();
  return query
    select
      (select count(*) from public.subscriptions s
       where s.cancelled_at is null and s.ends_at > now()),
      (select count(*) from public.subscriptions s
       where s.created_at > now() - interval '30 days'),
      (select coalesce(sum(s.price_kes_cents), 0)::bigint from public.subscriptions s
       where s.source = 'credit' and s.created_at > now() - interval '30 days'),
      (select count(*) from public.ai_usage u
       where u.status = 'done' and u.created_at > now() - interval '30 days'),
      (select count(*) from public.ai_usage u
       where u.status = 'failed' and u.created_at > now() - interval '30 days');
end;
$$;

-- A complimentary subscription. It records no sale and needs a reason.
create function public.admin_grant_subscription(
  p_buyer_id uuid, p_plan_id uuid, p_note text, p_days integer default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  admin_id uuid := private.require_admin();
  plan public.subscription_plans%rowtype;
  new_id uuid := gen_random_uuid();
  days integer;
  reason text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if reason is null then
    raise exception 'Give a reason for granting this subscription' using errcode = 'DC422';
  end if;
  if not exists (
    select 1 from public.profiles p
    where p.id = p_buyer_id and p.role = 'buyer' and p.status = 'active'
  ) then
    raise exception 'Buyer not found' using errcode = 'DC404';
  end if;
  select * into plan from public.subscription_plans p where p.id = p_plan_id;
  if not found then
    raise exception 'Plan not found' using errcode = 'DC404';
  end if;
  days := coalesce(p_days, plan.duration_days);
  if days not between 1 and 366 then
    raise exception 'Choose between 1 and 366 days' using errcode = 'DC422';
  end if;

  insert into public.subscriptions
    (id, buyer_id, plan_id, plan_name, source, price_kes_cents, granted_by, note, ends_at)
  values (new_id, p_buyer_id, plan.id, plan.name, 'admin_grant', 0, admin_id,
          left(reason, 500), now() + make_interval(days => days));
  insert into public.subscription_services (subscription_id, service_code, message_quota)
  select new_id, ps.service_code, ps.message_quota
  from public.plan_services ps where ps.plan_id = plan.id;
  if not found then
    raise exception 'This plan has no services' using errcode = 'DC409';
  end if;

  perform private.notify(
    p_buyer_id, 'account.subscription_started', 'Your subscription is active',
    plan.name || ' is active for ' || days || ' days. Chats are deleted automatically 24 hours after each message.',
    'subscription-started:' || new_id);
  return new_id;
end;
$$;

-- Ends a subscription early. Money is not moved here: if the buyer is owed a
-- refund, the administrator records it as a credit adjustment with a reason.
create function public.admin_cancel_subscription(p_subscription_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  admin_id uuid := private.require_admin();
  sub public.subscriptions%rowtype;
  reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  if reason is null then
    raise exception 'Give a reason for cancelling' using errcode = 'DC422';
  end if;
  select * into sub from public.subscriptions s where s.id = p_subscription_id for update;
  if not found then
    raise exception 'Subscription not found' using errcode = 'DC404';
  end if;
  if sub.cancelled_at is not null then
    raise exception 'This subscription is already cancelled' using errcode = 'DC409';
  end if;
  update public.subscriptions
  set cancelled_at = now(), cancelled_reason = left(reason, 500)
  where id = sub.id;
  insert into public.audit_logs (actor_id, action, entity_type, entity_id, metadata)
  values (admin_id, 'subscriptions.cancel', 'subscriptions', sub.id::text,
          jsonb_build_object('reason', left(reason, 500)));
  perform private.notify(
    sub.buyer_id, 'account.subscription_cancelled', 'Your subscription was cancelled',
    sub.plan_name || ' was cancelled. Reason: ' || left(reason, 300),
    'subscription-cancelled:' || sub.id);
end;
$$;

-- ---------------------------------------------------------------------------
-- Scheduler: nothing a buyer wrote stays for more than 24 hours.
-- ---------------------------------------------------------------------------

create function public.purge_expired_ai_chats()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  messages bigint;
  conversations bigint;
  stale bigint;
begin
  with gone as (
    delete from public.ai_messages m where m.expires_at <= now() returning 1
  ) select count(*) into messages from gone;

  -- A chat with nothing left in it goes too, including its title.
  with gone as (
    delete from public.ai_conversations c
    where c.last_message_at <= now() - interval '24 hours'
       or (c.created_at <= now() - interval '1 hour'
           and not exists (select 1 from public.ai_messages m where m.conversation_id = c.id))
    returning 1
  ) select count(*) into conversations from gone;

  -- A provider call that never reported back must not hold quota for ever.
  with fixed as (
    update public.ai_usage u set status = 'failed', finished_at = now()
    where u.status = 'reserved' and u.created_at <= now() - interval '10 minutes'
    returning 1
  ) select count(*) into stale from fixed;

  return jsonb_build_object('messages', messages, 'conversations', conversations, 'stale', stale);
end;
$$;

revoke all on function
  public.buyer_plans(), public.buyer_subscriptions(), public.buyer_ai_services(),
  public.buy_subscription(uuid, bigint, uuid),
  public.buyer_ai_conversations(text), public.buyer_ai_messages(uuid),
  public.start_ai_conversation(text), public.begin_ai_message(uuid, text),
  public.finish_ai_message(uuid, text), public.fail_ai_message(uuid),
  public.delete_ai_conversation(uuid),
  public.admin_ai_services(),
  public.admin_save_ai_service(text, text, text, text, text, text, boolean),
  public.admin_plans(),
  public.admin_save_plan(text, text, text, bigint, integer, boolean, jsonb, uuid),
  public.admin_subscriptions(integer), public.admin_subscription_summary(),
  public.admin_grant_subscription(uuid, uuid, text, integer),
  public.admin_cancel_subscription(uuid, text),
  public.purge_expired_ai_chats()
  from public, anon, authenticated, service_role;

grant execute on function
  public.buyer_plans(), public.buyer_subscriptions(), public.buyer_ai_services(),
  public.buy_subscription(uuid, bigint, uuid),
  public.buyer_ai_conversations(text), public.buyer_ai_messages(uuid),
  public.start_ai_conversation(text), public.begin_ai_message(uuid, text),
  public.finish_ai_message(uuid, text), public.fail_ai_message(uuid),
  public.delete_ai_conversation(uuid),
  public.admin_ai_services(),
  public.admin_save_ai_service(text, text, text, text, text, text, boolean),
  public.admin_plans(),
  public.admin_save_plan(text, text, text, bigint, integer, boolean, jsonb, uuid),
  public.admin_subscriptions(integer), public.admin_subscription_summary(),
  public.admin_grant_subscription(uuid, uuid, text, integer),
  public.admin_cancel_subscription(uuid, text)
  to authenticated;
grant execute on function public.purge_expired_ai_chats() to service_role;
