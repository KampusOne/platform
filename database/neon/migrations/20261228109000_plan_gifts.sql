-- A Kira plan that staff give without a payment: for a complaint, a prize or a tester.
-- It is kept away from subscriptions and billing periods, so no money record changes.
create table if not exists app_private.plan_gifts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(id) on delete cascade,
  tier text not null check (tier in ('standard', 'pro')),
  starts_at timestamptz not null default now(),
  ends_at timestamptz not null,
  reason text not null check (char_length(reason) between 5 and 600),
  given_by uuid references public.users(id) on delete set null,
  ended_at timestamptz,
  created_at timestamptz not null default now(),
  check (ends_at > starts_at and ends_at <= starts_at + interval '367 days')
);
create index if not exists plan_gifts_current_idx on app_private.plan_gifts (user_id, ends_at desc) where ended_at is null;
revoke all on app_private.plan_gifts from public;
