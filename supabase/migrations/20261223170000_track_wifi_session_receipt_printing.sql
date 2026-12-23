alter table public.wifi_sessions
  add column if not exists printed_at timestamptz;
