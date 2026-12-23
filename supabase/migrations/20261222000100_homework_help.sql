-- Homework help: a private request-and-negotiate funnel.
--
-- A buyer sends a file, notes, a deadline and what they can pay. Only
-- administrators see requests. They quote or haggle in a chat that carries
-- structured price offers. When a price is agreed the buyer pays (Binance or
-- another method) and reports it in the chat; an administrator checks the
-- payment themselves and confirms it. Nothing here is verified automatically.
--
-- Sellers have no access: every function below checks for an administrator or
-- for the buyer who owns the request.
--
-- Retention: a request with no activity for 30 days has its chat and file
-- removed. An unpaid request is removed completely. A paid request keeps only
-- its money facts (amount, method, reference, dates), because financial
-- records are never silently deleted; its audit trail also stays.

create table public.homework_requests (
  id uuid primary key default gen_random_uuid(),
  client_request_id uuid not null unique,
  buyer_id uuid not null references public.profiles (id) on delete restrict,
  notes text check (char_length(notes) <= 4000),
  due_at timestamptz not null,
  currency text not null check (currency in ('KES', 'USDT')),
  status text not null default 'open' check (status in ('open', 'agreed', 'paid', 'closed')),
  agreed_cents bigint check (agreed_cents > 0),
  awaiting_reply_from text not null default 'admin' check (awaiting_reply_from in ('admin', 'buyer')),
  payment_claimed_at timestamptz,
  paid_at timestamptz,
  paid_cents bigint check (paid_cents > 0),
  paid_method text check (char_length(paid_method) between 2 and 40),
  paid_reference text check (char_length(paid_reference) between 4 and 100),
  confirmed_by uuid references public.profiles (id) on delete restrict,
  closed_reason text check (char_length(closed_reason) <= 300),
  files_removed_at timestamptz,
  last_activity_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  constraint homework_agreed_has_price check (status not in ('agreed', 'paid') or agreed_cents is not null),
  constraint homework_paid_has_proof check (
    status <> 'paid' or (paid_at is not null and paid_cents is not null
                         and paid_method is not null and paid_reference is not null
                         and confirmed_by is not null)
  )
);
create index homework_requests_inbox_idx
  on public.homework_requests (status, awaiting_reply_from, last_activity_at desc);
create index homework_requests_buyer_idx on public.homework_requests (buyer_id, created_at desc);
create index homework_requests_retention_idx
  on public.homework_requests (last_activity_at) where files_removed_at is null;
-- A payment reference can confirm one request only, in any letter case.
create unique index homework_requests_reference_key
  on public.homework_requests (lower(paid_reference)) where paid_reference is not null;

create trigger homework_requests_protect
  before update on public.homework_requests
  for each row execute function private.protect_columns(
    'client_request_id', 'buyer_id', 'due_at', 'currency', 'created_at'
  );

create table public.homework_uploads (
  id uuid primary key default gen_random_uuid(),
  uploader_id uuid not null references public.profiles (id) on delete restrict,
  request_id uuid unique references public.homework_requests (id) on delete cascade,
  original_filename text not null check (
    char_length(original_filename) between 1 and 255
    and original_filename !~ '[/\\[:cntrl:]]'
  ),
  mime_type text not null check (mime_type in (
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'image/png', 'image/jpeg'
  )),
  size_bytes bigint not null check (size_bytes between 1 and 26214400),
  incoming_path text not null unique,
  storage_path text unique,
  sha256 text check (sha256 ~ '^[0-9a-f]{64}$'),
  scan_status public.scan_status not null default 'pending',
  scanned_at timestamptz,
  status public.upload_status not null default 'awaiting',
  rejection_reason text check (char_length(rejection_reason) <= 500),
  created_at timestamptz not null default now(),
  constraint homework_uploads_inspected check (
    status not in ('verified', 'used') or (storage_path is not null and sha256 is not null)
  ),
  constraint homework_uploads_scan_recorded check ((scan_status = 'pending') = (scanned_at is null))
);
create index homework_uploads_owner_idx on public.homework_uploads (uploader_id, created_at);

