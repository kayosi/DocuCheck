-- New values must be committed before a later migration can use them.

alter type public.claim_category add value if not exists 'payment_problem';
alter type public.claim_category add value if not exists 'cash_refund_demand';
alter type public.claim_category add value if not exists 'system_fault';

alter type public.claim_status add value if not exists 'corrected';
alter type public.claim_status add value if not exists 'escalated';
alter type public.claim_status add value if not exists 'resolved';
