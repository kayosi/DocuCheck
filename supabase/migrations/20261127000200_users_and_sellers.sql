-- Users, profiles, seller applications and seller accounts.
--
-- Each account has exactly one role. This keeps buyer prices and seller rates
-- strictly separated: no single account can read both.

create table public.profiles (
  -- "restrict" on purpose: deleting an auth user must never remove business records.
  id uuid primary key references auth.users (id) on delete restrict,
  role public.user_role not null default 'buyer',
  status public.account_status not null default 'active',
  full_name text not null default '' check (char_length(full_name) <= 120),
  phone text check (phone ~ '^\+[1-9][0-9]{7,14}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index profiles_role_idx on public.profiles (role);

create trigger profiles_set_updated_at
  before update on public.profiles
  for each row execute function private.set_updated_at();

-- Every new auth user receives a buyer profile. Sign-up metadata is user
-- controlled, so only the display name is read from it; never the role.
create function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, full_name)
  values (new.id, left(btrim(coalesce(new.raw_user_meta_data ->> 'full_name', '')), 120));
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function private.handle_new_user();

-- The caller's user id, or null when signed out or the account is suspended.
create function private.active_uid()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select p.id from public.profiles p
  where p.id = (select auth.uid()) and p.status = 'active';
$$;

-- The caller's role, or null when signed out or the account is suspended.
create function private.my_role()
returns public.user_role
language sql
stable
security definer
set search_path = ''
as $$
  select p.role from public.profiles p
  where p.id = (select auth.uid()) and p.status = 'active';
$$;

create function private.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(private.my_role() = 'admin', false);
$$;

create table public.seller_applications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete restrict,
  status public.application_status not null default 'pending',
  experience text not null check (char_length(experience) between 20 and 2000),
  tools_description text not null check (char_length(tools_description) between 5 and 1000),
  phone text not null check (phone ~ '^\+[1-9][0-9]{7,14}$'),
  telegram_username text check (telegram_username ~ '^[A-Za-z0-9_]{5,32}$'),
  reviewed_by uuid references public.profiles (id) on delete restrict,
  reviewed_at timestamptz,
  review_note text check (char_length(review_note) <= 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint seller_applications_review_recorded check (
    (status in ('approved', 'rejected')) = (reviewed_by is not null and reviewed_at is not null)
  )
);

create unique index seller_applications_one_pending_per_user
  on public.seller_applications (user_id) where status = 'pending';
create index seller_applications_status_idx
  on public.seller_applications (status, created_at);

create trigger seller_applications_set_updated_at
  before update on public.seller_applications
  for each row execute function private.set_updated_at();

create table public.seller_profiles (
  user_id uuid primary key references public.profiles (id) on delete restrict,
  status public.seller_status not null default 'active',
  -- How long the seller needs to deliver. Booking checks are added with the workflow.
  delivery_minutes integer check (delivery_minutes between 5 and 10080),
  telegram_chat_id text unique check (telegram_chat_id ~ '^-?[0-9]{1,20}$'),
  approved_by uuid not null references public.profiles (id) on delete restrict,
  approved_at timestamptz not null default now(),
  suspended_at timestamptz,
  suspension_reason text check (char_length(suspension_reason) <= 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint seller_profiles_suspension_recorded check (
    (status = 'suspended') = (suspended_at is not null and suspension_reason is not null)
  )
);

create trigger seller_profiles_set_updated_at
  before update on public.seller_profiles
  for each row execute function private.set_updated_at();

-- True only for an active account with the seller role and an unsuspended seller record.
create function private.is_active_seller(candidate uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.profiles p
    join public.seller_profiles s on s.user_id = p.id
    where p.id = candidate
      and p.role = 'seller'
      and p.status = 'active'
      and s.status = 'active'
  );
$$;