create trigger homework_uploads_protect
  before update on public.homework_uploads
  for each row execute function private.protect_columns(
    'uploader_id', 'original_filename', 'mime_type', 'size_bytes', 'incoming_path', 'created_at'
  );

create table public.homework_messages (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.homework_requests (id) on delete cascade,
  from_admin boolean not null,
  sender_id uuid references public.profiles (id) on delete set null,
  kind text not null check (kind in ('text', 'offer', 'payment', 'system')),
  body text check (char_length(btrim(body)) between 1 and 2000),
  amount_cents bigint check (amount_cents > 0),
  payment_method text check (char_length(payment_method) between 2 and 40),
  payment_reference text check (char_length(payment_reference) between 4 and 100),
  created_at timestamptz not null default now(),
  constraint homework_message_shape check (
    (kind = 'offer' and amount_cents is not null)
    or (kind = 'payment' and payment_method is not null and payment_reference is not null)
    or (kind in ('text', 'system') and body is not null)
  )
);
create index homework_messages_thread_idx on public.homework_messages (request_id, created_at, id);

create trigger homework_messages_no_update
  before update on public.homework_messages
  for each row execute function private.reject_change();

alter table public.homework_requests enable row level security;
alter table public.homework_uploads enable row level security;
alter table public.homework_messages enable row level security;
revoke all on public.homework_requests, public.homework_uploads, public.homework_messages
  from anon, authenticated, service_role;

-- Bucket for the files. Private, and the same size and type limits as the checks.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'homework', 'homework', false, 26214400,
  array['application/pdf',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'image/png', 'image/jpeg']
)
on conflict (id) do nothing;

-- ---------------------------------------------------------------------------
-- Uploads
-- ---------------------------------------------------------------------------

