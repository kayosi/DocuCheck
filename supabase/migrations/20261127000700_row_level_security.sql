-- Privileges and row level security.
--
-- Model: signed-in users get read access to their own rows only. All business
-- writes happen in server code using the service role, after authorisation
-- checks. The two exceptions are a user's own name/phone and marking their own
-- in-app notifications as read. Anonymous visitors get nothing.

revoke all on all tables in schema public from anon, authenticated, service_role;
revoke all on all sequences in schema public from anon, authenticated;
revoke all on all functions in schema public from public, anon, authenticated;
revoke all on all functions in schema private from public, anon, authenticated, service_role;

-- New objects are private until a migration grants access explicitly.
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke all on functions from anon, authenticated;

grant execute on function private.active_uid() to authenticated, service_role;
grant execute on function private.my_role() to authenticated, service_role;
grant execute on function private.is_admin() to authenticated, service_role;
grant execute on function private.is_active_seller(uuid) to authenticated, service_role;
grant execute on function private.kes_cents_to_usdt(bigint, numeric) to service_role;
grant execute on function
  private.order_transition_allowed(public.order_status, public.order_status) to service_role;

-- Service role: ordinary tables. Rows with history are protected by triggers.
grant select, insert, update on
  public.profiles, public.seller_applications, public.seller_profiles,
  public.service_types, public.buyer_prices, public.seller_rates,
  public.orders, public.order_assignments, public.documents, public.reports,
  public.order_charges, public.payments, public.pay_later_accounts,
  public.seller_earnings, public.claims, public.notifications
  to service_role;

-- Service role: append-only tables.
grant select, insert on
  public.exchange_rates, public.credit_ledger, public.seller_payouts, public.audit_logs
  to service_role;
-- Written only by triggers.
grant select on public.order_status_history to service_role;
grant select on public.buyer_credit_balances to service_role;

grant select on
  public.profiles, public.seller_applications, public.seller_profiles,
  public.service_types, public.buyer_prices, public.exchange_rates, public.seller_rates,
  public.orders, public.order_assignments, public.order_status_history,
  public.documents, public.reports, public.order_charges, public.payments,
  public.credit_ledger, public.buyer_credit_balances, public.pay_later_accounts,
  public.seller_payouts, public.seller_earnings, public.claims,
  public.notifications, public.audit_logs
  to authenticated;

grant update (full_name, phone) on public.profiles to authenticated;
grant update (read_at) on public.notifications to authenticated;

alter table public.profiles enable row level security;
alter table public.seller_applications enable row level security;
alter table public.seller_profiles enable row level security;
alter table public.service_types enable row level security;
alter table public.buyer_prices enable row level security;
alter table public.exchange_rates enable row level security;
alter table public.seller_rates enable row level security;
alter table public.orders enable row level security;
alter table public.order_assignments enable row level security;
alter table public.order_status_history enable row level security;
alter table public.documents enable row level security;
alter table public.reports enable row level security;
alter table public.order_charges enable row level security;
alter table public.payments enable row level security;
alter table public.credit_ledger enable row level security;
alter table public.pay_later_accounts enable row level security;
alter table public.seller_payouts enable row level security;
alter table public.seller_earnings enable row level security;
alter table public.claims enable row level security;
alter table public.notifications enable row level security;
alter table public.audit_logs enable row level security;

-- Policies wrap helper calls in "select" so Postgres evaluates them once per query.

create policy profiles_read on public.profiles for select to authenticated
  using (id = (select auth.uid()) or (select private.is_admin()));
create policy profiles_update_own on public.profiles for update to authenticated
  using (id = (select private.active_uid()))
  with check (id = (select private.active_uid()));

create policy seller_applications_read on public.seller_applications
  for select to authenticated
  using (user_id = (select private.active_uid()) or (select private.is_admin()));

create policy seller_profiles_read on public.seller_profiles for select to authenticated
  using (user_id = (select private.active_uid()) or (select private.is_admin()));

-- Names are not sensitive, and old orders must still show a retired checking type.
create policy service_types_read on public.service_types for select to authenticated
  using ((select private.active_uid()) is not null);

