-- Export of the standing data that moves to Firestore (docs/CUTOVER_RUNBOOK.md).
--
-- Run this once in the Supabase SQL editor (it needs the postgres role, because it reads
-- auth.users for password hashes). It returns ONE row with ONE column named `export`.
-- Copy that value into a file called export.json and keep the file private: it holds
-- password hashes and personal details. Delete it once the import has been checked.
--
-- It only reads. It does not change anything.

select jsonb_build_object(
  'exported_at', now(),

  -- If any of these is above zero the import refuses to run. Finish the business first.
  'preflight', jsonb_build_object(
    'unfinished_orders', (select count(*) from public.orders where status not in ('completed', 'cancelled')),
    'unpaid_pay_later_orders', (
      select count(*) from public.order_charges c join public.orders o on o.id = c.order_id
      where o.access_basis = 'pay_later' and c.settled_at is null and c.voided_at is null),
    'payable_or_held_earnings', (select count(*) from public.seller_earnings where status in ('pending', 'held', 'payable')),
    'open_claims', (select count(*) from public.claims where status in ('open', 'seller_responded', 'corrected', 'escalated')),
    'pending_payments', (select count(*) from public.payments where status in ('pending', 'mismatch')),
    'pending_topups', (select count(*) from public.credit_topup_requests where status = 'pending'),
    'open_pay_later_requests', (select count(*) from public.pay_later_requests where decided_at is null)
  ),

  'users', coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', p.id, 'email', u.email, 'email_confirmed', u.email_confirmed_at is not null,
      'phone', case when u.phone is not null and u.phone <> '' then '+' || ltrim(u.phone, '+') end,
      'password_hash', u.encrypted_password, 'full_name', p.full_name,
      'role', p.role, 'status', p.status, 'created_at', p.created_at))
    from public.profiles p join auth.users u on u.id = p.id), '[]'::jsonb),

  'sellers', coalesce((
    select jsonb_agg(jsonb_build_object(
      'user_id', s.user_id, 'status', s.status, 'delivery_minutes', s.delivery_minutes,
      'telegram_chat_id', s.telegram_chat_id, 'approved_at', s.approved_at,
      'suspended_at', s.suspended_at, 'suspension_reason', s.suspension_reason))
    from public.seller_profiles s), '[]'::jsonb),

  'service_types', coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', t.id, 'code', t.code, 'name', t.name, 'description', t.description,
      'required_report_kinds', to_jsonb(t.required_report_kinds::text[]), 'is_active', t.is_active))
    from public.service_types t), '[]'::jsonb),

  'buyer_prices', coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', b.id, 'service_type_id', b.service_type_id,
      'turnaround_minutes', b.turnaround_minutes, 'price_kes_cents', b.price_kes_cents))
    from public.buyer_prices b where b.retired_at is null), '[]'::jsonb),

  'seller_rates', coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', r.id, 'seller_id', r.seller_id, 'service_type_id', r.service_type_id,
      'rate_kes_cents', r.rate_kes_cents, 'decided_at', r.decided_at))
    from public.seller_rates r where r.status = 'approved'), '[]'::jsonb),

  'exchange_rate', (
    select jsonb_build_object('kes_per_usdt', e.kes_per_usdt::text)
    from public.exchange_rates e order by e.id desc limit 1),

  'payment_methods', coalesce((
    select jsonb_agg(jsonb_build_object(
      'currency', m.currency, 'name', m.name, 'receiver', m.receiver,
      'instructions', m.instructions, 'provider', m.provider))
    from public.payment_methods m where m.retired_at is null), '[]'::jsonb),

  'credit_balances', coalesce((
    select jsonb_agg(jsonb_build_object('buyer_id', x.buyer_id, 'balance_kes_cents', x.balance))
    from (select l.buyer_id, sum(l.amount_kes_cents)::bigint as balance
          from public.credit_ledger l group by l.buyer_id having sum(l.amount_kes_cents) <> 0) x), '[]'::jsonb),

  'pay_later_approved', coalesce((
    select jsonb_agg(jsonb_build_object('buyer_id', a.buyer_id))
    from public.pay_later_accounts a where a.status = 'approved'), '[]'::jsonb),

  'ai_services', coalesce((
    select jsonb_agg(jsonb_build_object(
      'code', a.code, 'name', a.name, 'description', a.description, 'provider', a.provider,
      'model', a.model, 'system_prompt', a.system_prompt,
      'input_cost_usd_per_mtok', a.input_cost_usd_per_mtok, 'output_cost_usd_per_mtok', a.output_cost_usd_per_mtok))
    from public.ai_services a), '[]'::jsonb),

  'ai_plans', coalesce((
    select jsonb_agg(jsonb_build_object(
      'code', p.code, 'name', p.name, 'description', p.description,
      'price_kes_cents', p.price_kes_cents, 'duration_days', p.duration_days, 'active', p.active,
      'services', (select coalesce(jsonb_agg(jsonb_build_object('code', ps.service_code, 'quota', ps.message_quota)), '[]'::jsonb)
                   from public.plan_services ps where ps.plan_id = p.id)))
    from public.subscription_plans p), '[]'::jsonb),

  'ai_active_subscriptions', coalesce((
    select jsonb_agg(jsonb_build_object('buyer_id', s.buyer_id, 'plan_code', p.code, 'ends_at', s.ends_at))
    from public.subscriptions s join public.subscription_plans p on p.id = s.plan_id
    where s.cancelled_at is null and s.ends_at > now()), '[]'::jsonb)
) as export;
