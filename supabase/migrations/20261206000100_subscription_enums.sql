-- Phase 9: new enum values for subscriptions. A new enum value cannot be used in
-- the transaction that adds it, so it has a migration of its own.
alter type public.credit_entry_type add value if not exists 'subscription_spend';
alter type public.ledger_event add value if not exists 'subscription_sale';
