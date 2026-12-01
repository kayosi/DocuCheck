-- A new enum value cannot be used in the transaction that adds it, so it has its
-- own migration.
alter type public.release_reason add value if not exists 'seller_suspended';
