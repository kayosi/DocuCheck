-- Private order chat between a buyer and the checker holding the order.
-- Neither side sees the other's name. Contact details are blocked, and the
-- administrator may inspect a conversation to settle a dispute.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'chat', 'chat', false, 10485760,
  array[
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'image/png', 'image/jpeg'
  ]
)
on conflict (id) do update set
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

create table public.chat_messages (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders (id) on delete restrict,
  assignment_id uuid not null references public.order_assignments (id) on delete restrict,
  sender_id uuid not null references public.profiles (id) on delete restrict,
  sender_role text not null check (sender_role in ('buyer', 'seller')),
  body text check (char_length(body) between 1 and 2000),
  -- Set when the message was refused. A blocked message is never delivered.
  blocked_reason text check (char_length(blocked_reason) <= 200),
  flag_reason text check (char_length(flag_reason) <= 200),
  created_at timestamptz not null default now()
);
create index chat_messages_order_idx on public.chat_messages (assignment_id, created_at, id);
create index chat_messages_sender_idx on public.chat_messages (sender_id, created_at desc);
create index chat_messages_review_idx on public.chat_messages (created_at desc)
  where blocked_reason is not null or flag_reason is not null;

create trigger chat_messages_append_only
  before update or delete on public.chat_messages
  for each row execute function private.reject_change();
create trigger chat_messages_no_truncate
  before truncate on public.chat_messages
  for each statement execute function private.reject_change();

create table public.chat_uploads (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders (id) on delete restrict,
  assignment_id uuid not null references public.order_assignments (id) on delete restrict,
  uploader_id uuid not null references public.profiles (id) on delete restrict,
  original_filename text not null check (
    char_length(original_filename) between 1 and 255
    and original_filename !~ '[/\\[:cntrl:]]'
  ),
  mime_type text not null check (mime_type in (
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'image/png', 'image/jpeg'
  )),
  size_bytes bigint not null check (size_bytes between 1 and 10485760),
  incoming_path text not null unique,
  storage_path text unique,
  sha256 text check (sha256 ~ '^[0-9a-f]{64}$'),
  scan_status public.scan_status not null default 'pending',
  scanned_at timestamptz,
  status public.upload_status not null default 'awaiting',
  rejection_reason text check (char_length(rejection_reason) <= 500),
  message_id uuid unique references public.chat_messages (id) on delete restrict,
  created_at timestamptz not null default now(),
  constraint chat_uploads_inspected check (
    status not in ('verified', 'used') or (storage_path is not null and sha256 is not null)
  ),
  constraint chat_uploads_scan_recorded check ((scan_status = 'pending') = (scanned_at is null))
);
create index chat_uploads_order_idx on public.chat_uploads (assignment_id, created_at);
create index chat_uploads_waiting_idx on public.chat_uploads (created_at)
  where status = 'verified' and scan_status in ('pending', 'failed');

create trigger chat_uploads_protect
  before update on public.chat_uploads
  for each row execute function private.protect_columns(
    'order_id', 'assignment_id', 'uploader_id', 'original_filename', 'mime_type',
    'size_bytes', 'incoming_path', 'created_at'
  );
create trigger chat_uploads_no_delete
  before delete on public.chat_uploads
  for each row execute function private.reject_change();

alter table public.chat_messages enable row level security;
alter table public.chat_uploads enable row level security;
-- Everything goes through functions that check who is asking.
revoke all on public.chat_messages, public.chat_uploads from anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Who may use a conversation
-- ---------------------------------------------------------------------------

