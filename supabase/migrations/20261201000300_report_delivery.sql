-- Report submission, delivery, order completion and checker earnings.
--
-- Lock order: the checker's seller_profiles row, the order, the claim, then
-- money. Keep it in new code.

create function private.problem_minutes()
returns integer language sql immutable set search_path = '' as $$ select 30 $$;

create function private.response_minutes()
returns integer language sql immutable set search_path = '' as $$ select 30 $$;

alter table public.orders
  -- When the checker handed in every report. Until the files pass scanning the
  -- order stays assigned, but the checker is no longer late.
  add column reports_submitted_at timestamptz,
  -- Until when the buyer may report a problem.
  add column review_ends_at timestamptz;

update public.orders
set review_ends_at = delivered_at + make_interval(mins => private.problem_minutes())
where delivered_at is not null;

create index orders_review_idx on public.orders (review_ends_at) where status = 'delivered';

-- ---------------------------------------------------------------------------
-- Files a checker has uploaded. They become reports only when the whole set has
-- been submitted and has passed scanning, so a buyer never sees part of one.
-- ---------------------------------------------------------------------------

create table public.report_uploads (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders (id) on delete restrict,
  seller_id uuid not null references public.profiles (id) on delete restrict,
  kind public.report_kind not null,
  original_filename text not null check (
    char_length(original_filename) between 1 and 255
    and original_filename !~ '[/\\[:cntrl:]]'
  ),
  mime_type text not null,
  size_bytes bigint not null,
  incoming_path text not null unique,
  storage_path text unique,
  sha256 text check (sha256 ~ '^[0-9a-f]{64}$'),
  scan_status public.scan_status not null default 'pending',
  scanned_at timestamptz,
  status public.upload_status not null default 'awaiting',
  rejection_reason text check (char_length(rejection_reason) <= 500),
  submitted_at timestamptz,
  report_id uuid unique references public.reports (id) on delete restrict,
  created_at timestamptz not null default now(),
  constraint report_uploads_type check (
    case
      when kind = 'screenshot'
        then mime_type in ('image/png', 'image/jpeg') and size_bytes between 1 and 10485760
      else mime_type = 'application/pdf' and size_bytes between 1 and 26214400
    end
  ),
  constraint report_uploads_inspected check (
    status not in ('verified', 'used') or (storage_path is not null and sha256 is not null)
  ),
  constraint report_uploads_used check ((status = 'used') = (report_id is not null)),
  constraint report_uploads_submitted check (
    submitted_at is null or status in ('verified', 'used')
  ),
  constraint report_uploads_scan_recorded check (
    (scan_status = 'pending') = (scanned_at is null)
  )
);

create index report_uploads_order_idx on public.report_uploads (order_id, seller_id);
create index report_uploads_waiting_idx on public.report_uploads (submitted_at)
  where submitted_at is not null and status = 'verified';
create index report_uploads_hash_idx on public.report_uploads (sha256);
create index reports_hash_idx on public.reports (sha256);

create trigger report_uploads_protect
  before update on public.report_uploads
  for each row execute function private.protect_columns(
    'order_id', 'seller_id', 'kind', 'original_filename', 'mime_type', 'size_bytes',
    'incoming_path', 'created_at'
  );
create trigger report_uploads_no_delete
  before delete on public.report_uploads
  for each row execute function private.reject_change();

alter table public.report_uploads enable row level security;
revoke all on public.report_uploads from anon, authenticated, service_role;
grant select on public.report_uploads to authenticated, service_role;
grant insert, update on public.report_uploads to service_role;
create policy report_uploads_read on public.report_uploads for select to authenticated
  using ((select private.is_admin()));

-- Buyers and checkers read reports through functions: a row carries the
-- checker's id and the name they gave the file.
drop policy reports_read on public.reports;
create policy reports_read on public.reports for select to authenticated
  using ((select private.is_admin()));

create function private.required_reports(p_order_id uuid)
returns public.report_kind[]
language sql
stable
security definer
set search_path = ''
as $$
  select array_agg(required.kind order by required.kind)
  from (
    select unnest(s.required_report_kinds) as kind
    from public.orders o
    join public.service_types s on s.id = o.service_type_id
    where o.id = p_order_id
    union
    select 'screenshot'::public.report_kind from public.orders o
    where o.id = p_order_id and o.requires_screenshot
  ) as required
$$;

create function private.report_label(p_kind public.report_kind)
returns text
language sql
immutable
set search_path = ''
as $$
  select case p_kind
    when 'ai_report' then 'AI report'
    when 'similarity_report' then 'plagiarism report'
    else 'screenshot'
  end
$$;

