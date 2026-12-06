-- Phase 9: the health page also watches the job that deletes expired AI chats.
-- The same function as before with one more expected job.

create or replace function public.admin_system_health()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  expected text[] := array['deadlines', 'unpaid_orders', 'payments', 'pay_later', 'new_files', 'outbox', 'ai_chats'];
  jobs jsonb;
  failed jsonb;
begin
  perform private.require_admin();
  select coalesce(jsonb_agg(jsonb_build_object(
      'job', j.job, 'ran_at', h.ran_at, 'failures', coalesce(h.failures, 0),
      'stale', h.ran_at is null or h.ran_at < now() - interval '10 minutes'
    ) order by j.job), '[]'::jsonb)
  into jobs
  from unnest(expected) as j(job)
  left join public.job_heartbeats h on h.job = j.job;

  select coalesce(jsonb_agg(jsonb_build_object(
      'job', r.job, 'finished_at', r.finished_at, 'error', r.error) order by r.id desc), '[]'::jsonb)
  into failed
  from (select * from public.job_runs where not ok and finished_at > now() - interval '24 hours'
        order by id desc limit 20) r;

  return jsonb_build_object(
    'jobs', jobs,
    'failed_runs', failed,
    'queued_email', (select count(*) from public.notifications
                     where status = 'queued' and channel = 'email'),
    'queued_telegram', (select count(*) from public.notifications
                        where status = 'queued' and channel = 'telegram'),
    'failed_messages_24h', (select count(*) from public.notifications
                            where status = 'failed' and created_at > now() - interval '24 hours'),
    'oldest_queued_minutes', (select coalesce(round(extract(epoch from now() - min(created_at)) / 60), 0)
                              from public.notifications
                              where status = 'queued' and channel <> 'in_app'),
    'open_system_cases', (select count(*) from public.claims c
                          where c.source = 'system' and private.claim_is_open(c.status)),
    'documents_awaiting_scan', (select count(*) from public.documents
                                where scan_status = 'pending' and deleted_at is null),
    'payments_needing_decision', (select count(*) from public.payments where status = 'mismatch'),
    'booking_open', (select booking_open from public.marketplace_settings)
  );
end;
$$;

