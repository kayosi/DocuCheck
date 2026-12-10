-- Uploads that never became an order. A buyer picks a file, then leaves before
-- paying or ordering. The row expires after two hours, but the stored file stays
-- unless something removes it. This lists them for the scheduler, which deletes
-- the stored files and then records that it did.

alter table public.document_uploads add column files_removed_at timestamptz;

create index document_uploads_cleanup_idx
  on public.document_uploads (created_at)
  where status <> 'used' and files_removed_at is null;

create function public.abandoned_uploads_due(p_limit integer default 100)
returns table (upload_id uuid, incoming_path text, storage_path text)
language sql
stable
security definer
set search_path = ''
as $$
  select u.id, u.incoming_path, u.storage_path
  from public.document_uploads u
  where u.status <> 'used' and u.order_id is null and u.files_removed_at is null
    and u.created_at < now() - interval '24 hours'
  order by u.created_at
  limit least(greatest(coalesce(p_limit, 100), 1), 500);
$$;

create function public.record_upload_removed(p_upload_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.document_uploads
     set files_removed_at = now(),
         status = case when status in ('awaiting', 'verified') then 'rejected'::public.upload_status
                       else status end,
         rejection_reason = case when status in ('awaiting', 'verified')
                                 then 'Not used within 24 hours, so the file was removed'
                                 else rejection_reason end
   where id = p_upload_id and status <> 'used' and order_id is null and files_removed_at is null;
  if found then
    insert into public.audit_logs (actor_id, action, entity_type, entity_id)
    values (null, 'upload.abandoned_removed', 'document_upload', p_upload_id::text);
  end if;
end;
$$;

revoke all on function public.abandoned_uploads_due(integer), public.record_upload_removed(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.abandoned_uploads_due(integer), public.record_upload_removed(uuid)
  to service_role;
