-- Seller onboarding and management.
--
-- Every change goes through one of the functions below. Each runs as a single
-- transaction, identifies the caller from their verified session (auth.uid(),
-- never a parameter) and checks that caller's role itself. Signed-in users still
-- have no direct write access to these tables.
--
-- Errors raised with a "DC" code carry a message that is safe to show:
--   DC403 not allowed, DC404 not found, DC409 conflict,
--   DC422 invalid input, DC429 too many requests.

alter table public.seller_applications
  add column delivery_minutes integer check (delivery_minutes between 5 and 10080);

alter table public.seller_rates
  add column decision_note text check (char_length(decision_note) <= 1000);

create index audit_logs_seller_idx
  on public.audit_logs ((metadata ->> 'seller_id'), id desc);
create index audit_logs_actor_idx
  on public.audit_logs (actor_id, action, created_at desc);

-- Phone sign-ups start with their sign-in number as the contact number.
create or replace function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, full_name, phone)
  values (
    new.id,
    left(btrim(coalesce(new.raw_user_meta_data ->> 'full_name', '')), 120),
    case when new.phone ~ '^\+?[1-9][0-9]{7,14}$' then '+' || ltrim(new.phone, '+') end
  );
  return new;
end;
$$;

-- Row locks that close races between role changes and other activity. The "a_"
-- prefix makes these run before the existing checks.
create function private.lock_buyer_profile()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform 1 from public.profiles p where p.id = new.buyer_id for share;
  return new;
end;
$$;

create trigger orders_a_lock_buyer
  before insert on public.orders
  for each row execute function private.lock_buyer_profile();
create trigger credit_ledger_a_lock_buyer
  before insert on public.credit_ledger
  for each row execute function private.lock_buyer_profile();

-- A booking waits for a suspension that is in progress, and the other way round.
create function private.lock_booking_seller()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform 1 from public.seller_profiles s
  where s.user_id = new.assigned_seller_id for share;
  return new;
end;
$$;

create trigger orders_a_lock_seller
  before update on public.orders
  for each row
  when (new.status = 'assigned' and old.status is distinct from 'assigned')
  execute function private.lock_booking_seller();

create function private.require_admin()
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not private.is_admin() then
    raise exception 'Only an administrator can do this' using errcode = 'DC403';
  end if;
  return auth.uid();
end;
$$;

create function private.require_active_seller()
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not private.is_active_seller(auth.uid()) then
    raise exception 'Only an approved, active checker can do this' using errcode = 'DC403';
  end if;
  return auth.uid();
end;
$$;

