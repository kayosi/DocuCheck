-- Phase 8 audit: every administrator function checks who is asking before it
-- looks at anything else. admin_record_chat_scan validated its note first, so a
-- stranger could tell the difference between a bad note and a refusal.

create or replace function public.admin_record_chat_scan(p_upload_id uuid, p_clean boolean, p_note text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  admin_id uuid := private.require_admin();
  note text := private.require_note(p_note);
begin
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
