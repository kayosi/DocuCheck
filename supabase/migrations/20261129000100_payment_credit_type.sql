-- A new enum value cannot be used in the transaction that adds it, so it has a
-- migration of its own.
alter type public.credit_entry_type add value if not exists 'payment_credit';
