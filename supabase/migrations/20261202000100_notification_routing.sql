-- Phase 7: one place decides where each notification goes. Every notification is
-- shown on the website; buyers also get important ones by email, and checkers who
-- have linked Telegram get theirs there. Administrators are alerted through
-- private.alert_admins. Messages to a checker never carry a buyer price, and
-- messages to a buyer never carry a checker rate: callers write the text.

-- ---------------------------------------------------------------------------
-- Linking a checker's Telegram chat
-- ---------------------------------------------------------------------------

create table public.telegram_link_codes (
  code text primary key check (code ~ '^[A-F0-9]{10}$'),
  user_id uuid not null references public.profiles (id) on delete restrict,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index telegram_link_codes_user_idx on public.telegram_link_codes (user_id);
alter table public.telegram_link_codes enable row level security;
revoke all on public.telegram_link_codes from anon, authenticated, service_role;

create function public.create_telegram_link_code()
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := auth.uid();
  new_code text;
begin
  if caller is null or not exists (
    select 1 from public.seller_profiles s where s.user_id = caller
  ) then
    raise exception 'Only an approved checker can link Telegram' using errcode = 'DC403';
  end if;
  delete from public.telegram_link_codes where user_id = caller or expires_at < now();
  new_code := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10));
  insert into public.telegram_link_codes (code, user_id, expires_at)
  values (new_code, caller, now() + interval '15 minutes');
  return new_code;
end;
$$;

-- Called by the Telegram webhook with the server key: the code proves who the
-- chat belongs to. Says nothing about why a link failed beyond the outcome.
create function public.link_telegram(p_code text, p_chat_id text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  link public.telegram_link_codes%rowtype;
begin
  if p_chat_id is null or p_chat_id !~ '^[0-9]{1,20}$' then
    return 'invalid';
  end if;
  select * into link from public.telegram_link_codes c
  where c.code = upper(btrim(coalesce(p_code, ''))) and c.expires_at > now()
  for update;
  if not found then
    return 'invalid';
  end if;
  if exists (
    select 1 from public.seller_profiles s
    where s.telegram_chat_id = p_chat_id and s.user_id <> link.user_id
  ) then
    return 'taken';
  end if;
  update public.seller_profiles set telegram_chat_id = p_chat_id
  where user_id = link.user_id;
  delete from public.telegram_link_codes where code = link.code;
  insert into public.audit_logs (actor_id, action, entity_type, entity_id)
  values (link.user_id, 'seller.telegram_linked', 'seller_profiles', link.user_id::text);
  return 'linked';
end;
$$;

create function public.unlink_telegram()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.seller_profiles set telegram_chat_id = null
  where user_id = auth.uid() and telegram_chat_id is not null;
  if found then
    insert into public.audit_logs (actor_id, action, entity_type, entity_id)
    values (auth.uid(), 'seller.telegram_unlinked', 'seller_profiles', auth.uid()::text);
  end if;
end;
$$;

create function public.seller_telegram_linked()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select s.telegram_chat_id is not null from public.seller_profiles s
    where s.user_id = auth.uid()), false);
$$;

-- ---------------------------------------------------------------------------
-- Routing
-- ---------------------------------------------------------------------------

create function private.fan_out(
  p_user_id uuid, p_kind text, p_title text, p_body text, p_dedupe_key text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  who record;
begin
  select p.role, s.telegram_chat_id into who
  from public.profiles p
  left join public.seller_profiles s on s.user_id = p.id
  where p.id = p_user_id;
  if not found then
    return;
  end if;
  -- These two already queue their own, fuller email where they are raised.
  if who.role = 'buyer' and p_kind ~ '^(order|claim|payment|paylater|account)\.'
     and p_kind not in ('order.delivered', 'claim.corrected') then
    perform private.queue_outbound(
      p_user_id, 'email', p_kind, p_title, p_body, left(p_dedupe_key, 190) || ':email');
  elsif who.role = 'seller' and who.telegram_chat_id is not null
        and p_kind ~ '^(job|pool|claim|chat|seller|report|account)\.' then
    perform private.queue_outbound(
      p_user_id, 'telegram', p_kind, p_title, p_body, left(p_dedupe_key, 190) || ':telegram');
  end if;
end;
$$;

create or replace function private.notify(
  p_user_id uuid, p_kind text, p_title text, p_body text, p_dedupe_key text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.notifications
    (user_id, channel, kind, title, body, status, sent_at, dedupe_key)
  values (p_user_id, 'in_app', p_kind, left(p_title, 160), left(p_body, 2000),
          'sent', now(), p_dedupe_key)
  on conflict (dedupe_key) do nothing;
  perform private.fan_out(p_user_id, p_kind, p_title, p_body, p_dedupe_key);
end;
$$;

-- Messages now carry their own destination. A checker's message goes to the
-- chat that checker linked, never to the administrator's chat.
drop function public.claim_outbound(text[], integer);
create function public.claim_outbound(p_channels text[], p_limit integer default 20)
returns table (
  notification_id uuid, channel text, title text, body text, email text, chat_id text
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.notifications n set status = 'cancelled'
  where n.status = 'queued' and n.channel <> 'in_app'
    and n.created_at < now() - interval '24 hours';
  update public.notifications n set status = 'cancelled', last_error = 'No email address'
  where n.status = 'queued' and n.channel = 'email'
    and not exists (
      select 1 from auth.users u where u.id = n.user_id and u.email is not null);
  -- A checker who unlinked Telegram must not have their message sent to anyone else.
  update public.notifications n set status = 'cancelled', last_error = 'No Telegram chat'
  where n.status = 'queued' and n.channel = 'telegram'
    and not exists (select 1 from public.profiles p where p.id = n.user_id and p.role = 'admin')
    and not exists (
      select 1 from public.seller_profiles s
      where s.user_id = n.user_id and s.telegram_chat_id is not null);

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
    select t.id, t.channel::text, t.title, t.body, u.email::text, s.telegram_chat_id
    from taken t
    left join auth.users u on u.id = t.user_id
    left join public.seller_profiles s on s.user_id = t.user_id;
end;
$$;

revoke all on function
  private.fan_out(uuid, text, text, text, text),
  public.create_telegram_link_code(),
  public.link_telegram(text, text),
  public.unlink_telegram(),
  public.seller_telegram_linked(),
  public.claim_outbound(text[], integer)
  from public, anon, authenticated, service_role;
grant execute on function
  public.create_telegram_link_code(),
  public.unlink_telegram(),
  public.seller_telegram_linked()
  to authenticated;
grant execute on function
  public.link_telegram(text, text),
  public.claim_outbound(text[], integer)
  to service_role;
