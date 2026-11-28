-- Buyer documents and seller reports. Files live in private storage buckets;
-- these rows hold metadata only.

create table public.documents (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders (id) on delete restrict,
  uploaded_by uuid not null references public.profiles (id) on delete restrict,
  storage_path text not null unique check (char_length(storage_path) between 10 and 500),
  original_filename text not null check (
    char_length(original_filename) between 1 and 255
    and original_filename !~ '[/\\[:cntrl:]]'
  ),
  mime_type text not null check (mime_type in (
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  )),
  size_bytes bigint not null check (size_bytes between 1 and 26214400),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  scan_status public.scan_status not null default 'pending',
  scanned_at timestamptz,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  constraint documents_scan_recorded check (
    (scan_status = 'pending') = (scanned_at is null)
  )
);

create index documents_order_idx on public.documents (order_id);

create function private.guard_document()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.orders o
    where o.id = new.order_id and o.buyer_id = new.uploaded_by
  ) then
    raise exception 'Only the order buyer can attach a document'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

create trigger documents_guard
  before insert on public.documents
  for each row execute function private.guard_document();
create trigger documents_protect
  before update on public.documents
  for each row execute function private.protect_columns(
    'order_id', 'uploaded_by', 'storage_path', 'original_filename',
    'mime_type', 'size_bytes', 'sha256', 'created_at'
  );
create trigger documents_no_delete
  before delete on public.documents
  for each row execute function private.reject_change();

create table public.reports (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders (id) on delete restrict,
  seller_id uuid not null references public.profiles (id) on delete restrict,
  kind public.report_kind not null,
  version integer not null default 1 check (version >= 1),
  storage_path text not null unique check (char_length(storage_path) between 10 and 500),
  original_filename text not null check (
    char_length(original_filename) between 1 and 255
    and original_filename !~ '[/\\[:cntrl:]]'
  ),
  mime_type text not null check (mime_type in ('application/pdf', 'image/png', 'image/jpeg')),
  size_bytes bigint not null check (size_bytes between 1 and 26214400),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  scan_status public.scan_status not null default 'pending',
  scanned_at timestamptz,
  superseded_at timestamptz,
  created_at timestamptz not null default now(),
  unique (order_id, kind, version),
  constraint reports_scan_recorded check (
    (scan_status = 'pending') = (scanned_at is null)
  )
);

create unique index reports_one_current_per_kind
  on public.reports (order_id, kind) where superseded_at is null;

create function private.guard_report()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.orders o
    where o.id = new.order_id
      and o.assigned_seller_id = new.seller_id
      and o.status in ('assigned', 'delivered')
  ) then
    raise exception 'Only the assigned seller can add a report to an active order'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

create trigger reports_guard
  before insert on public.reports
  for each row execute function private.guard_report();
create trigger reports_protect
  before update on public.reports
  for each row execute function private.protect_columns(
    'order_id', 'seller_id', 'kind', 'version', 'storage_path', 'original_filename',
    'mime_type', 'size_bytes', 'sha256', 'created_at'
  );
create trigger reports_no_delete
  before delete on public.reports
  for each row execute function private.reject_change();

-- An order cannot be delivered while a required, clean report is missing.
create function private.require_complete_reports()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  missing text;
begin
  select string_agg(required.kind::text, ', ')
  into missing
  from public.service_types s
  cross join lateral unnest(s.required_report_kinds) as required (kind)
  where s.id = new.service_type_id
    and not exists (
      select 1 from public.reports r
      where r.order_id = new.id
        and r.seller_id = new.assigned_seller_id
        and r.kind = required.kind
        and r.scan_status = 'clean'
        and r.superseded_at is null
    );

  if missing is not null then
    raise exception 'Order cannot be delivered. Missing reports: %', missing
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

create trigger orders_require_complete_reports
  before update on public.orders
  for each row
  when (new.status = 'delivered' and old.status is distinct from 'delivered')
  execute function private.require_complete_reports();