create function public.register_homework_upload(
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
  if p_mime_type is null or p_mime_type not in (
       'application/pdf',
       'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
       'image/png', 'image/jpeg')
     or p_size_bytes is null or p_size_bytes not between 1 and 26214400 then
    raise exception 'Attach a PDF, Word document, PNG or JPEG of 25 MB or less'
      using errcode = 'DC422';
  end if;
  if (
    select count(*) from public.homework_uploads u
    where u.uploader_id = caller and u.created_at > now() - interval '1 hour'
  ) >= 10 then
    raise exception 'Too many uploads. Try again in an hour' using errcode = 'DC429';
  end if;
  path := 'incoming/' || caller::text || '/' || new_id::text;
  insert into public.homework_uploads
    (id, uploader_id, original_filename, mime_type, size_bytes, incoming_path)
  values (new_id, caller, p_filename, p_mime_type, p_size_bytes, path);
  return query select new_id, path;
end;
$$;

create function public.record_homework_inspection(
  p_upload_id uuid, p_accepted boolean, p_sha256 text, p_scan_status public.scan_status,
  p_storage_path text default null, p_reason text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.homework_uploads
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

-- ---------------------------------------------------------------------------
-- Buyer
-- ---------------------------------------------------------------------------

-- Sends a request. The same form sent twice (same p_request_id) creates one.
create function public.buyer_create_homework(
  p_request_id uuid, p_upload_id uuid, p_notes text, p_due_at timestamptz,
  p_offer_cents bigint, p_currency text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := private.require_buyer();
  existing public.homework_requests%rowtype;
  notes_text text := nullif(btrim(coalesce(p_notes, '')), '');
  upload public.homework_uploads%rowtype;
  new_id uuid;
  who text;
begin
  perform pg_advisory_xact_lock(hashtextextended('homework:' || caller::text, 0));
  select * into existing from public.homework_requests r where r.client_request_id = p_request_id;
  if found then
    if existing.buyer_id <> caller then
      raise exception 'This form was already used' using errcode = 'DC409';
    end if;
    return existing.id;
  end if;

  if notes_text is null and p_upload_id is null then
    raise exception 'Add a file or write what you need done' using errcode = 'DC422';
  end if;
  if notes_text is not null and char_length(notes_text) > 4000 then
    raise exception 'Notes must be 4000 characters or fewer' using errcode = 'DC422';
  end if;
  if p_due_at is null or p_due_at < now() + interval '1 hour'
     or p_due_at > now() + interval '1 year' then
    raise exception 'Choose a deadline at least an hour from now' using errcode = 'DC422';
  end if;
  if p_currency is null or p_currency not in ('KES', 'USDT') then
    raise exception 'Choose KES or USDT' using errcode = 'DC422';
  end if;
  if p_offer_cents is not null and p_offer_cents not between 100 and 100000000 then
    raise exception 'Enter an amount you are willing to pay, or leave it empty for a quote'
      using errcode = 'DC422';
  end if;
  if (select count(*) from public.homework_requests r
      where r.buyer_id = caller and r.status in ('open', 'agreed')) >= 10 then
    raise exception 'You have 10 requests in progress. Finish or close one first'
      using errcode = 'DC429';
  end if;
  if (select count(*) from public.homework_requests r
      where r.buyer_id = caller and r.created_at > now() - interval '1 day') >= 10 then
    raise exception 'Too many requests today. Try again tomorrow' using errcode = 'DC429';
  end if;

  if p_upload_id is not null then
    select * into upload from public.homework_uploads u
    where u.id = p_upload_id and u.uploader_id = caller;
    if not found or upload.status <> 'verified' or upload.request_id is not null then
      raise exception 'The file is not ready. Upload it again' using errcode = 'DC409';
    end if;
  end if;

  insert into public.homework_requests (client_request_id, buyer_id, notes, due_at, currency)
  values (p_request_id, caller, notes_text, p_due_at, p_currency)
  returning id into new_id;

  if p_upload_id is not null then
    update public.homework_uploads set request_id = new_id, status = 'used' where id = p_upload_id;
  end if;
  if p_offer_cents is not null then
    insert into public.homework_messages (request_id, from_admin, sender_id, kind, amount_cents)
    values (new_id, false, caller, 'offer', p_offer_cents);
  end if;

  select p.full_name into who from public.profiles p where p.id = caller;
  perform private.notify_admins(
    'homework.new_request', 'New homework help request',
    coalesce(who, 'A buyer') || ' sent a homework request. Open Homework help to reply.',
    'homework-new:' || new_id::text);
  return new_id;
end;
$$;

create function public.buyer_homework_list()
returns table (
  id uuid, status text, due_at timestamptz, currency text, agreed_cents bigint,
  awaiting_reply_from text, last_activity_at timestamptz, created_at timestamptz,
  notes text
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
    select r.id, r.status, r.due_at, r.currency, r.agreed_cents, r.awaiting_reply_from,
           r.last_activity_at, r.created_at, left(r.notes, 160)
    from public.homework_requests r
    where r.buyer_id = caller
    order by r.last_activity_at desc
    limit 100;
end;
$$;

-- One request: the buyer's own, or any for an administrator.
create function public.homework_request(p_id uuid)
returns table (
  id uuid, buyer_id uuid, buyer_name text, status text, notes text, due_at timestamptz,
  currency text, agreed_cents bigint, awaiting_reply_from text, payment_claimed_at timestamptz,
  paid_at timestamptz, paid_cents bigint, paid_method text, paid_reference text,
  closed_reason text, file_name text, file_scan_status text, has_file boolean,
  last_activity_at timestamptz, created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  caller uuid := auth.uid();
  admin boolean := private.is_admin();
begin
  if caller is null or (not admin and private.my_role() is distinct from 'buyer') then
    raise exception 'Request not found' using errcode = 'DC404';
  end if;
  return query
    select r.id, r.buyer_id, p.full_name, r.status, r.notes, r.due_at, r.currency,
           r.agreed_cents, r.awaiting_reply_from, r.payment_claimed_at, r.paid_at,
           r.paid_cents, r.paid_method, r.paid_reference, r.closed_reason,
           u.original_filename, u.scan_status::text, u.storage_path is not null,
           r.last_activity_at, r.created_at
    from public.homework_requests r
    join public.profiles p on p.id = r.buyer_id
    left join public.homework_uploads u on u.request_id = r.id
    where r.id = p_id and (admin or r.buyer_id = caller);
end;
$$;

create function public.homework_thread(p_id uuid)
returns table (
  id uuid, from_admin boolean, kind text, body text, amount_cents bigint,
  payment_method text, payment_reference text, created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  caller uuid := auth.uid();
  admin boolean := private.is_admin();
begin
  if caller is null or (not admin and private.my_role() is distinct from 'buyer') then
    raise exception 'Request not found' using errcode = 'DC404';
  end if;
  return query
    select m.id, m.from_admin, m.kind, m.body, m.amount_cents, m.payment_method,
           m.payment_reference, m.created_at
    from public.homework_messages m
    join public.homework_requests r on r.id = m.request_id
    where m.request_id = p_id and (admin or r.buyer_id = caller)
    order by m.created_at, m.id
    limit 500;
end;
$$;

-- Shared by both sides. Locks the request, checks who is asking and that the
-- conversation is still open for the action.
create function private.homework_lock(p_id uuid, p_as_admin boolean, p_allowed text[])
returns public.homework_requests
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.homework_requests%rowtype;
  caller uuid;
begin
  if p_as_admin then
    caller := private.require_admin();
    select * into r from public.homework_requests where id = p_id for update;
  else
    caller := private.require_buyer();
    select * into r from public.homework_requests where id = p_id and buyer_id = caller for update;
  end if;
  if not found then
    raise exception 'Request not found' using errcode = 'DC404';
  end if;
  if not (r.status = any (p_allowed)) then
    raise exception 'This request is %. That is not possible now', r.status using errcode = 'DC409';
  end if;
  return r;
end;
$$;

create function private.homework_touch(p_id uuid, p_waiting_on text)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.homework_requests
     set last_activity_at = now(), awaiting_reply_from = p_waiting_on
   where id = p_id;
$$;

-- Tells the other side, at most once every five minutes per request.
create function private.homework_ping(p_r public.homework_requests, p_from_admin boolean, p_what text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  window_key text := p_r.id::text || ':' || (extract(epoch from now())::bigint / 300)::text;
begin
  if p_from_admin then
    perform private.notify(
      p_r.buyer_id, 'homework.reply', 'Reply on your homework request',
      p_what || ' Open Homework help to see it.', 'homework-reply:' || window_key);
  else
    perform private.notify_admins(
      'homework.message', 'Homework request update',
      p_what || ' Open Homework help to reply.', 'homework-msg:' || window_key);
  end if;
end;
$$;

create function private.homework_say(
  p_r public.homework_requests, p_from_admin boolean, p_kind text, p_body text,
  p_amount bigint default null, p_method text default null, p_reference text default null
)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.homework_messages
    (request_id, from_admin, sender_id, kind, body, amount_cents, payment_method, payment_reference)
  values (p_r.id, p_from_admin, auth.uid(), p_kind, p_body, p_amount, p_method, p_reference);
$$;

create function private.homework_text(p_body text)
returns text
language plpgsql
immutable
as $$
declare
  t text := btrim(coalesce(p_body, ''));
begin
  if char_length(t) < 1 or char_length(t) > 2000 then
    raise exception 'Write a message of up to 2000 characters' using errcode = 'DC422';
  end if;
  return t;
end;
$$;

create function private.homework_amount(p_cents bigint)
returns bigint
language plpgsql
immutable
as $$
begin
  if p_cents is null or p_cents not between 100 and 100000000 then
    raise exception 'Enter a valid amount' using errcode = 'DC422';
  end if;
  return p_cents;
end;
$$;

create function private.hw_send(p_id uuid, p_as_admin boolean, p_body text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.homework_requests := private.homework_lock(p_id, p_as_admin, array['open', 'agreed', 'paid']);
  t text := private.homework_text(p_body);
begin
  perform private.homework_say(r, p_as_admin, 'text', t);
  perform private.homework_touch(r.id, case when p_as_admin then 'buyer' else 'admin' end);
  perform private.homework_ping(r, p_as_admin, 'There is a new message.');
end;
$$;

-- A price on the table. Either side can name one while the request is open.
create function private.hw_offer(p_id uuid, p_as_admin boolean, p_amount_cents bigint)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.homework_requests := private.homework_lock(p_id, p_as_admin, array['open']);
  amount bigint := private.homework_amount(p_amount_cents);
begin
  perform private.homework_say(r, p_as_admin, 'offer', null, amount);
  perform private.homework_touch(r.id, case when p_as_admin then 'buyer' else 'admin' end);
  perform private.homework_ping(r, p_as_admin, 'There is a new price offer.');
end;
$$;

-- Accepts the other side's latest offer. That fixes the price.
create function private.hw_accept(p_id uuid, p_as_admin boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.homework_requests := private.homework_lock(p_id, p_as_admin, array['open']);
  latest public.homework_messages%rowtype;
begin
  select * into latest from public.homework_messages m
  where m.request_id = r.id and m.kind = 'offer'
  order by m.created_at desc, m.id desc limit 1;
  if not found then
    raise exception 'There is no price to accept yet' using errcode = 'DC409';
  end if;
  if latest.from_admin = p_as_admin then
    raise exception 'Wait for the other side to answer your offer' using errcode = 'DC409';
  end if;
  update public.homework_requests
     set status = 'agreed', agreed_cents = latest.amount_cents
   where id = r.id;
  perform private.homework_say(
    r, p_as_admin, 'system',
    'Price agreed: ' || to_char(latest.amount_cents / 100.0, 'FM999,999,990.00') || ' ' || r.currency
      || '. The client can now pay and report the payment here.');
  perform private.homework_touch(r.id, case when p_as_admin then 'buyer' else 'admin' end);
  perform private.homework_ping(r, p_as_admin, 'The price was agreed.');
end;
$$;

-- The buyer says they paid. This proves nothing; an administrator checks.
create function public.buyer_homework_pay(p_id uuid, p_method text, p_reference text, p_note text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.homework_requests := private.homework_lock(p_id, false, array['agreed']);
  method text := btrim(coalesce(p_method, ''));
  reference text := btrim(coalesce(p_reference, ''));
  note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if char_length(method) not between 2 and 40 then
    raise exception 'Say how you paid, for example Binance Pay' using errcode = 'DC422';
  end if;
  if char_length(reference) not between 4 and 100 or reference ~ '\s' then
    raise exception 'Enter the transaction or order ID, without spaces' using errcode = 'DC422';
  end if;
  if note is not null and char_length(note) > 500 then
    raise exception 'Keep the note to 500 characters' using errcode = 'DC422';
  end if;
  if exists (select 1 from public.homework_requests o
             where lower(o.paid_reference) = lower(reference)) then
    raise exception 'That transaction ID was already used' using errcode = 'DC409';
  end if;
  insert into public.homework_messages
    (request_id, from_admin, sender_id, kind, body, payment_method, payment_reference)
  values (r.id, false, auth.uid(), 'payment', note, method, reference);
  update public.homework_requests set payment_claimed_at = now() where id = r.id;
  perform private.homework_touch(r.id, 'admin');
  perform private.notify_admins(
    'homework.payment_claimed', 'Homework payment to check',
    'A client says they paid by ' || method || '. Check it, then confirm in Homework help.',
    'homework-pay:' || r.id::text);
end;
$$;

-- The administrator has checked the money arrived. Recorded once, with proof.
create function public.admin_homework_confirm_payment(
  p_id uuid, p_method text, p_reference text, p_note text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.homework_requests := private.homework_lock(p_id, true, array['agreed']);
  admin_id uuid := auth.uid();
  method text := btrim(coalesce(p_method, ''));
  reference text := btrim(coalesce(p_reference, ''));
begin
  if char_length(method) not between 2 and 40 then
    raise exception 'Enter the payment method' using errcode = 'DC422';
  end if;
  if char_length(reference) not between 4 and 100 or reference ~ '\s' then
    raise exception 'Enter the transaction ID you checked, without spaces' using errcode = 'DC422';
  end if;
  begin
    update public.homework_requests
       set status = 'paid', paid_at = now(), paid_cents = agreed_cents,
           paid_method = method, paid_reference = reference, confirmed_by = admin_id
     where id = r.id;
  exception when unique_violation then
    raise exception 'That transaction ID already confirmed another request' using errcode = 'DC409';
  end;
  insert into public.audit_logs (actor_id, action, entity_type, entity_id, metadata)
  values (admin_id, 'homework.payment_confirmed', 'homework_request', r.id::text,
          jsonb_build_object('amount_cents', r.agreed_cents, 'currency', r.currency,
                             'method', method, 'reference', reference,
                             'buyer_id', r.buyer_id));
  perform private.homework_say(
    r, true, 'system',
    'Payment confirmed. Thank you. We will carry on with your homework.'
      || coalesce(' ' || nullif(btrim(p_note), ''), ''));
  perform private.homework_touch(r.id, 'buyer');
  perform private.homework_ping(r, true, 'Your payment was confirmed.');
end;
$$;

create function private.hw_close(p_id uuid, p_as_admin boolean, p_reason text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.homework_requests := private.homework_lock(p_id, p_as_admin, array['open', 'agreed']);
  why text := left(nullif(btrim(coalesce(p_reason, '')), ''), 300);
begin
  update public.homework_requests
     set status = 'closed', closed_reason = coalesce(why, case when p_as_admin then 'Closed by the team' else 'Cancelled by the client' end),
         awaiting_reply_from = 'admin'
   where id = r.id;
  perform private.homework_say(
    r, p_as_admin, 'system',
    case when p_as_admin then 'The team closed this request.' else 'The client cancelled this request.' end
      || coalesce(' ' || why, ''));
  perform private.homework_touch(r.id, case when p_as_admin then 'buyer' else 'admin' end);
  if p_as_admin then perform private.homework_ping(r, true, 'Your request was closed.'); end if;
end;
$$;

-- The two sides call these. Each one fixes who is acting, so a buyer can never
-- act as an administrator by passing a flag.
create function public.buyer_homework_send(p_id uuid, p_body text)
returns void language sql security definer set search_path = ''
as $$ select private.hw_send(p_id, false, p_body); $$;
create function public.admin_homework_send(p_id uuid, p_body text)
returns void language sql security definer set search_path = ''
as $$ select private.hw_send(p_id, true, p_body); $$;
create function public.buyer_homework_offer(p_id uuid, p_amount_cents bigint)
returns void language sql security definer set search_path = ''
as $$ select private.hw_offer(p_id, false, p_amount_cents); $$;
create function public.admin_homework_offer(p_id uuid, p_amount_cents bigint)
returns void language sql security definer set search_path = ''
as $$ select private.hw_offer(p_id, true, p_amount_cents); $$;
create function public.buyer_homework_accept(p_id uuid)
returns void language sql security definer set search_path = ''
as $$ select private.hw_accept(p_id, false); $$;
create function public.admin_homework_accept(p_id uuid)
returns void language sql security definer set search_path = ''
as $$ select private.hw_accept(p_id, true); $$;
create function public.buyer_homework_close(p_id uuid)
returns void language sql security definer set search_path = ''
as $$ select private.hw_close(p_id, false, null); $$;
create function public.admin_homework_close(p_id uuid, p_reason text default null)
returns void language sql security definer set search_path = ''
as $$ select private.hw_close(p_id, true, p_reason); $$;

-- ---------------------------------------------------------------------------
-- Administrator
-- ---------------------------------------------------------------------------

create function public.admin_homework_list(p_status text default null)
returns table (
  id uuid, buyer_name text, status text, due_at timestamptz, currency text,
  agreed_cents bigint, latest_offer_cents bigint, awaiting_reply_from text,
  last_activity_at timestamptz, notes text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_admin();
  return query
    select r.id, p.full_name, r.status, r.due_at, r.currency, r.agreed_cents,
           (select m.amount_cents from public.homework_messages m
             where m.request_id = r.id and m.kind = 'offer'
             order by m.created_at desc, m.id desc limit 1),
           r.awaiting_reply_from, r.last_activity_at, left(r.notes, 160)
    from public.homework_requests r
    join public.profiles p on p.id = r.buyer_id
    where p_status is null or r.status = p_status
    order by (r.status in ('open', 'agreed')) desc,
             (r.awaiting_reply_from = 'admin') desc, r.last_activity_at desc
    limit 200;
end;
$$;

-- The stored path, for a short-lived download link. Administrators only.
create function public.admin_homework_file(p_id uuid)
returns table (storage_path text, original_filename text, scan_status text)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_admin();
  return query
    select u.storage_path, u.original_filename, u.scan_status::text
    from public.homework_uploads u
    where u.request_id = p_id and u.storage_path is not null;
end;
$$;

-- ---------------------------------------------------------------------------
-- Retention: 30 days without activity
-- ---------------------------------------------------------------------------

-- What the scheduler should clear: stored files first, then rows.
create function public.homework_expired(p_limit integer default 50)
returns table (kind text, id uuid, storage_path text, incoming_path text)
language sql
stable
security definer
set search_path = ''
as $$
  (select 'request'::text, r.id, u.storage_path, u.incoming_path
     from public.homework_requests r
     left join public.homework_uploads u on u.request_id = r.id
    where r.files_removed_at is null and r.last_activity_at < now() - interval '30 days'
    order by r.last_activity_at
    limit greatest(p_limit, 1))
  union all
  -- Files sent but never attached to a request, left for a day.
  (select 'upload'::text, u.id, u.storage_path, u.incoming_path
     from public.homework_uploads u
    where u.request_id is null and u.created_at < now() - interval '1 day'
    order by u.created_at
    limit greatest(p_limit, 1));
$$;

create function public.record_homework_removed(p_kind text, p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.homework_requests%rowtype;
begin
  if p_kind = 'upload' then
    delete from public.homework_uploads where id = p_id and request_id is null;
    return;
  end if;
  select * into r from public.homework_requests where id = p_id for update;
  if not found then return; end if;
  if r.status = 'paid' then
    -- Money facts stay. The chat, notes and file are gone.
    delete from public.homework_messages where request_id = r.id;
    delete from public.homework_uploads where request_id = r.id;
    update public.homework_requests set notes = null, files_removed_at = now() where id = r.id;
  else
    delete from public.homework_requests where id = r.id;
  end if;
end;
$$;

revoke all on function
  public.register_homework_upload(text, text, bigint),
  public.record_homework_inspection(uuid, boolean, text, public.scan_status, text, text),
  public.buyer_create_homework(uuid, uuid, text, timestamptz, bigint, text),
  public.buyer_homework_list(), public.homework_request(uuid), public.homework_thread(uuid),
  public.buyer_homework_send(uuid, text), public.admin_homework_send(uuid, text),
  public.buyer_homework_offer(uuid, bigint), public.admin_homework_offer(uuid, bigint),
  public.buyer_homework_accept(uuid), public.admin_homework_accept(uuid),
  public.buyer_homework_close(uuid), public.admin_homework_close(uuid, text),
  public.buyer_homework_pay(uuid, text, text, text),
  public.admin_homework_confirm_payment(uuid, text, text, text),
  public.admin_homework_list(text), public.admin_homework_file(uuid),
  public.homework_expired(integer), public.record_homework_removed(text, uuid),
  private.homework_lock(uuid, boolean, text[]), private.homework_touch(uuid, text),
  private.homework_ping(public.homework_requests, boolean, text),
  private.homework_say(public.homework_requests, boolean, text, text, bigint, text, text),
  private.homework_text(text), private.homework_amount(bigint),
  private.hw_send(uuid, boolean, text), private.hw_offer(uuid, boolean, bigint),
  private.hw_accept(uuid, boolean), private.hw_close(uuid, boolean, text)
  from public, anon, authenticated, service_role;

grant execute on function
  public.register_homework_upload(text, text, bigint),
  public.buyer_create_homework(uuid, uuid, text, timestamptz, bigint, text),
  public.buyer_homework_list(), public.homework_request(uuid), public.homework_thread(uuid),
  public.buyer_homework_send(uuid, text), public.admin_homework_send(uuid, text),
  public.buyer_homework_offer(uuid, bigint), public.admin_homework_offer(uuid, bigint),
  public.buyer_homework_accept(uuid), public.admin_homework_accept(uuid),
  public.buyer_homework_close(uuid), public.admin_homework_close(uuid, text),
  public.buyer_homework_pay(uuid, text, text, text),
  public.admin_homework_confirm_payment(uuid, text, text, text),
  public.admin_homework_list(text), public.admin_homework_file(uuid)
  to authenticated;
grant execute on function
  public.record_homework_inspection(uuid, boolean, text, public.scan_status, text, text),
  public.homework_expired(integer), public.record_homework_removed(text, uuid)
  to service_role;