create function private.chat_seat(p_order_id uuid, p_user_id uuid)
returns table (seat text, assignment_id uuid, can_write boolean, order_number bigint)
language sql
stable
security definer
set search_path = ''
as $$
  select
    case when o.buyer_id = p_user_id then 'buyer' else 'seller' end,
    a.id,
    -- Reading ends with nothing; writing needs live work or an open complaint.
    a.released_at is null
      and o.status in ('assigned', 'delivered', 'completed')
      and (o.status in ('assigned', 'delivered') or private.has_open_report_claim(o.id))
      and (o.buyer_id = p_user_id or private.is_active_seller(p_user_id)),
    o.order_number
  from public.orders o
  join lateral (
    -- A buyer talks to whoever holds the order now; a checker only ever sees
    -- their own turn at it.
    select x.* from public.order_assignments x
    where x.order_id = o.id and (o.buyer_id = p_user_id or x.seller_id = p_user_id)
    order by x.assigned_at desc limit 1
  ) a on true
  where o.id = p_order_id
    and p_user_id is not null
    and (o.buyer_id = p_user_id or a.seller_id = p_user_id)
$$;

create function public.chat_state(p_order_id uuid)
returns table (seat text, can_write boolean, order_number bigint)
language sql
stable
security definer
set search_path = ''
as $$
  select s.seat, s.can_write, s.order_number
  from private.chat_seat(p_order_id, auth.uid()) s
  where private.my_role() in ('buyer', 'seller')
$$;

