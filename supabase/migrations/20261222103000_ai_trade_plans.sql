-- Chart plans. The desk has no users table, so user_id stores the client email.
-- license_key_id points at the active license that armed the plan.
create table if not exists public.ai_trade_plans (
  id uuid primary key,
  user_id text not null,
  license_key_id text not null references public.license_keys (id),
  source text not null check (source in ('SCREENSHOT_UPLOAD', 'PRE_SESSION_CRON')),
  symbol text not null,
  bias text not null check (bias in ('BUY', 'SELL', 'NO_TRADE')),
  execution_trigger text not null check (execution_trigger in ('M5_CONFIRMATION', 'M15_CONFIRMATION', 'TOUCH_LIMIT')),
  entry_zone_min numeric not null,
  entry_zone_max numeric not null,
  stop_loss numeric not null,
  take_profit_1 numeric not null,
  take_profit_2 numeric,
  risk_percent numeric not null default 1.0,
  confidence_score integer not null,
  setup_summary text not null default '',
  status text not null check (status in ('PENDING_CONFIRMATION', 'ARMED', 'EXECUTED', 'EXPIRED', 'INVALIDATED')),
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

alter table public.ai_trade_plans enable row level security;

drop policy if exists desk_read on public.ai_trade_plans;
drop policy if exists desk_insert on public.ai_trade_plans;
drop policy if exists desk_update on public.ai_trade_plans;
drop policy if exists desk_delete on public.ai_trade_plans;
create policy desk_read on public.ai_trade_plans for select to anon, authenticated using (true);
create policy desk_insert on public.ai_trade_plans for insert to anon, authenticated with check (true);
create policy desk_update on public.ai_trade_plans for update to anon, authenticated using (true) with check (true);
create policy desk_delete on public.ai_trade_plans for delete to anon, authenticated using (true);

grant select, insert, update, delete on public.ai_trade_plans to anon, authenticated;

notify pgrst, 'reload schema';
