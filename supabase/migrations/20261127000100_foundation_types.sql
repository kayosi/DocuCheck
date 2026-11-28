-- Foundation: private schema, enumerated types and shared trigger functions.
--
-- The "private" schema is never exposed through the Supabase Data API. It holds
-- helpers used by constraints, triggers and row level security policies.

create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated, service_role;

create type public.user_role as enum ('buyer', 'seller', 'admin');
create type public.account_status as enum ('active', 'suspended');
create type public.application_status as enum ('pending', 'approved', 'rejected', 'withdrawn');
create type public.seller_status as enum ('active', 'suspended');
create type public.rate_status as enum ('proposed', 'approved', 'rejected', 'superseded');
create type public.order_status as enum (
  'awaiting_payment', 'available', 'assigned', 'delivered', 'completed', 'cancelled'
);
create type public.access_basis as enum ('verified_payment', 'pay_later', 'website_credit');
create type public.release_reason as enum (
  'missed_deadline', 'seller_withdrew', 'order_cancelled', 'admin_action'
);
create type public.report_kind as enum ('ai_report', 'similarity_report', 'screenshot');
create type public.scan_status as enum ('pending', 'clean', 'infected', 'failed');
create type public.currency_code as enum ('KES', 'USDT');
create type public.payment_status as enum ('pending', 'verified', 'mismatch', 'rejected');
create type public.verification_source as enum ('provider_record', 'admin_manual');
create type public.pay_later_status as enum ('approved', 'suspended', 'revoked');
create type public.credit_entry_type as enum (
  'cancellation_credit', 'order_spend', 'admin_adjustment', 'cash_refund'
);
create type public.earning_status as enum ('pending', 'held', 'payable', 'paid', 'voided');
create type public.claim_category as enum (
  'missing_report', 'incorrect_report', 'quality',
  'suspected_fake_report', 'privacy_leak', 'other'
);
create type public.claim_severity as enum ('standard', 'serious');
create type public.claim_status as enum (
  'open', 'seller_responded', 'upheld', 'rejected', 'withdrawn'
);
create type public.notification_channel as enum ('in_app', 'email', 'telegram');
create type public.notification_status as enum ('queued', 'sent', 'failed', 'cancelled');

create function private.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- Used on records that must never be changed or removed (ledgers, history, audit).
create function private.reject_change()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception '% on %.% is not permitted', tg_op, tg_table_schema, tg_table_name
    using errcode = 'restrict_violation';
end;
$$;

-- Raises when any of the listed columns differ between the old and new row.
create function private.protect_columns()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  column_name text;
begin
  foreach column_name in array tg_argv loop
    if (to_jsonb(old) -> column_name) is distinct from (to_jsonb(new) -> column_name) then
      raise exception 'Column %.% cannot be changed', tg_table_name, column_name
        using errcode = 'restrict_violation';
    end if;
  end loop;
  return new;
end;
$$;
