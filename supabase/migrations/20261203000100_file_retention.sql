-- Phase 8: file retention. Files of finished orders are removed from private
-- storage after a configured number of days (DOCUMENT_RETENTION_DAYS, default 90).
-- Only the stored file goes: the order, its history, the ledger, earnings,
-- payments and the audit log stay. An order with an open claim is never purged.
-- Payment evidence images are financial records and are not purged here.

alter table public.documents add column purged_at timestamptz;
alter table public.reports add column purged_at timestamptz;
alter table public.chat_uploads add column purged_at timestamptz;

create function public.files_due_for_purge(p_days integer, p_limit integer default 100)
returns table (kind text, file_id uuid, bucket text, path text)
language sql
stable
security definer
set search_path = ''
as $$
  with finished as (
    select o.id from public.orders o
    where o.status in ('completed', 'cancelled')
      and coalesce(o.completed_at, o.cancelled_at) < now() - make_interval(days => greatest(p_days, 1))
      and not exists (
        select 1 from public.claims c
        where c.order_id = o.id and private.claim_is_open(c.status))
  )
  select 'document', d.id, 'documents', d.storage_path
  from public.documents d join finished f on f.id = d.order_id
  where d.purged_at is null and d.storage_path is not null
  union all
  select 'report', r.id, 'reports', r.storage_path
  from public.reports r join finished f on f.id = r.order_id
  where r.purged_at is null and r.storage_path is not null
  union all
  select 'chat', u.id, 'chat', u.storage_path
  from public.chat_uploads u join finished f on f.id = u.order_id
  where u.purged_at is null and u.storage_path is not null
  limit least(greatest(coalesce(p_limit, 100), 1), 500);
$$;

-- Called after the stored file has been removed.
create function public.record_file_purged(p_kind text, p_file_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_kind = 'document' then
    update public.documents set purged_at = now(), deleted_at = coalesce(deleted_at, now())
    where id = p_file_id and purged_at is null;
  elsif p_kind = 'report' then
    update public.reports set purged_at = now() where id = p_file_id and purged_at is null;
  elsif p_kind = 'chat' then
    update public.chat_uploads set purged_at = now() where id = p_file_id and purged_at is null;
  else
    raise exception 'Unknown file kind' using errcode = 'DC422';
  end if;
  if found then
    insert into public.audit_logs (actor_id, action, entity_type, entity_id)
    values (null, 'file.purged', p_kind, p_file_id::text);
  end if;
end;
$$;

-- A purged report is no longer offered for download.
create or replace function public.buyer_order_reports(p_order_id uuid)
returns table (
  report_id uuid, order_number bigint, kind public.report_kind, version integer,
  mime_type text, size_bytes bigint, delivered_at timestamptz, storage_path text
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
    and r.superseded_at is null and r.scan_status = 'clean' and r.purged_at is null
  order by r.kind;
$$;

revoke all on function
  public.files_due_for_purge(integer, integer), public.record_file_purged(text, uuid),
  public.buyer_order_reports(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.buyer_order_reports(uuid) to authenticated;
grant execute on function public.files_due_for_purge(integer, integer),
  public.record_file_purged(text, uuid) to service_role;