create function private.require_note(note text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
begin
  if char_length(btrim(coalesce(note, ''))) not between 5 and 1000 then
    raise exception 'Give a reason between 5 and 1000 characters' using errcode = 'DC422';
  end if;
  return btrim(note);
end;
$$;

create function private.require_rate_amount(rate_kes_cents bigint)
returns void
language plpgsql
immutable
set search_path = ''
as $$
begin
  if rate_kes_cents is null or rate_kes_cents not between 100 and 10000000 then
    raise exception 'A rate must be between KES 1 and KES 100,000' using errcode = 'DC422';
  end if;
end;
$$;

-- An explicit record of a decision, in the same transaction as the change.
create function private.log_decision(
  action text, entity_type text, entity_id uuid, details jsonb
)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.audit_logs (actor_id, action, entity_type, entity_id, metadata)
  values (auth.uid(), action, entity_type, entity_id::text, jsonb_strip_nulls(details));
$$;

-- ---------------------------------------------------------------------------
-- Applicants
-- ---------------------------------------------------------------------------

create function public.submit_seller_application(
  p_experience text,
  p_tools_description text,
  p_phone text,
  p_telegram_username text,
  p_delivery_minutes integer,
  p_rates jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := auth.uid();
  account public.profiles%rowtype;
  application_id uuid;
  rate_count integer;
  valid_count integer;
begin
  -- Serialises this account's applications and any role change.
  select * into account from public.profiles p where p.id = caller for update;
  if not found or account.status <> 'active' or account.role <> 'buyer' then
    raise exception 'This account cannot apply to be a checker' using errcode = 'DC403';
  end if;
  if exists (select 1 from public.orders o where o.buyer_id = caller)
     or exists (select 1 from public.credit_ledger l where l.buyer_id = caller) then
    raise exception 'This account has buyer activity. Create a separate account to work as a checker'
      using errcode = 'DC409';
  end if;
  if exists (
    select 1 from public.seller_applications a
    where a.user_id = caller and a.status = 'pending'
  ) then
    raise exception 'You already have an application awaiting review' using errcode = 'DC409';
  end if;
  if (
    select count(*) from public.seller_applications a
    where a.user_id = caller and a.created_at > now() - interval '24 hours'
  ) >= 3 then
    raise exception 'You can apply three times in 24 hours. Try again tomorrow'
      using errcode = 'DC429';
  end if;
  if p_delivery_minutes is null or p_delivery_minutes not between 5 and 10080 then
    raise exception 'Choose a delivery time' using errcode = 'DC422';
  end if;

  if jsonb_typeof(p_rates) is distinct from 'array'
     or jsonb_array_length(p_rates) not between 1 and 20 then
    raise exception 'Propose a rate for at least one check type' using errcode = 'DC422';
  end if;
  rate_count := jsonb_array_length(p_rates);
  select count(distinct r.service_type_id) into valid_count
  from jsonb_to_recordset(p_rates) as r (service_type_id uuid, rate_kes_cents bigint)
  join public.service_types s on s.id = r.service_type_id and s.is_active
  where r.rate_kes_cents between 100 and 10000000;
  if valid_count <> rate_count then
    raise exception 'Each rate needs a different, available check type and an amount from KES 1 to KES 100,000'
      using errcode = 'DC422';
  end if;

  insert into public.seller_applications
    (user_id, experience, tools_description, phone, telegram_username, delivery_minutes)
  values (
    caller, btrim(p_experience), btrim(p_tools_description), p_phone,
    nullif(btrim(p_telegram_username), ''), p_delivery_minutes
  )
  returning id into application_id;

  update public.seller_rates
  set status = 'superseded', decided_by = caller, decided_at = now()
  where seller_id = caller and status = 'proposed';

  insert into public.seller_rates (seller_id, service_type_id, rate_kes_cents)
  select caller, r.service_type_id, r.rate_kes_cents
  from jsonb_to_recordset(p_rates) as r (service_type_id uuid, rate_kes_cents bigint);

  return application_id;
end;
$$;

create function public.withdraw_seller_application()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := private.active_uid();
begin
  -- Same lock order as the other application functions.
  perform 1 from public.profiles p where p.id = caller for update;
  update public.seller_applications
  set status = 'withdrawn'
  where user_id = caller and status = 'pending';
  if not found then
    raise exception 'There is no application awaiting review' using errcode = 'DC404';
  end if;
  update public.seller_rates
  set status = 'superseded', decided_by = caller, decided_at = now()
  where seller_id = caller and status = 'proposed';
end;
$$;

-- ---------------------------------------------------------------------------
-- Checkers
-- ---------------------------------------------------------------------------

create function public.propose_seller_rate(p_service_type_id uuid, p_rate_kes_cents bigint)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := private.require_active_seller();
  rate_id uuid;
begin
  perform 1 from public.seller_profiles s where s.user_id = caller for update;
  -- Checked again under the lock, in case a suspension has just committed.
  perform private.require_active_seller();
  perform private.require_rate_amount(p_rate_kes_cents);

  if not exists (
    select 1 from public.service_types s where s.id = p_service_type_id and s.is_active
  ) then
    raise exception 'That check type is not available' using errcode = 'DC422';
  end if;
  if exists (
    select 1 from public.seller_rates r
    where r.seller_id = caller and r.service_type_id = p_service_type_id
      and r.status = 'approved' and r.rate_kes_cents = p_rate_kes_cents
  ) then
    raise exception 'That is already your approved rate' using errcode = 'DC409';
  end if;
  if (
    select count(*) from public.seller_rates r
    where r.seller_id = caller and r.created_at > now() - interval '24 hours'
  ) >= 20 then
    raise exception 'Too many rate changes today. Try again tomorrow' using errcode = 'DC429';
  end if;

  -- A new proposal replaces the one still waiting.
  update public.seller_rates
  set status = 'superseded', decided_by = caller, decided_at = now()
  where seller_id = caller and service_type_id = p_service_type_id and status = 'proposed';

  insert into public.seller_rates (seller_id, service_type_id, rate_kes_cents)
  values (caller, p_service_type_id, p_rate_kes_cents)
  returning id into rate_id;
  return rate_id;
end;
$$;

create function public.set_delivery_time(p_delivery_minutes integer)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := private.require_active_seller();
begin
  perform 1 from public.seller_profiles s where s.user_id = caller for update;
  -- Checked again under the lock, in case a suspension has just committed.
  perform private.require_active_seller();
  if p_delivery_minutes is null or p_delivery_minutes not between 5 and 10080 then
    raise exception 'Choose a delivery time' using errcode = 'DC422';
  end if;
  -- Every change is audited, so changes are limited.
  if (
    select count(*) from public.audit_logs a
    where a.actor_id = caller and a.action = 'seller_profiles.update'
      and a.created_at > now() - interval '24 hours'
  ) >= 20 then
    raise exception 'Too many delivery time changes today. Try again tomorrow'
      using errcode = 'DC429';
  end if;
  update public.seller_profiles
  set delivery_minutes = p_delivery_minutes
  where user_id = caller and delivery_minutes is distinct from p_delivery_minutes;
end;
$$;

-- ---------------------------------------------------------------------------
-- Administrator
-- ---------------------------------------------------------------------------

create function public.review_seller_application(
  p_application_id uuid, p_approve boolean, p_note text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  admin_id uuid := private.require_admin();
  applicant uuid;
  application public.seller_applications%rowtype;
  account public.profiles%rowtype;
  note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if p_approve is null then
    raise exception 'Choose approve or reject' using errcode = 'DC422';
  end if;
  select a.user_id into applicant
  from public.seller_applications a where a.id = p_application_id;
  if applicant is null then
    raise exception 'Application not found' using errcode = 'DC404';
  end if;

  select * into account from public.profiles p where p.id = applicant for update;
  select * into application
  from public.seller_applications a where a.id = p_application_id for update;
  if application.status <> 'pending' then
    raise exception 'This application is no longer awaiting review' using errcode = 'DC409';
  end if;

  if p_approve then
    if account.status <> 'active' or account.role <> 'buyer' then
      raise exception 'This account can no longer be approved' using errcode = 'DC409';
    end if;
    if exists (select 1 from public.orders o where o.buyer_id = applicant)
       or exists (select 1 from public.credit_ledger l where l.buyer_id = applicant) then
      raise exception 'The applicant now has buyer activity and must use a separate account'
        using errcode = 'DC409';
    end if;
  else
    note := private.require_note(note);
  end if;

  update public.seller_applications
  set status = case when p_approve then 'approved' else 'rejected' end::public.application_status,
      reviewed_by = admin_id, reviewed_at = now(), review_note = note
  where id = p_application_id;

  if p_approve then
    update public.profiles set role = 'seller' where id = applicant;
    insert into public.seller_profiles (user_id, delivery_minutes, approved_by)
    values (applicant, application.delivery_minutes, admin_id);
  else
    update public.seller_rates
    set status = 'rejected', decided_by = admin_id, decided_at = now(), decision_note = note
    where seller_id = applicant and status = 'proposed';
  end if;

  perform private.log_decision(
    case when p_approve then 'seller_application.approved'
         else 'seller_application.rejected' end,
    'seller_applications', p_application_id,
    jsonb_build_object('seller_id', applicant, 'note', note)
  );
  return applicant;
end;
$$;

create function public.suspend_seller(p_seller_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  admin_id uuid := private.require_admin();
  reason text := private.require_note(p_reason);
  current_status public.seller_status;
begin
  select s.status into current_status
  from public.seller_profiles s where s.user_id = p_seller_id for update;
  if not found then
    raise exception 'Checker not found' using errcode = 'DC404';
  end if;
  if current_status = 'suspended' then
    raise exception 'This checker is already suspended' using errcode = 'DC409';
  end if;

  update public.seller_profiles
  set status = 'suspended', suspended_at = now(), suspension_reason = reason
  where user_id = p_seller_id;

  perform private.log_decision(
    'seller.suspended', 'seller_profiles', p_seller_id,
    jsonb_build_object(
      'seller_id', p_seller_id,
      'note', reason,
      'active_jobs', (
        select count(*) from public.orders o
        where o.assigned_seller_id = p_seller_id and o.status = 'assigned'
      )
    )
  );
end;
$$;

create function public.reinstate_seller(p_seller_id uuid, p_note text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  admin_id uuid := private.require_admin();
  note text := private.require_note(p_note);
  previous public.seller_profiles%rowtype;
begin
  select * into previous
  from public.seller_profiles s where s.user_id = p_seller_id for update;
  if not found then
    raise exception 'Checker not found' using errcode = 'DC404';
  end if;
  if previous.status <> 'suspended' then
    raise exception 'This checker is not suspended' using errcode = 'DC409';
  end if;

  update public.seller_profiles
  set status = 'active', suspended_at = null, suspension_reason = null
  where user_id = p_seller_id;

  perform private.log_decision(
    'seller.reinstated', 'seller_profiles', p_seller_id,
    jsonb_build_object(
      'seller_id', p_seller_id,
      'note', note,
      'suspended_for', previous.suspension_reason
    )
  );
end;
$$;

create function public.decide_seller_rate(p_rate_id uuid, p_approve boolean, p_note text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  admin_id uuid := private.require_admin();
  rate public.seller_rates%rowtype;
  note text := nullif(btrim(coalesce(p_note, '')), '');
  owner uuid;
begin
  if p_approve is null then
    raise exception 'Choose approve or reject' using errcode = 'DC422';
  end if;
  select r.seller_id into owner from public.seller_rates r where r.id = p_rate_id;
  if owner is null then
    raise exception 'Rate not found' using errcode = 'DC404';
  end if;
  -- One rate change per checker at a time.
  perform 1 from public.seller_profiles s where s.user_id = owner for update;
  if not found then
    raise exception 'Approve the application before deciding its rates' using errcode = 'DC409';
  end if;
  select * into rate from public.seller_rates r where r.id = p_rate_id for update;
  if rate.status <> 'proposed' then
    raise exception 'This rate is no longer awaiting a decision' using errcode = 'DC409';
  end if;

  if p_approve then
    if not exists (
      select 1 from public.service_types s where s.id = rate.service_type_id and s.is_active
    ) then
      raise exception 'That check type has been retired' using errcode = 'DC409';
    end if;
    update public.seller_rates set status = 'superseded'
    where seller_id = owner and service_type_id = rate.service_type_id
      and status = 'approved';
  else
    note := private.require_note(note);
  end if;

  update public.seller_rates
  set status = case when p_approve then 'approved' else 'rejected' end::public.rate_status,
      decided_by = admin_id, decided_at = now(), decision_note = note
  where id = p_rate_id;

  perform private.log_decision(
    case when p_approve then 'seller_rate.approved' else 'seller_rate.rejected' end,
    'seller_rates', p_rate_id,
    jsonb_build_object(
      'seller_id', owner,
      'service_type_id', rate.service_type_id,
      'rate_kes_cents', rate.rate_kes_cents,
      'note', note
    )
  );
  return owner;
end;
$$;

create function public.set_seller_rate(
  p_seller_id uuid, p_service_type_id uuid, p_rate_kes_cents bigint, p_note text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  admin_id uuid := private.require_admin();
  note text := nullif(btrim(coalesce(p_note, '')), '');
  previous bigint;
  rate_id uuid;
begin
  perform private.require_rate_amount(p_rate_kes_cents);
  perform 1 from public.seller_profiles s where s.user_id = p_seller_id for update;
  if not found then
    raise exception 'Checker not found' using errcode = 'DC404';
  end if;
  if not exists (
    select 1 from public.service_types s where s.id = p_service_type_id and s.is_active
  ) then
    raise exception 'That check type is not available' using errcode = 'DC422';
  end if;

  select r.rate_kes_cents into previous from public.seller_rates r
  where r.seller_id = p_seller_id and r.service_type_id = p_service_type_id
    and r.status = 'approved';
  if previous = p_rate_kes_cents then
    raise exception 'That is already the approved rate' using errcode = 'DC409';
  end if;

  update public.seller_rates
  set status = 'superseded',
      decided_by = coalesce(decided_by, admin_id),
      decided_at = coalesce(decided_at, now())
  where seller_id = p_seller_id and service_type_id = p_service_type_id
    and status in ('approved', 'proposed');

  insert into public.seller_rates
    (seller_id, service_type_id, rate_kes_cents, status, decided_by, decided_at, decision_note)
  values
    (p_seller_id, p_service_type_id, p_rate_kes_cents, 'approved', admin_id, now(), note)
  returning id into rate_id;

  perform private.log_decision(
    'seller_rate.set', 'seller_rates', rate_id,
    jsonb_build_object(
      'seller_id', p_seller_id,
      'service_type_id', p_service_type_id,
      'rate_kes_cents', p_rate_kes_cents,
      'previous_rate_kes_cents', previous,
      'note', note
    )
  );
  return rate_id;
end;
$$;

create function public.create_check_type(
  p_code text, p_name text, p_description text, p_required_report_kinds public.report_kind[]
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  admin_id uuid := private.require_admin();
  type_id uuid;
begin
  if cardinality(p_required_report_kinds) is distinct from (
    select count(distinct kind)::integer from unnest(p_required_report_kinds) as kind
  ) or coalesce(cardinality(p_required_report_kinds), 0) = 0 then
    raise exception 'Choose each required report once' using errcode = 'DC422';
  end if;
  if exists (
    select 1 from public.service_types s
    where s.code = p_code or lower(s.name) = lower(btrim(p_name))
  ) then
    raise exception 'A check type with that name already exists' using errcode = 'DC409';
  end if;

  insert into public.service_types (code, name, description, required_report_kinds)
  values (p_code, btrim(p_name), btrim(coalesce(p_description, '')), p_required_report_kinds)
  returning id into type_id;

  perform private.log_decision(
    'check_type.created', 'service_types', type_id,
    jsonb_build_object('name', btrim(p_name), 'required', p_required_report_kinds)
  );
  return type_id;
end;
$$;

create function public.set_check_type_active(p_service_type_id uuid, p_active boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  admin_id uuid := private.require_admin();
begin
  update public.service_types set is_active = p_active
  where id = p_service_type_id and is_active is distinct from p_active;
  if not found then
    raise exception 'That check type was not changed' using errcode = 'DC409';
  end if;
  perform private.log_decision(
    case when p_active then 'check_type.activated' else 'check_type.retired' end,
    'service_types', p_service_type_id, '{}'::jsonb
  );
end;
$$;

-- Sign-in contact details, which are not otherwise readable through the API.
create function public.admin_account_contact(p_user_id uuid)
returns table (email text, phone text)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_admin();
  return query
    select u.email::text, u.phone::text from auth.users u where u.id = p_user_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges: PostgreSQL grants new functions to everyone, so revoke first.
-- ---------------------------------------------------------------------------

revoke all on function
  private.lock_buyer_profile(),
  private.lock_booking_seller(),
  private.require_admin(),
  private.require_active_seller(),
  private.require_note(text),
  private.require_rate_amount(bigint),
  private.log_decision(text, text, uuid, jsonb)
  from public, anon, authenticated, service_role;

revoke all on function
  public.submit_seller_application(text, text, text, text, integer, jsonb),
  public.withdraw_seller_application(),
  public.propose_seller_rate(uuid, bigint),
  public.set_delivery_time(integer),
  public.review_seller_application(uuid, boolean, text),
  public.suspend_seller(uuid, text),
  public.reinstate_seller(uuid, text),
  public.decide_seller_rate(uuid, boolean, text),
  public.set_seller_rate(uuid, uuid, bigint, text),
  public.create_check_type(text, text, text, public.report_kind[]),
  public.set_check_type_active(uuid, boolean),
  public.admin_account_contact(uuid)
  from public, anon, authenticated, service_role;

grant execute on function
  public.submit_seller_application(text, text, text, text, integer, jsonb),
  public.withdraw_seller_application(),
  public.propose_seller_rate(uuid, bigint),
  public.set_delivery_time(integer),
  public.review_seller_application(uuid, boolean, text),
  public.suspend_seller(uuid, text),
  public.reinstate_seller(uuid, text),
  public.decide_seller_rate(uuid, boolean, text),
  public.set_seller_rate(uuid, uuid, bigint, text),
  public.create_check_type(text, text, text, public.report_kind[]),
  public.set_check_type_active(uuid, boolean),
  public.admin_account_contact(uuid)
  to authenticated;