create function public.chat_messages_for(p_order_id uuid)
returns table (
  message_id uuid,
  sender text,
  body text,
  attachment_id uuid,
  attachment_mime text,
  attachment_size bigint,
  attachment_ready boolean,
  created_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select m.id,
    case when m.sender_id = auth.uid() then 'me'
         when m.sender_role = 'buyer' then 'buyer' else 'checker' end,
    m.body, u.id, u.mime_type, u.size_bytes,
    u.id is not null and u.status in ('verified', 'used') and (
      u.scan_status = 'clean' or (m.sender_id = auth.uid() and u.scan_status <> 'infected')),
    m.created_at
  from private.chat_seat(p_order_id, auth.uid()) s
  join public.chat_messages m on m.assignment_id = s.assignment_id
  left join public.chat_uploads u on u.message_id = m.id
  where m.blocked_reason is null
    and private.my_role() in ('buyer', 'seller')
  order by m.created_at, m.id
  limit 300
$$;

create function public.register_chat_upload(
  p_order_id uuid, p_filename text, p_mime_type text, p_size_bytes bigint
)
returns table (upload_id uuid, incoming_path text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := auth.uid();
  seat record;
  new_id uuid := gen_random_uuid();
  path text;
begin
  select * into seat from private.chat_seat(p_order_id, caller);
  if not found or private.my_role() not in ('buyer', 'seller') then
    raise exception 'Conversation not found' using errcode = 'DC404';
  end if;
  if not seat.can_write then
    raise exception 'This conversation is read-only' using errcode = 'DC409';
  end if;
  if p_mime_type is null or p_mime_type not in (
       'application/pdf',
       'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
       'image/png', 'image/jpeg')
     or p_size_bytes is null or p_size_bytes not between 1 and 10485760 then
    raise exception 'Attach a PDF, Word document, PNG or JPEG of 10 MB or less'
      using errcode = 'DC422';
  end if;
  if (
    select count(*) from public.chat_uploads u
    where u.uploader_id = caller and u.created_at > now() - interval '1 hour'
  ) >= 10 then
    raise exception 'Too many attachments. Try again in an hour' using errcode = 'DC429';
  end if;
  path := 'incoming/' || caller::text || '/' || new_id::text;
  insert into public.chat_uploads
    (id, order_id, assignment_id, uploader_id, original_filename, mime_type, size_bytes,
     incoming_path)
  values (new_id, p_order_id, seat.assignment_id, caller, p_filename, p_mime_type,
          p_size_bytes, path);
  return query select new_id, path;
end;
$$;

create function public.record_chat_inspection(
  p_upload_id uuid, p_accepted boolean, p_sha256 text, p_scan_status public.scan_status,
  p_storage_path text default null, p_reason text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.chat_uploads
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

-- Sends a message, or records that it was refused. Returns 'sent' or 'blocked'.
create function public.send_chat_message(
  p_order_id uuid, p_body text, p_upload_id uuid default null
)
returns table (outcome text, reason text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := auth.uid();
  seat record;
  body text := nullif(btrim(coalesce(p_body, '')), '');
  problem text;
  flag text;
  upload public.chat_uploads%rowtype;
  new_id uuid;
  other uuid;
  blocked_today integer;
begin
  select * into seat from private.chat_seat(p_order_id, caller);
  if not found or private.my_role() not in ('buyer', 'seller') then
    raise exception 'Conversation not found' using errcode = 'DC404';
  end if;
  if not seat.can_write then
    raise exception 'This conversation is read-only' using errcode = 'DC409';
  end if;
  if body is null and p_upload_id is null then
    raise exception 'Write a message or attach a file' using errcode = 'DC422';
  end if;
  if body is not null and char_length(body) > 2000 then
    raise exception 'Use 2000 characters or fewer' using errcode = 'DC422';
  end if;
  if (
    select count(*) from public.chat_messages m
    where m.sender_id = caller and m.created_at > now() - interval '10 minutes'
  ) >= 20 then
    raise exception 'You are sending messages too quickly. Wait a few minutes'
      using errcode = 'DC429';
  end if;
  if p_upload_id is not null then
    select * into upload from public.chat_uploads u
    where u.id = p_upload_id and u.uploader_id = caller
      and u.assignment_id = seat.assignment_id
    for update;
    if not found or upload.status <> 'verified' or upload.message_id is not null
       or upload.scan_status = 'infected' then
      raise exception 'Attach the file again' using errcode = 'DC409';
    end if;
  end if;

  problem := case when body is null then null else private.contact_problem(body) end;
  if problem is not null then
    insert into public.chat_messages
      (order_id, assignment_id, sender_id, sender_role, body, blocked_reason)
    values (p_order_id, seat.assignment_id, caller, seat.seat, body,
            'Contained ' || problem);
    select count(*) into blocked_today from public.chat_messages m
    where m.sender_id = caller and m.blocked_reason is not null
      and m.created_at > now() - interval '24 hours';
    if blocked_today >= 3 then
      perform private.notify_admins(
        'chat.blocked', 'Repeated blocked messages on DC-' || seat.order_number,
        'A participant tried to share contact details ' || blocked_today
          || ' times today. Open the conversation.',
        'chat-blocked:' || p_order_id || ':' || caller || ':' || current_date);
    end if;
    return query select 'blocked'::text,
      ('Messages cannot include ' || problem
        || '. Keep the conversation on this page; the administrator can help if needed.')::text;
    return;
  end if;

  flag := case when body is null then null else private.contact_flag(body) end;
  insert into public.chat_messages
    (order_id, assignment_id, sender_id, sender_role, body, flag_reason)
  values (p_order_id, seat.assignment_id, caller, seat.seat, body, flag)
  returning id into new_id;
  if upload.id is not null then
    update public.chat_uploads set message_id = new_id, status = 'used'
    where id = upload.id;
  end if;

  select case when seat.seat = 'buyer' then a.seller_id else o.buyer_id end into other
  from public.orders o join public.order_assignments a on a.id = seat.assignment_id
  where o.id = p_order_id;
  -- One notice per ten minutes, so a burst of messages is one alert.
  perform private.notify(
    other, 'chat.message', 'New message on DC-' || seat.order_number,
    'Open the order to read it.',
    'chat:' || seat.assignment_id || ':' || other || ':' || (extract(epoch from now())::bigint / 600));
  return query select 'sent'::text, null::text;
end;
$$;

-- A file somebody attached: to a participant if clean, or to its own sender.
create function public.chat_attachment(p_upload_id uuid)
returns table (storage_path text, mime_type text, original_filename text)
language sql
stable
security definer
set search_path = ''
as $$
  select u.storage_path, u.mime_type, u.original_filename
  from public.chat_uploads u
  join private.chat_seat(u.order_id, auth.uid()) s on s.assignment_id = u.assignment_id
  where u.id = p_upload_id and u.status in ('verified', 'used') and u.message_id is not null
    and (u.scan_status = 'clean'
         or (u.uploader_id = auth.uid() and u.scan_status <> 'infected'))
    and private.my_role() in ('buyer', 'seller')
$$;

-- ---------------------------------------------------------------------------
-- Administrator
-- ---------------------------------------------------------------------------

-- A whole conversation. Reading it is recorded, once an hour at most.
create function public.admin_chat(p_order_id uuid)
returns table (
  message_id uuid,
  sender_role text,
  body text,
  blocked_reason text,
  flag_reason text,
  attachment_id uuid,
  attachment_name text,
  attachment_mime text,
  attachment_size bigint,
  attachment_scan public.scan_status,
  created_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.require_admin();
  if not exists (
    select 1 from public.audit_logs a
    where a.actor_id = auth.uid() and a.action = 'chat.inspected'
      and a.entity_id = p_order_id::text and a.created_at > now() - interval '1 hour'
  ) then
    perform private.log_decision('chat.inspected', 'orders', p_order_id, '{}'::jsonb);
  end if;
  return query
    select m.id, m.sender_role, m.body, m.blocked_reason, m.flag_reason,
           u.id, u.original_filename, u.mime_type, u.size_bytes, u.scan_status, m.created_at
    from public.chat_messages m
    left join public.chat_uploads u on u.message_id = m.id
    where m.order_id = p_order_id
    order by m.created_at, m.id
    limit 500;
end;
$$;

-- Conversations with blocked or flagged messages in the last week.
create function public.admin_flagged_chats()
returns table (
  order_id uuid,
  order_number bigint,
  blocked_count bigint,
  flagged_count bigint,
  last_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_admin();
  return query
    select m.order_id, o.order_number,
           count(*) filter (where m.blocked_reason is not null),
           count(*) filter (where m.flag_reason is not null),
           max(m.created_at)
    from public.chat_messages m join public.orders o on o.id = m.order_id
    where (m.blocked_reason is not null or m.flag_reason is not null)
      and m.created_at > now() - interval '7 days'
    group by m.order_id, o.order_number
    order by max(m.created_at) desc
    limit 100;
end;
$$;

-- Files waiting for a security scan, whatever they are.
create function public.admin_pending_scans()
returns table (
  kind text,
  item_id uuid,
  order_id uuid,
  order_number bigint,
  original_filename text,
  size_bytes bigint,
  waiting_since timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_admin();
  return query
    select * from (
      select 'document'::text, d.id, d.order_id, o.order_number, d.original_filename,
             d.size_bytes, d.created_at
      from public.documents d join public.orders o on o.id = d.order_id
      where d.scan_status in ('pending', 'failed') and d.deleted_at is null
      union all
      select 'report', u.id, u.order_id, o.order_number, u.original_filename, u.size_bytes,
             u.submitted_at
      from public.report_uploads u join public.orders o on o.id = u.order_id
      where u.status = 'verified' and u.scan_status in ('pending', 'failed')
        and u.submitted_at is not null
      union all
      select 'chat', u.id, u.order_id, o.order_number, u.original_filename, u.size_bytes,
             u.created_at
      from public.chat_uploads u join public.orders o on o.id = u.order_id
      where u.status = 'used' and u.scan_status in ('pending', 'failed')
    ) as waiting
    order by 7, 2
    limit 200;
end;
$$;

-- Where to fetch a file the administrator needs to scan or inspect. Recorded.
create function public.admin_scan_file(p_kind text, p_item_id uuid)
returns table (storage_path text, mime_type text, original_filename text)
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.require_admin();
  perform private.log_decision(
    'file.inspected', 'orders',
    (case p_kind
       when 'document' then (select d.order_id from public.documents d where d.id = p_item_id)
       when 'report' then (select u.order_id from public.report_uploads u where u.id = p_item_id)
       when 'chat' then (select u.order_id from public.chat_uploads u where u.id = p_item_id)
     end),
    jsonb_build_object('kind', p_kind, 'item_id', p_item_id));
  if p_kind = 'document' then
    return query select d.storage_path, d.mime_type, d.original_filename
      from public.documents d where d.id = p_item_id;
  elsif p_kind = 'report' then
    return query select u.storage_path, u.mime_type, u.original_filename
      from public.report_uploads u where u.id = p_item_id and u.storage_path is not null;
  elsif p_kind = 'chat' then
    return query select u.storage_path, u.mime_type, u.original_filename
      from public.chat_uploads u where u.id = p_item_id and u.storage_path is not null;
  else
    raise exception 'Unknown file kind' using errcode = 'DC422';
  end if;
end;
$$;

create function private.apply_chat_scan(p_upload_id uuid, p_status public.scan_status)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_status is null or p_status = 'pending' then
    raise exception 'Give a scan result' using errcode = 'DC422';
  end if;
  update public.chat_uploads
  set scan_status = p_status, scanned_at = now(),
      status = case when p_status = 'infected' then 'rejected' else status end,
      rejection_reason = case when p_status = 'infected'
        then 'This file failed the security scan' end
  where id = p_upload_id and status in ('verified', 'used')
    and scan_status in ('pending', 'failed');
  if not found then
    raise exception 'This file has no scan outstanding' using errcode = 'DC409';
  end if;
end;
$$;

create function public.record_chat_scan(p_upload_id uuid, p_status public.scan_status)
returns void
language sql
security definer
set search_path = ''
as $$ select private.apply_chat_scan(p_upload_id, p_status) $$;

create function public.admin_record_chat_scan(p_upload_id uuid, p_clean boolean, p_note text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  note text := private.require_note(p_note);
begin
  perform private.require_admin();
  if p_clean is null then
    raise exception 'Choose the scan result' using errcode = 'DC422';
  end if;
  perform private.apply_chat_scan(
    p_upload_id, case when p_clean then 'clean' else 'infected' end::public.scan_status);
  perform private.log_decision(
    'chat.scan_recorded', 'chat_uploads', p_upload_id,
    jsonb_build_object('note', note, 'result', case when p_clean then 'clean' else 'infected' end));
end;
$$;

revoke all on function
  private.chat_seat(uuid, uuid),
  private.apply_chat_scan(uuid, public.scan_status),
  public.chat_state(uuid),
  public.chat_messages_for(uuid),
  public.register_chat_upload(uuid, text, text, bigint),
  public.record_chat_inspection(uuid, boolean, text, public.scan_status, text, text),
  public.send_chat_message(uuid, text, uuid),
  public.chat_attachment(uuid),
  public.admin_chat(uuid),
  public.admin_flagged_chats(),
  public.admin_pending_scans(),
  public.admin_scan_file(text, uuid),
  public.record_chat_scan(uuid, public.scan_status),
  public.admin_record_chat_scan(uuid, boolean, text)
  from public, anon, authenticated, service_role;

grant execute on function
  public.chat_state(uuid),
  public.chat_messages_for(uuid),
  public.register_chat_upload(uuid, text, text, bigint),
  public.send_chat_message(uuid, text, uuid),
  public.chat_attachment(uuid),
  public.admin_chat(uuid),
  public.admin_flagged_chats(),
  public.admin_pending_scans(),
  public.admin_scan_file(text, uuid),
  public.admin_record_chat_scan(uuid, boolean, text)
  to authenticated;

grant execute on function
  public.record_chat_inspection(uuid, boolean, text, public.scan_status, text, text),
  public.record_chat_scan(uuid, public.scan_status)
  to service_role;