create policy buyer_prices_read on public.buyer_prices for select to authenticated
  using (
    ((select private.my_role()) = 'buyer' and retired_at is null)
    or (select private.is_admin())
  );

create policy exchange_rates_read on public.exchange_rates for select to authenticated
  using ((select private.my_role()) in ('buyer', 'admin'));

create policy seller_rates_read on public.seller_rates for select to authenticated
  using (seller_id = (select private.active_uid()) or (select private.is_admin()));

create policy orders_read on public.orders for select to authenticated
  using (
    buyer_id = (select private.active_uid())
    or (
      assigned_seller_id = (select private.active_uid())
      and (select private.my_role()) = 'seller'
      and status in ('assigned', 'delivered', 'completed')
    )
    or (select private.is_admin())
  );

create policy order_assignments_read on public.order_assignments for select to authenticated
  using (seller_id = (select private.active_uid()) or (select private.is_admin()));

create policy order_status_history_read on public.order_status_history
  for select to authenticated
  using ((select private.is_admin()));

-- A seller sees a document only while actively working on it: approved,
-- unsuspended, assigned, and after the file has passed scanning.
create policy documents_read on public.documents for select to authenticated
  using (
    (select private.is_admin())
    or (uploaded_by = (select private.active_uid()) and deleted_at is null)
    or (
      deleted_at is null
      and scan_status = 'clean'
      and private.is_active_seller((select auth.uid()))
      and exists (
        select 1 from public.orders o
        where o.id = documents.order_id
          and o.assigned_seller_id = (select auth.uid())
          and o.status in ('assigned', 'delivered')
      )
    )
  );

-- A buyer sees reports only after delivery. A report can quote the buyer's file,
-- so a seller sees their own only while still working on that order.
create policy reports_read on public.reports for select to authenticated
  using (
    (select private.is_admin())
    or (
      seller_id = (select auth.uid())
      and private.is_active_seller((select auth.uid()))
      and exists (
        select 1 from public.orders o
        where o.id = reports.order_id
          and o.assigned_seller_id = (select auth.uid())
          and o.status in ('assigned', 'delivered')
      )
    )
    or (
      scan_status = 'clean'
      and superseded_at is null
      and exists (
        select 1 from public.orders o
        where o.id = reports.order_id
          and o.buyer_id = (select private.active_uid())
          and o.assigned_seller_id = reports.seller_id
          and o.status in ('delivered', 'completed')
      )
    )
  );

create policy order_charges_read on public.order_charges for select to authenticated
  using (buyer_id = (select private.active_uid()) or (select private.is_admin()));

create policy payments_read on public.payments for select to authenticated
  using (buyer_id = (select private.active_uid()) or (select private.is_admin()));

create policy credit_ledger_read on public.credit_ledger for select to authenticated
  using (buyer_id = (select private.active_uid()) or (select private.is_admin()));

create policy pay_later_accounts_read on public.pay_later_accounts
  for select to authenticated
  using (buyer_id = (select private.active_uid()) or (select private.is_admin()));

create policy seller_payouts_read on public.seller_payouts for select to authenticated
  using (seller_id = (select private.active_uid()) or (select private.is_admin()));

create policy seller_earnings_read on public.seller_earnings for select to authenticated
  using (seller_id = (select private.active_uid()) or (select private.is_admin()));

create policy claims_read on public.claims for select to authenticated
  using (
    buyer_id = (select private.active_uid())
    or seller_id = (select private.active_uid())
    or (select private.is_admin())
  );

create policy notifications_read on public.notifications for select to authenticated
  using (
    (user_id = (select private.active_uid()) and channel = 'in_app')
    or (select private.is_admin())
  );
create policy notifications_mark_read on public.notifications for update to authenticated
  using (user_id = (select private.active_uid()) and channel = 'in_app')
  with check (user_id = (select private.active_uid()) and channel = 'in_app');

create policy audit_logs_read on public.audit_logs for select to authenticated
  using ((select private.is_admin()));
