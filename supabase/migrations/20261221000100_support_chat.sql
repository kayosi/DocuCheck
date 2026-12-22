-- Live chat with the site team.
--
-- Anyone can ask a question without an account. A visitor is recognised by a
-- random secret kept in a cookie; only its SHA-256 hash is stored here, so
-- nobody who reads the database can open another visitor's conversation.
-- Visitors reach these functions only through the server (service role).
-- Administrators read and reply through their own sign-in.
--
-- Support chats are not financial records, so old ones are deleted after 90
-- days (public.purge_support_chats, run by the scheduler).

create table public.support_conversations (
  id uuid primary key default gen_random_uuid(),
  key_hash text not null unique check (key_hash ~ '^[0-9a-f]{64}$'),
  user_id uuid references public.profiles (id) on delete set null,
  display_name text not null check (char_length(display_name) between 1 and 80),
  status text not null default 'open' check (status in ('open', 'closed')),
  awaiting_reply boolean not null default true,
  last_message_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create index support_conversations_inbox_idx
  on public.support_conversations (status, last_message_at desc);

create table public.support_messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.support_conversations (id) on delete cascade,
  from_admin boolean not null,
  sender_id uuid references public.profiles (id) on delete set null,
  body text not null check (char_length(btrim(body)) between 1 and 2000),
  created_at timestamptz not null default now()
);
create index support_messages_thread_idx
  on public.support_messages (conversation_id, created_at);

create trigger support_messages_no_update
  before update on public.support_messages
  for each row execute function private.reject_change();

alter table public.support_conversations enable row level security;
alter table public.support_messages enable row level security;
revoke all on public.support_conversations, public.support_messages
  from anon, authenticated, service_role;

-- A visitor starts a conversation, or adds to the one they already have open.
create function public.support_send(
  p_key_hash text, p_user_id uuid, p_name text, p_body text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  text_body text := btrim(coalesce(p_body, ''));
  who text := btrim(coalesce(p_name, ''));
  conv public.support_conversations%rowtype;
begin
  if p_key_hash is null or p_key_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'The chat could not be identified. Reload the page' using errcode = 'DC422';
  end if;
  if char_length(text_body) < 1 or char_length(text_body) > 2000 then
    raise exception 'Write a message of up to 2000 characters' using errcode = 'DC422';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('support:' || p_key_hash, 0));

  select * into conv from public.support_conversations c where c.key_hash = p_key_hash;
  if not found then
    if char_length(who) < 1 or char_length(who) > 80 then
      raise exception 'Enter your name' using errcode = 'DC422';
    end if;
    -- A cap on new conversations stops one script from flooding the inbox.
    if (select count(*) from public.support_conversations c
        where c.created_at > now() - interval '10 minutes') >= 30 then
      raise exception 'Chat is busy right now. Try again in a few minutes' using errcode = 'DC429';
    end if;
    insert into public.support_conversations (key_hash, user_id, display_name)
    values (p_key_hash, p_user_id, who)
    returning * into conv;
  else
    if (select count(*) from public.support_messages m
        where m.conversation_id = conv.id and not m.from_admin
          and m.created_at > now() - interval '1 hour') >= 30 then
      raise exception 'Too many messages. Wait a little before sending more' using errcode = 'DC429';
    end if;
    update public.support_conversations
       set status = 'open', awaiting_reply = true, last_message_at = now(),
           user_id = coalesce(user_id, p_user_id)
     where id = conv.id;
  end if;

  insert into public.support_messages (conversation_id, from_admin, sender_id, body)
  values (conv.id, false, p_user_id, text_body);

  -- One alert per conversation every five minutes, however fast they type.
  perform private.notify_admins(
    'support.message', 'New chat message',
    conv.display_name || ' wrote in live chat. Open Live chat to reply.',
    'support:' || conv.id::text || ':' || (extract(epoch from now())::bigint / 300)::text);
  return conv.id;
end;
$$;

-- What a visitor sees: their own conversation and nothing else.
create function public.support_thread(p_key_hash text)
returns table (id uuid, from_admin boolean, body text, created_at timestamptz, status text)
language sql
stable
security definer
set search_path = ''
as $$
  select m.id, m.from_admin, m.body, m.created_at, c.status
  from public.support_conversations c
  join public.support_messages m on m.conversation_id = c.id
  where c.key_hash = p_key_hash
  order by m.created_at, m.id;
$$;

create function public.admin_support_conversations()
returns table (
  id uuid, display_name text, is_account boolean, status text,
  awaiting_reply boolean, last_message_at timestamptz, last_body text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_admin();
  return query
    select c.id, c.display_name, c.user_id is not null, c.status, c.awaiting_reply,
           c.last_message_at,
           (select left(m.body, 120) from public.support_messages m
             where m.conversation_id = c.id order by m.created_at desc, m.id desc limit 1)
    from public.support_conversations c
    order by (c.status = 'open') desc, c.awaiting_reply desc, c.last_message_at desc
    limit 200;
end;
$$;

create function public.admin_support_thread(p_conversation_id uuid)
returns table (
  id uuid, from_admin boolean, body text, created_at timestamptz,
  display_name text, status text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_admin();
  return query
    select m.id, m.from_admin, m.body, m.created_at, c.display_name, c.status
    from public.support_conversations c
    join public.support_messages m on m.conversation_id = c.id
    where c.id = p_conversation_id
    order by m.created_at, m.id;
end;
$$;

create function public.admin_support_reply(p_conversation_id uuid, p_body text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  admin_id uuid := private.require_admin();
  text_body text := btrim(coalesce(p_body, ''));
begin
  if char_length(text_body) < 1 or char_length(text_body) > 2000 then
    raise exception 'Write a reply of up to 2000 characters' using errcode = 'DC422';
  end if;
  update public.support_conversations
     set awaiting_reply = false, status = 'open', last_message_at = now()
   where id = p_conversation_id;
  if not found then
    raise exception 'That conversation was not found' using errcode = 'DC404';
  end if;
  insert into public.support_messages (conversation_id, from_admin, sender_id, body)
  values (p_conversation_id, true, admin_id, text_body);
end;
$$;

create function public.admin_support_close(p_conversation_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.require_admin();
  update public.support_conversations
     set status = 'closed', awaiting_reply = false
   where id = p_conversation_id;
  if not found then
    raise exception 'That conversation was not found' using errcode = 'DC404';
  end if;
end;
$$;

-- Messages are removed with their conversation after 90 days of silence.
create function public.purge_support_chats()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  removed integer;
begin
  delete from public.support_conversations c
   where c.last_message_at < now() - interval '90 days';
  get diagnostics removed = row_count;
  return removed;
end;
$$;

revoke all on function
  public.support_send(text, uuid, text, text), public.support_thread(text),
  public.purge_support_chats(),
  public.admin_support_conversations(), public.admin_support_thread(uuid),
  public.admin_support_reply(uuid, text), public.admin_support_close(uuid)
  from public, anon, authenticated, service_role;
grant execute on function
  public.support_send(text, uuid, text, text), public.support_thread(text),
  public.purge_support_chats()
  to service_role;
grant execute on function
  public.admin_support_conversations(), public.admin_support_thread(uuid),
  public.admin_support_reply(uuid, text), public.admin_support_close(uuid)
  to authenticated;
