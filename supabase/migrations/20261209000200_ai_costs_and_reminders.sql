-- AI cost tracking and subscription expiry reminders.
--
-- Cost is an estimate: token counts come from the provider's own reply, and the
-- administrator types in the provider's current price per million tokens. It
-- is shown beside revenue so the administrator can see whether plans pay for
-- themselves. It is not an invoice, and it never changes a price.

alter table public.ai_services
  add column input_cost_usd_per_mtok numeric(10, 4) check (input_cost_usd_per_mtok >= 0),
  add column output_cost_usd_per_mtok numeric(10, 4) check (output_cost_usd_per_mtok >= 0);

alter table public.ai_usage
  add column input_tokens integer check (input_tokens >= 0),
  add column output_tokens integer check (output_tokens >= 0);

alter table public.subscriptions add column expiry_reminder_sent_at timestamptz;

-- finish_ai_message now also records the token counts the provider reported.
drop function public.finish_ai_message(uuid, text);
create function public.finish_ai_message(
  p_usage_id uuid, p_content text,
  p_input_tokens integer default null, p_output_tokens integer default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := private.require_buyer();
  used public.ai_usage%rowtype;
  answer text := left(btrim(coalesce(p_content, '')), 20000);
begin
  select * into used from public.ai_usage u
  where u.id = p_usage_id and u.buyer_id = caller for update;
  if not found then
    raise exception 'Message not found' using errcode = 'DC404';
  end if;
  if used.status <> 'reserved' then
    raise exception 'This message was already finished' using errcode = 'DC409';
  end if;
  if answer = '' then
    raise exception 'The service returned an empty answer' using errcode = 'DC409';
  end if;
  if used.conversation_id is not null then
    insert into public.ai_messages (conversation_id, role, content)
    values (used.conversation_id, 'assistant', answer);
    update public.ai_conversations set last_message_at = now() where id = used.conversation_id;
  end if;
  update public.ai_usage
  set status = 'done', output_chars = char_length(answer), finished_at = now(),
      -- A count that makes no sense is stored as unknown, never as a guess.
      input_tokens = case when p_input_tokens between 0 and 10000000 then p_input_tokens end,
      output_tokens = case when p_output_tokens between 0 and 10000000 then p_output_tokens end
  where id = used.id;
end;
$$;

revoke all on function public.finish_ai_message(uuid, text, integer, integer)
  from public, anon, authenticated, service_role;
grant execute on function public.finish_ai_message(uuid, text, integer, integer) to authenticated;

-- The provider's price per million tokens, as the administrator reads it from
-- the provider's price list. Empty means unknown.
create function public.admin_set_ai_service_costs(
  p_code text, p_input_usd_per_mtok numeric, p_output_usd_per_mtok numeric
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.require_admin();
  if (p_input_usd_per_mtok is not null and (p_input_usd_per_mtok < 0 or p_input_usd_per_mtok > 10000))
     or (p_output_usd_per_mtok is not null and (p_output_usd_per_mtok < 0 or p_output_usd_per_mtok > 10000)) then
    raise exception 'Enter a price from 0 to 10,000 USD per million tokens' using errcode = 'DC422';
  end if;
  update public.ai_services
  set input_cost_usd_per_mtok = round(p_input_usd_per_mtok, 4),
      output_cost_usd_per_mtok = round(p_output_usd_per_mtok, 4)
  where code = p_code;
  if not found then
    raise exception 'Service not found' using errcode = 'DC404';
  end if;
end;
$$;

create function public.admin_ai_cost_report(p_days integer default 30)
returns table (
  service_code text, service_name text, messages bigint,
  messages_with_tokens bigint, input_tokens bigint, output_tokens bigint,
  input_cost_usd_per_mtok numeric, output_cost_usd_per_mtok numeric,
  estimated_cost_usd numeric
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  days integer := least(greatest(coalesce(p_days, 30), 1), 365);
begin
  perform private.require_admin();
  return query
  select a.code, a.name,
         count(u.id) filter (where u.status = 'done'),
         count(u.id) filter (where u.status = 'done' and u.input_tokens is not null
                              and u.output_tokens is not null),
         coalesce(sum(u.input_tokens) filter (where u.status = 'done'), 0)::bigint,
         coalesce(sum(u.output_tokens) filter (where u.status = 'done'), 0)::bigint,
         a.input_cost_usd_per_mtok, a.output_cost_usd_per_mtok,
         case when a.input_cost_usd_per_mtok is null or a.output_cost_usd_per_mtok is null then null
              else round(
                coalesce(sum(u.input_tokens) filter (where u.status = 'done'), 0)
                  * a.input_cost_usd_per_mtok / 1000000.0
                + coalesce(sum(u.output_tokens) filter (where u.status = 'done'), 0)
                  * a.output_cost_usd_per_mtok / 1000000.0, 4)
         end
  from public.ai_services a
  left join public.ai_usage u
    on u.service_code = a.code and u.created_at > now() - make_interval(days => days)
  group by a.code, a.name, a.sort_order, a.input_cost_usd_per_mtok, a.output_cost_usd_per_mtok
  order by a.sort_order, a.code;
end;
$$;

-- One reminder per subscription, three days before it ends. Run by the scheduler.
create function public.send_subscription_expiry_reminders()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  sent integer := 0;
  s record;
begin
  for s in
    select x.id, x.buyer_id, x.plan_name, x.ends_at
    from public.subscriptions x
    where x.cancelled_at is null and x.expiry_reminder_sent_at is null
      and x.ends_at > now() and x.ends_at <= now() + interval '3 days'
    order by x.ends_at
    limit 200
    for update skip locked
  loop
    perform private.notify(
      s.buyer_id, 'account.subscription_expiring', 'Your AI plan ends soon',
      format('%s ends on %s. Open AI services to renew.', s.plan_name,
             to_char(s.ends_at at time zone 'Africa/Nairobi', 'DD Mon YYYY HH24:MI')),
      'subscription-expiring:' || s.id::text);
    update public.subscriptions set expiry_reminder_sent_at = now() where id = s.id;
    sent := sent + 1;
  end loop;
  return sent;
end;
$$;

revoke all on function
  public.admin_set_ai_service_costs(text, numeric, numeric),
  public.admin_ai_cost_report(integer),
  public.send_subscription_expiry_reminders()
  from public, anon, authenticated, service_role;
grant execute on function
  public.admin_set_ai_service_costs(text, numeric, numeric),
  public.admin_ai_cost_report(integer)
  to authenticated;
grant execute on function public.send_subscription_expiry_reminders() to service_role;