-- Whether the checker may hand in files now: 'initial' before the upload time,
-- or 'correction' while a buyer's problem awaits their answer.
create function private.report_mode(p_order_id uuid, p_seller_id uuid)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  target public.orders%rowtype;
begin
  select * into target from public.orders o where o.id = p_order_id;
  if not found or target.assigned_seller_id is distinct from p_seller_id then
    raise exception 'This job is not yours' using errcode = 'DC404';
  end if;
  if target.status = 'assigned' then
    if target.reports_submitted_at is not null then
      raise exception 'Your reports are submitted and waiting for the security check'
        using errcode = 'DC409';
    end if;
    if target.upload_due_at <= now() or target.buyer_deadline_at <= now() then
      raise exception 'The upload time has passed' using errcode = 'DC409';
    end if;
    return 'initial';
  end if;
  if target.status = 'delivered' and exists (
    select 1 from public.claims c
    where c.order_id = p_order_id and c.seller_id = p_seller_id
      and private.is_report_claim(c.category) and c.status = 'open'
      and c.seller_action is null and c.seller_response_due_at > now()
  ) then
    return 'correction';
  end if;
  raise exception 'This job is not accepting reports' using errcode = 'DC409';
end;
$$;

create function public.register_report_upload(
  p_order_id uuid, p_kind public.report_kind, p_filename text, p_mime_type text,
  p_size_bytes bigint
)
returns table (upload_id uuid, incoming_path text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := private.require_active_seller();
  new_id uuid := gen_random_uuid();
  path text;
begin
  perform 1 from public.seller_profiles s where s.user_id = caller for update;
  perform private.require_active_seller();
  perform 1 from public.orders o where o.id = p_order_id for share;
  perform private.report_mode(p_order_id, caller);
  if p_kind is null or not p_kind = any (private.required_reports(p_order_id)) then
    raise exception 'This order does not ask for that file' using errcode = 'DC422';
  end if;
  if p_kind = 'screenshot' then
    if p_mime_type not in ('image/png', 'image/jpeg')
       or p_size_bytes is null or p_size_bytes not between 1 and 10485760 then
      raise exception 'A screenshot must be a PNG or JPEG of 10 MB or less'
        using errcode = 'DC422';
    end if;
  elsif p_mime_type is distinct from 'application/pdf'
        or p_size_bytes is null or p_size_bytes not between 1 and 26214400 then
    raise exception 'A report must be a PDF of 25 MB or less' using errcode = 'DC422';
  end if;
  if (
    select count(*) from public.report_uploads u
    where u.seller_id = caller and u.created_at > now() - interval '1 hour'
  ) >= 40 then
    raise exception 'Too many uploads. Try again in an hour' using errcode = 'DC429';
  end if;

  path := 'incoming/' || caller::text || '/' || new_id::text;
  insert into public.report_uploads
    (id, order_id, seller_id, kind, original_filename, mime_type, size_bytes, incoming_path)
  values (new_id, p_order_id, caller, p_kind, p_filename, p_mime_type, p_size_bytes, path);
  return query select new_id, path;
end;
$$;

-- What the server found in the stored bytes.
create function public.record_report_inspection(
  p_upload_id uuid,
  p_accepted boolean,
  p_sha256 text,
  p_scan_status public.scan_status,
  p_storage_path text default null,
  p_reason text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.report_uploads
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

-- Turns a submitted set into the buyer's reports once every file is clean.
-- The caller holds the checker lock and the order lock. Returns 'delivered',
-- 'corrected', 'awaiting_scan' or 'nothing'.
create function private.try_deliver(p_order_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  target public.orders%rowtype;
  claim public.claims%rowtype;
  item public.report_uploads%rowtype;
  next_version integer;
  new_report uuid;
  ends timestamptz;
  reference text;
begin
  select * into target from public.orders o where o.id = p_order_id for update;
  if target.status = 'assigned' then
    -- Past the buyer's deadline the order is cancelled, not delivered.
    if target.reports_submitted_at is null or target.buyer_deadline_at <= now() then
      return 'nothing';
    end if;
  elsif target.status = 'delivered' then
    select * into claim from public.claims c
    where c.order_id = p_order_id and c.status = 'open'
      and c.seller_action = 'corrected' and private.is_report_claim(c.category)
    for update;
    if not found then
      return 'nothing';
    end if;
  else
    return 'nothing';
  end if;
  if not private.is_active_seller(target.assigned_seller_id) then
    return 'nothing';
  end if;
  if not exists (
    select 1 from public.report_uploads u
    where u.order_id = p_order_id and u.seller_id = target.assigned_seller_id
      and u.status = 'verified' and u.submitted_at is not null
  ) then
    return 'nothing';
  end if;
  if exists (
    select 1 from public.report_uploads u
    where u.order_id = p_order_id and u.seller_id = target.assigned_seller_id
      and u.status = 'verified' and u.submitted_at is not null
      and u.scan_status <> 'clean'
  ) then
    return 'awaiting_scan';
  end if;

  for item in
    select * from public.report_uploads u
    where u.order_id = p_order_id and u.seller_id = target.assigned_seller_id
      and u.status = 'verified' and u.submitted_at is not null
    order by u.kind
    for update
  loop
    update public.reports set superseded_at = now()
    where order_id = p_order_id and kind = item.kind and superseded_at is null;
    select coalesce(max(r.version), 0) + 1 into next_version
    from public.reports r where r.order_id = p_order_id and r.kind = item.kind;
    insert into public.reports
      (order_id, seller_id, kind, version, storage_path, original_filename, mime_type,
       size_bytes, sha256, scan_status, scanned_at)
    values
      (p_order_id, item.seller_id, item.kind, next_version, item.storage_path,
       item.original_filename, item.mime_type, item.size_bytes, item.sha256,
       item.scan_status, item.scanned_at)
    returning id into new_report;
    update public.report_uploads set status = 'used', report_id = new_report
    where id = item.id;
  end loop;

  reference := 'DC-' || target.order_number;
  ends := now() + make_interval(mins => private.problem_minutes());

  if target.status = 'assigned' then
    perform set_config('app.status_reason', 'Reports delivered', true);
    update public.orders
    set status = 'delivered', delivered_at = now(), review_ends_at = ends
    where id = p_order_id;
    perform private.notify(
      target.buyer_id, 'order.delivered', 'Your reports for ' || reference || ' are ready',
      'Download them from the order. Report any problem by ' || private.local_time(ends) || '.',
      'order-delivered:' || p_order_id);
    perform private.queue_outbound(
      target.buyer_id, 'email', 'order.delivered',
      'Your reports for ' || reference || ' are ready',
      'Sign in to download them. You have ' || private.problem_minutes()
        || ' minutes from delivery (until ' || private.local_time(ends)
        || ') to report a problem.',
      'order-delivered-email:' || p_order_id);
    perform private.notify(
      target.assigned_seller_id, 'job.delivered', 'Reports delivered for ' || reference,
      'Your earning is recorded if no problem is reported by ' || private.local_time(ends) || '.',
      'job-delivered:' || p_order_id);
    return 'delivered';
  end if;

  update public.orders set review_ends_at = ends where id = p_order_id;
  update public.claims set status = 'corrected' where id = claim.id;
  perform private.claim_event(claim.id, 'system', 'Corrected reports delivered');
  perform private.notify(
    target.buyer_id, 'claim.corrected', 'Corrected reports for ' || reference,
    'Check them by ' || private.local_time(ends)
      || '. If you do not report that the problem remains, the order completes.',
    'claim-corrected:' || new_report);
  perform private.queue_outbound(
    target.buyer_id, 'email', 'claim.corrected', 'Corrected reports for ' || reference,
    'Sign in to check them. You have until ' || private.local_time(ends)
      || ' to say if the problem remains.',
    'claim-corrected-email:' || new_report);
  return 'corrected';
end;
$$;

-- The checker hands in their files. Every required file must be present, each
-- different, and none reused from another order. Returns 'delivered',
-- 'corrected', 'awaiting_scan' or 'reused_file'.
create function public.submit_reports(p_order_id uuid, p_note text default null)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := private.require_active_seller();
  target public.orders%rowtype;
  mode text;
  required public.report_kind[];
  chosen uuid[];
  missing text;
  note text := nullif(btrim(coalesce(p_note, '')), '');
  claim_id uuid;
  problem text;
  outcome text;
begin
  perform 1 from public.seller_profiles s where s.user_id = caller for update;
  perform private.require_active_seller();
  select * into target from public.orders o where o.id = p_order_id for update;
  mode := private.report_mode(p_order_id, caller);
  required := private.required_reports(p_order_id);

  -- The newest usable upload of each required kind.
  select coalesce(array_agg(latest.id), '{}') into chosen
  from (
    select distinct on (u.kind) u.id
    from public.report_uploads u
    where u.order_id = p_order_id and u.seller_id = caller and u.kind = any (required)
      and u.status = 'verified' and u.submitted_at is null and u.scan_status <> 'infected'
    order by u.kind, u.created_at desc, u.id desc
  ) latest;

  if mode = 'initial' then
    select string_agg(private.report_label(k), ', ' order by k) into missing
    from unnest(required) k
    where not exists (
      select 1 from public.report_uploads u where u.id = any (chosen) and u.kind = k);
    if missing is not null then
      raise exception 'Add every required file first. Missing: %', missing
        using errcode = 'DC422';
    end if;
  elsif cardinality(chosen) = 0 then
    raise exception 'Upload at least one corrected file first' using errcode = 'DC422';
  end if;

  -- The set as the buyer would receive it.
  if exists (
    select 1
    from (
      select coalesce(u.sha256, r.sha256) as sha256
      from unnest(required) k
      left join public.report_uploads u on u.id = any (chosen) and u.kind = k
      left join public.reports r
        on r.order_id = p_order_id and r.kind = k and r.superseded_at is null
    ) final
    group by final.sha256 having count(*) > 1
  ) then
    raise exception 'Each report must be a different file' using errcode = 'DC422';
  end if;
  if exists (
    select 1 from public.report_uploads u
    join public.documents d on d.order_id = u.order_id and d.sha256 = u.sha256
    where u.id = any (chosen)
  ) then
    raise exception 'One file is the buyer''s own document, not a report'
      using errcode = 'DC422';
  end if;
  if exists (
    select 1 from public.report_uploads u
    join public.reports r
      on r.order_id = u.order_id and r.kind = u.kind and r.sha256 = u.sha256
      and r.superseded_at is null
    where u.id = any (chosen)
  ) then
    raise exception 'A corrected file is the same as the one already delivered'
      using errcode = 'DC422';
  end if;
  if exists (
    select 1 from public.report_uploads u
    where u.id = any (chosen) and (
      exists (select 1 from public.reports r
              where r.sha256 = u.sha256 and r.order_id <> p_order_id)
      or exists (select 1 from public.report_uploads o
                 where o.sha256 = u.sha256 and o.order_id <> p_order_id
                   and o.submitted_at is not null))
  ) then
    -- Returned rather than raised, so that the attempt is recorded.
    perform private.log_decision(
      'report.reused_file_refused', 'orders', p_order_id,
      jsonb_build_object('seller_id', caller));
    perform private.notify_admins(
      'report.reused', 'A reused report file was refused on DC-' || target.order_number,
      'The checker submitted a file already submitted for another order.',
      'report-reused:' || p_order_id);
    return 'reused_file';
  end if;

  if note is not null then
    if char_length(note) > 1000 then
      raise exception 'Use 1000 characters or fewer' using errcode = 'DC422';
    end if;
    problem := private.contact_problem(note);
    if problem is not null then
      raise exception 'Remove % from your note', problem using errcode = 'DC422';
    end if;
  end if;

  update public.report_uploads set submitted_at = now() where id = any (chosen);
  -- Older uploads must not slip into a later submission.
  update public.report_uploads
  set status = 'rejected', rejection_reason = 'Replaced by a later upload'
  where order_id = p_order_id and seller_id = caller
    and status = 'verified' and submitted_at is null;

  if mode = 'initial' then
    update public.orders set reports_submitted_at = now() where id = p_order_id;
  else
    update public.claims
    set seller_action = 'corrected', seller_responded_at = now(), seller_response = note
    where order_id = p_order_id and seller_id = caller and status = 'open'
      and private.is_report_claim(category)
    returning id into claim_id;
    perform private.claim_event(claim_id, 'seller', 'Sent corrected reports', note);
  end if;

  outcome := private.try_deliver(p_order_id);
  if outcome = 'awaiting_scan' then
    perform private.notify_admins(
      'report.scan_needed', 'Reports for DC-' || target.order_number || ' need a security scan',
      'They reach the buyer once every file passes. Open Scans.',
      'report-scan:' || p_order_id || ':' || array_to_string(chosen, ',', ''));
  end if;
  return outcome;
end;
$$;

-- Records a scan result for an uploaded report, then delivers if that completes
-- the set. A failed file reopens the submission.
create function private.apply_report_scan(p_upload_id uuid, p_status public.scan_status)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  upload public.report_uploads%rowtype;
  target public.orders%rowtype;
begin
  select * into upload from public.report_uploads u where u.id = p_upload_id;
  if not found then
    raise exception 'Upload not found' using errcode = 'DC404';
  end if;
  perform 1 from public.seller_profiles s where s.user_id = upload.seller_id for update;
  select * into target from public.orders o where o.id = upload.order_id for update;
  select * into upload from public.report_uploads u where u.id = p_upload_id for update;
  if upload.status <> 'verified' or upload.scan_status not in ('pending', 'failed') then
    raise exception 'This file has no scan outstanding' using errcode = 'DC409';
  end if;

  if p_status = 'infected' then
    update public.report_uploads
    set scan_status = 'infected', scanned_at = now(), status = 'rejected',
        submitted_at = null, rejection_reason = 'This file failed the security scan'
    where id = upload.id;
    if upload.submitted_at is not null
       and target.assigned_seller_id = upload.seller_id then
      -- The rest of the set goes back to the checker.
      update public.report_uploads set submitted_at = null
      where order_id = upload.order_id and seller_id = upload.seller_id
        and status = 'verified' and submitted_at is not null;
      if target.status = 'assigned' then
        update public.orders set reports_submitted_at = null where id = target.id;
      elsif target.status = 'delivered' then
        update public.claims set seller_action = null, seller_responded_at = null
        where order_id = target.id and seller_id = upload.seller_id and status = 'open'
          and seller_action = 'corrected';
      end if;
      perform private.notify(
        upload.seller_id, 'report.infected',
        'A file for DC-' || target.order_number || ' failed the security scan',
        'Upload a clean ' || private.report_label(upload.kind)
          || ' and submit again before your time runs out.',
        'report-infected:' || upload.id);
    end if;
    return 'rejected';
  end if;

  update public.report_uploads set scan_status = p_status, scanned_at = now()
  where id = upload.id;
  if p_status <> 'clean' then
    return 'awaiting_scan';
  end if;
  return private.try_deliver(upload.order_id);
end;
$$;

-- For a scanner that answers later.
create function public.record_report_scan(
  p_upload_id uuid, p_status public.scan_status
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_status is null or p_status = 'pending' then
    raise exception 'Give a scan result' using errcode = 'DC422';
  end if;
  return private.apply_report_scan(p_upload_id, p_status);
end;
$$;

-- The administrator's own scan, while no scanner is connected.
create function public.admin_record_report_scan(
  p_upload_id uuid, p_clean boolean, p_note text
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  admin_id uuid := private.require_admin();
  note text := private.require_note(p_note);
  outcome text;
begin
  if p_clean is null then
    raise exception 'Choose the scan result' using errcode = 'DC422';
  end if;
  outcome := private.apply_report_scan(
    p_upload_id, case when p_clean then 'clean' else 'infected' end::public.scan_status);
  perform private.log_decision(
    'report.scan_recorded', 'report_uploads', p_upload_id,
    jsonb_build_object('note', note, 'result',
                       case when p_clean then 'clean' else 'infected' end));
  return outcome;
end;
$$;

-- ---------------------------------------------------------------------------
-- Completion
-- ---------------------------------------------------------------------------

-- Completes a delivered order and records what the checker earned, whether or
-- not the buyer has paid. The caller holds the order lock and has decided that
-- nothing about the reports is still open.
create function private.complete_order(p_order_id uuid, p_reason text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  target public.orders%rowtype;
  job public.order_assignments%rowtype;
  held boolean;
  reference text;
begin
  select * into target from public.orders o where o.id = p_order_id for update;
  if target.status <> 'delivered' then
    return false;
  end if;
  perform set_config('app.status_reason', left(p_reason, 500), true);
  update public.orders set status = 'completed', completed_at = now()
  where id = p_order_id;

  reference := 'DC-' || target.order_number;
  select * into job from public.order_assignments a
  where a.order_id = p_order_id and a.released_at is null;
  if found then
    held := private.has_open_serious_claim(p_order_id);
    insert into public.seller_earnings
      (seller_id, order_id, amount_kes_cents, status, hold_reason)
    values (
      job.seller_id, p_order_id, job.agreed_rate_kes_cents,
      case when held then 'held' else 'payable' end::public.earning_status,
      case when held then 'A serious claim on this order is under review' end);
    perform private.notify(
      job.seller_id, 'job.completed', reference || ' is complete',
      private.kes_label(job.agreed_rate_kes_cents)
        || case when held then ' is recorded and held while a claim is reviewed.'
                else ' was added to your earnings.' end,
      'job-completed:' || p_order_id);
  end if;
  perform private.notify(
    target.buyer_id, 'order.completed', reference || ' is complete',
    'The time to report a problem with the reports has ended.',
    'order-completed:' || p_order_id);
  return true;
end;
$$;

-- ---------------------------------------------------------------------------
-- Deadlines now also cover submitted reports, claim answers and completion.
-- ---------------------------------------------------------------------------

create or replace function private.reopen_order(
  p_order_id uuid, p_release public.release_reason, p_reason text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  target public.orders%rowtype;
  released uuid;
begin
  update public.order_assignments
  set released_at = now(), release_reason = p_release
  where order_id = p_order_id and released_at is null
  returning id into released;

  perform set_config('app.status_reason', left(p_reason, 500), true);
  update public.orders
  set status = 'available', assigned_seller_id = null, upload_due_at = null,
      reports_submitted_at = null
  where id = p_order_id
  returning * into target;

  if target.buyer_deadline_at > now() then
    perform private.notify(
      target.buyer_id, 'order.reopened',
      'DC-' || target.order_number || ' is waiting for another checker',
      'The previous checker is no longer working on it. Your deadline is unchanged: '
        || private.local_time(target.buyer_deadline_at) || '.',
      'order-reopened:' || coalesce(released::text, p_order_id::text));
  end if;
end;
$$;

create or replace function private.release_suspended_jobs()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  job record;
begin
  for job in
    select o.id, o.upload_due_at, o.reports_submitted_at from public.orders o
    where o.assigned_seller_id = new.user_id and o.status = 'assigned'
    order by o.id
    for update
  loop
    -- A job that is already late, with nothing handed in, is recorded as missed.
    if job.upload_due_at <= now() and job.reports_submitted_at is null then
      perform private.reopen_order(job.id, 'missed_deadline', 'Upload deadline missed');
    else
      perform private.reopen_order(job.id, 'seller_suspended', 'Checker suspended');
    end if;
  end loop;
  return null;
end;
$$;

create or replace function public.admin_release_order(p_order_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  admin_id uuid := private.require_admin();
  reason text := private.require_note(p_reason);
  seller uuid;
  target public.orders%rowtype;
begin
  if char_length(reason) > 500 then
    raise exception 'Use 500 characters or fewer' using errcode = 'DC422';
  end if;
  select o.assigned_seller_id into seller from public.orders o where o.id = p_order_id;
  perform 1 from public.seller_profiles s where s.user_id = seller for update;
  select * into target from public.orders o where o.id = p_order_id for update;
  if not found then
    raise exception 'Order not found' using errcode = 'DC404';
  end if;
  if target.status <> 'assigned' or target.assigned_seller_id is distinct from seller then
    raise exception 'No checker is working on this order' using errcode = 'DC409';
  end if;
  if target.upload_due_at <= now() and target.reports_submitted_at is null then
    raise exception 'The upload time has passed, so this will be recorded as a missed deadline'
      using errcode = 'DC409';
  end if;
  perform private.reopen_order(p_order_id, 'admin_action', 'Released by the administrator');
  perform private.log_decision(
    'order.released_by_admin', 'orders', p_order_id,
    jsonb_build_object('seller_id', seller, 'note', reason));
end;
$$;

create or replace function public.due_deadlines(p_limit integer default 100)
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select due.id
  from (
    select o.id, o.upload_due_at as at from public.orders o
    where o.status = 'assigned' and o.reports_submitted_at is null
      and o.upload_due_at <= now()
    union all
    -- Handed in but never cleared for the buyer, or never booked.
    select o.id, o.buyer_deadline_at from public.orders o
    where (o.status = 'available'
           or (o.status = 'assigned' and o.reports_submitted_at is not null))
      and o.buyer_deadline_at <= now()
      -- Waits for the administrator, so that no money goes uncredited.
      and not exists (
        select 1 from public.payments p
        where p.order_id = o.id and p.status = 'pending')
    union all
    select o.id, o.review_ends_at from public.orders o
    where o.status = 'delivered' and (
      exists (
        select 1 from public.claims c
        where c.order_id = o.id and c.status = 'open' and c.seller_action is null
          and c.seller_response_due_at <= now())
      or (
        o.review_ends_at <= now() and not exists (
          select 1 from public.claims c
          where c.order_id = o.id and private.is_report_claim(c.category)
            and c.status in ('open', 'seller_responded', 'escalated')))
    )
  ) due
  order by due.at, due.id
  limit least(greatest(coalesce(p_limit, 100), 1), 500);
$$;

-- Applies whatever deadline has passed on one order. Safe to repeat. Returns
-- 'nothing', 'reopened', 'cancelled', 'missed_cancelled', 'changed', 'escalated'
-- or 'completed', with '+suspended' appended when the checker was suspended.
create or replace function public.process_order_deadline(p_order_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  seller uuid;
  target public.orders%rowtype;
  missed_due timestamptz;
  misses integer;
  waiting boolean;
  outcome text := 'nothing';
  suspended boolean := false;
  credited bigint;
  checker_name text;
  late record;
  expired_submission boolean := false;
begin
  select o.assigned_seller_id into seller from public.orders o
  where o.id = p_order_id and o.status in ('assigned', 'delivered');
  if seller is not null then
    perform 1 from public.seller_profiles s where s.user_id = seller for update;
  end if;

  select * into target from public.orders o where o.id = p_order_id for update;
  if not found then
    return 'nothing';
  end if;
  if target.status in ('assigned', 'delivered')
     and target.assigned_seller_id is distinct from seller then
    return 'changed';
  end if;

  if target.status = 'delivered' then
    for late in
      select c.id from public.claims c
      where c.order_id = p_order_id and c.status = 'open' and c.seller_action is null
        and c.seller_response_due_at <= now()
      for update
    loop
      perform private.escalate_claim(
        late.id, 'system', 'The checker did not answer in time');
      outcome := 'escalated';
    end loop;
    if target.review_ends_at <= now() then
      for late in
        update public.claims c
        set status = 'resolved', resolved_at = now(),
            resolution_note = 'The corrected reports were not contested'
        where c.order_id = p_order_id and c.status = 'corrected'
        returning c.id
      loop
        perform private.claim_event(late.id, 'system', 'Closed: correction not contested');
      end loop;
      perform private.sync_earning_hold(p_order_id);
      if not private.has_open_report_claim(p_order_id)
         and private.complete_order(p_order_id, 'No problem left open') then
        outcome := 'completed';
      end if;
    end if;
    return outcome;
  end if;

  waiting := exists (
    select 1 from public.payments p
    where p.order_id = p_order_id and p.status = 'pending');

  if target.status = 'assigned' and target.reports_submitted_at is not null then
    if target.buyer_deadline_at > now() or waiting then
      return 'nothing';
    end if;
    expired_submission := true;
    outcome := 'cancelled';
  elsif target.status = 'assigned' and target.upload_due_at <= now() then
    missed_due := target.upload_due_at;
    if target.buyer_deadline_at <= now() and not waiting then
      update public.order_assignments
      set released_at = now(), release_reason = 'missed_deadline'
      where order_id = p_order_id and released_at is null;
      outcome := 'missed_cancelled';
    else
      perform private.reopen_order(p_order_id, 'missed_deadline', 'Upload deadline missed');
      outcome := 'reopened';
    end if;
  elsif target.status = 'available' and target.buyer_deadline_at <= now()
        and not waiting then
    outcome := 'cancelled';
  else
    return 'nothing';
  end if;

  if outcome in ('cancelled', 'missed_cancelled') then
    credited := private.cancel_with_credit(
      p_order_id, 'No report was delivered before the deadline');
    perform private.notify(
      target.buyer_id, 'order.cancelled',
      'DC-' || target.order_number || ' was cancelled',
      'No report was delivered before the deadline. '
        || case when credited > 0
             then private.kes_label(credited) || ' was added to your website credit.'
             else 'Nothing is owed for it.' end,
      'order-deadline-cancelled:' || p_order_id);
    perform private.notify_admins(
      'order.cancelled', 'DC-' || target.order_number || ' was not delivered in time',
      'It was cancelled at its deadline'
        || case when credited > 0
             then ' and ' || private.kes_label(credited) || ' was credited to the buyer.'
             else '.' end,
      'order-deadline-cancelled:' || p_order_id);
    if expired_submission then
      perform private.open_system_case(
        'system_fault', null, null, 'reports-expired:' || p_order_id,
        'Reports for DC-' || target.order_number || ' were handed in on time but not cleared '
          || 'by the security check before the buyer''s deadline. The order was cancelled. '
          || 'Review the checker''s payment.');
    end if;
  end if;

  if missed_due is not null then
    misses := private.missed_on(seller, private.local_day(missed_due));
    if misses >= private.missed_deadline_limit() then
      update public.seller_profiles
      set status = 'suspended', suspended_at = now(),
          suspension_reason = 'Missed ' || misses || ' upload deadlines on '
            || to_char(private.local_day(missed_due), 'FMDD Mon YYYY') || '.'
      where user_id = seller and status = 'active';
      suspended := found;
    end if;
  end if;

  if suspended then
    select coalesce(nullif(p.full_name, ''), 'A checker') into checker_name
    from public.profiles p where p.id = seller;
    perform private.log_decision(
      'seller.suspended_automatically', 'seller_profiles', seller,
      jsonb_build_object('seller_id', seller, 'missed', misses,
                         'day', private.local_day(missed_due)));
    perform private.notify(
      seller, 'account.suspended', 'Your checker account is suspended',
      'You missed ' || misses || ' upload deadlines in one day. Contact the administrator.',
      'auto-suspended:' || seller || ':' || p_order_id);
    perform private.notify_admins(
      'seller.suspended', checker_name || ' was suspended automatically',
      'They missed ' || misses || ' upload deadlines in one day.',
      'auto-suspended:' || seller || ':' || p_order_id);
    outcome := outcome || '+suspended';
  end if;

  return outcome;
end;
$$;

-- ---------------------------------------------------------------------------
-- Reading
-- ---------------------------------------------------------------------------

-- The delivered reports of the caller's own order.
create function public.buyer_order_reports(p_order_id uuid)
returns table (
  report_id uuid,
  order_number bigint,
  kind public.report_kind,
  version integer,
  mime_type text,
  size_bytes bigint,
  delivered_at timestamptz,
  storage_path text
)
language sql
stable
security definer
set search_path = ''
as $$
  select r.id, o.order_number, r.kind, r.version, r.mime_type, r.size_bytes,
         r.created_at, r.storage_path
  from public.orders o
  join public.reports r on r.order_id = o.id and r.seller_id = o.assigned_seller_id
  where o.id = p_order_id
    and o.buyer_id = private.active_uid()
    and o.status in ('delivered', 'completed')
    and r.superseded_at is null and r.scan_status = 'clean'
  order by r.kind;
$$;

-- What the caller has uploaded and delivered for a job they hold.
create function public.seller_report_files(p_order_id uuid)
returns table (
  upload_id uuid,
  kind public.report_kind,
  filename text,
  size_bytes bigint,
  status public.upload_status,
  scan_status public.scan_status,
  rejection_reason text,
  submitted_at timestamptz,
  delivered_at timestamptz,
  version integer,
  uploaded_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select u.id, u.kind, u.original_filename, u.size_bytes, u.status, u.scan_status,
         u.rejection_reason, u.submitted_at, r.created_at, r.version, u.created_at
  from public.orders o
  join public.report_uploads u on u.order_id = o.id and u.seller_id = o.assigned_seller_id
  left join public.reports r on r.id = u.report_id and r.superseded_at is null
  where o.id = p_order_id
    and o.assigned_seller_id = auth.uid()
    and private.is_active_seller(auth.uid())
    and o.status in ('assigned', 'delivered', 'completed')
  order by u.kind, u.created_at desc, u.id desc
  limit 60;
$$;

drop function public.seller_jobs(uuid);
create function public.seller_jobs(p_order_id uuid default null)
returns table (
  assignment_id uuid,
  order_id uuid,
  order_number bigint,
  service_name text,
  required_reports text[],
  requires_screenshot boolean,
  evidence_note text,
  rate_kes_cents bigint,
  assigned_at timestamptz,
  upload_due_at timestamptz,
  released_at timestamptz,
  release_reason public.release_reason,
  order_status public.order_status,
  buyer_deadline_at timestamptz,
  delivered_at timestamptz,
  reports_submitted_at timestamptz,
  review_ends_at timestamptz,
  completed_at timestamptz,
  claim_status public.claim_status
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  caller uuid := auth.uid();
  working boolean := private.is_active_seller(auth.uid());
begin
  if private.my_role() is distinct from 'seller' then
    raise exception 'Only a checker can do this' using errcode = 'DC403';
  end if;
  return query
    select
      a.id, o.id, o.order_number, s.name, s.required_report_kinds::text[],
      o.requires_screenshot,
      case when a.released_at is null and working
             and o.status in ('assigned', 'delivered')
           then o.evidence_note end,
      a.agreed_rate_kes_cents, a.assigned_at, a.upload_due_at, a.released_at,
      a.release_reason,
      case when a.released_at is null then o.status end,
      case when a.released_at is null then o.buyer_deadline_at end,
      case when a.released_at is null then o.delivered_at end,
      case when a.released_at is null then o.reports_submitted_at end,
      case when a.released_at is null then o.review_ends_at end,
      case when a.released_at is null then o.completed_at end,
      (select c.status from public.claims c
       where c.order_id = o.id and c.seller_id = caller
         and private.claim_is_open(c.status)
       order by (c.status = 'open') desc, c.opened_at desc limit 1)
    from public.order_assignments a
    join public.orders o on o.id = a.order_id
    join public.service_types s on s.id = o.service_type_id
    where a.seller_id = caller
      and (p_order_id is null or a.order_id = p_order_id)
    order by
      (a.released_at is null and o.status in ('assigned', 'delivered')) desc,
      case when a.released_at is null and o.status = 'assigned' then a.upload_due_at end,
      a.assigned_at desc
    limit 50;
end;
$$;

drop function public.admin_order_queue();
create function public.admin_order_queue()
returns table (
  order_id uuid,
  order_number bigint,
  status public.order_status,
  service_name text,
  buyer_name text,
  seller_id uuid,
  seller_name text,
  buyer_deadline_at timestamptz,
  upload_due_at timestamptz,
  document_scan text,
  payment_pending boolean,
  free_checkers integer,
  reports_submitted boolean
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
      o.id, o.order_number, o.status, s.name, b.full_name, o.assigned_seller_id,
      w.full_name, o.buyer_deadline_at, o.upload_due_at,
      coalesce((
        -- The least safe state of any file on the order.
        select d.scan_status::text from public.documents d
        where d.order_id = o.id and d.deleted_at is null
        order by array_position(
          array['infected', 'failed', 'pending', 'clean'], d.scan_status::text)
        limit 1), 'none'),
      exists (select 1 from public.payments p
              where p.order_id = o.id and p.status = 'pending'),
      -- Active checkers with an approved rate who have not held this order and
      -- have room for another job.
      case when o.status = 'available' then (
        select count(*)::integer from public.seller_rates r
        join public.seller_profiles sp on sp.user_id = r.seller_id
        where r.service_type_id = o.service_type_id and r.status = 'approved'
          and sp.delivery_minutes is not null
          and private.is_active_seller(r.seller_id)
          and not exists (
            select 1 from public.order_assignments a
            where a.order_id = o.id and a.seller_id = r.seller_id)
          and (select count(*) from public.orders j
               where j.assigned_seller_id = r.seller_id and j.status = 'assigned') < 2
      ) end,
      o.reports_submitted_at is not null
    from public.orders o
    join public.service_types s on s.id = o.service_type_id
    join public.profiles b on b.id = o.buyer_id
    left join public.profiles w on w.id = o.assigned_seller_id
    where o.status in ('awaiting_payment', 'available', 'assigned')
    -- Released orders first: unpaid ones must never crowd them out.
    order by (o.status = 'awaiting_payment'), o.buyer_deadline_at, o.order_number
    limit 500;
end;
$$;

-- PostgreSQL grants new functions to everyone, so revoke first.
revoke all on function
  private.problem_minutes(),
  private.response_minutes(),
  private.required_reports(uuid),
  private.report_label(public.report_kind),
  private.report_mode(uuid, uuid),
  private.try_deliver(uuid),
  private.apply_report_scan(uuid, public.scan_status),
  private.complete_order(uuid, text),
  public.register_report_upload(uuid, public.report_kind, text, text, bigint),
  public.record_report_inspection(uuid, boolean, text, public.scan_status, text, text),
  public.submit_reports(uuid, text),
  public.record_report_scan(uuid, public.scan_status),
  public.admin_record_report_scan(uuid, boolean, text),
  public.buyer_order_reports(uuid),
  public.seller_report_files(uuid),
  public.seller_jobs(uuid),
  public.admin_order_queue()
  from public, anon, authenticated, service_role;

grant execute on function
  public.register_report_upload(uuid, public.report_kind, text, text, bigint),
  public.submit_reports(uuid, text),
  public.admin_record_report_scan(uuid, boolean, text),
  public.buyer_order_reports(uuid),
  public.seller_report_files(uuid),
  public.seller_jobs(uuid),
  public.admin_order_queue()
  to authenticated;

grant execute on function
  public.record_report_inspection(uuid, boolean, text, public.scan_status, text, text),
  public.record_report_scan(uuid, public.scan_status)
  to service_role;
