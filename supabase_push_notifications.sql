-- ==============================================================================
-- DHARYA — PUSH NOTIFICATIONS (Android FCM + Web Push)
-- Safe to re-run. Does not touch existing messages.
--
-- Set dharya_push_webhook in Vault to the WEBHOOK_SECRET of push-notify.
-- ==============================================================================

-- ── 1. DEVICE TOKEN STORE ─────────────────────────────────────────────────────
-- One row per device/browser. Android rows store the FCM token; web rows store
-- the Push API endpoint as the token plus the full subscription JSON.

create table if not exists public.push_tokens (
  token         text primary key,
  user_id       text not null check (user_id in ('surya', 'sadhana')),
  platform      text not null check (platform in ('android', 'web')),
  subscription  jsonb,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create index if not exists idx_push_tokens_user on public.push_tokens(user_id);

-- RLS on with NO policies: the anon key can never read or list tokens.
-- Clients go through the two SECURITY DEFINER functions below; the Edge Function
-- uses the service role key.
alter table public.push_tokens enable row level security;

create or replace function public.register_push_token(
  p_token text,
  p_user_id text,
  p_platform text,
  p_subscription jsonb default null
) returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_user_id not in ('surya', 'sadhana') then
    raise exception 'invalid user';
  end if;
  if p_platform not in ('android', 'web') then
    raise exception 'invalid platform';
  end if;
  if p_token is null or length(p_token) < 10 or length(p_token) > 4096 then
    raise exception 'invalid token';
  end if;

  insert into public.push_tokens (token, user_id, platform, subscription, updated_at)
  values (p_token, p_user_id, p_platform, p_subscription, now())
  on conflict (token) do update
    set user_id      = excluded.user_id,
        platform     = excluded.platform,
        subscription = excluded.subscription,
        updated_at   = now();
end;
$$;

create or replace function public.unregister_push_token(p_token text)
returns void
language sql
security definer
set search_path = public
as $$
  delete from public.push_tokens where token = p_token;
$$;

revoke all on function public.register_push_token(text, text, text, jsonb) from public;
revoke all on function public.unregister_push_token(text) from public;
grant execute on function public.register_push_token(text, text, text, jsonb) to anon, authenticated;
grant execute on function public.unregister_push_token(text) to anon, authenticated;

-- ── 2. HTTP EXTENSION (used to call the Edge Function from triggers) ──────────
create extension if not exists pg_net with schema extensions;

-- ── 3. MESSAGE + REACTION TRIGGERS → push-notify Edge Function ───────────────
-- Only ids / sender / reactions are sent (never message text or media).
-- Failures are swallowed so a push problem can never block sending a message.

create or replace function public.dharya_push_on_message()
returns trigger
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_url    text := 'https://xnkmbmhtwtnndyuzmuay.supabase.co/functions/v1/push-notify';

  v_anon   text := 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Inhua21ibWh0d3RubmR5dXptdWF5Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODgyNzU2NDksImV4cCI6MjEwMzg1MTY0OX0.ThzeYAEvAH_Xg0bH1FmJCKdKx16yeKTpNnFG6PqADzA';
  v_secret text;
  v_body   jsonb;
begin
  if TG_OP = 'INSERT' then
    v_body := jsonb_build_object(
      'source', 'db',
      'op', 'INSERT',
      'message', jsonb_build_object(
        'id', new.id,
        'chat_id', new.chat_id,
        'sender_id', new.sender_id
      )
    );
  else
    v_body := jsonb_build_object(
      'source', 'db',
      'op', 'UPDATE',
      'message', jsonb_build_object(
        'id', new.id,
        'chat_id', new.chat_id,
        'sender_id', new.sender_id,
        'reactions', coalesce(new.reactions, '{}'::jsonb),
        'old_reactions', coalesce(old.reactions, '{}'::jsonb)
      )
    );
  end if;

  begin
    select decrypted_secret into strict v_secret from vault.decrypted_secrets where name = 'dharya_push_webhook';
    perform net.http_post(
      url := v_url,
      body := v_body,
      headers := jsonb_build_object(
        'Content-Type', 'application/json',

        'Authorization', 'Bearer ' || v_anon,
        'x-webhook-secret', v_secret
      ),
      timeout_milliseconds := 5000
    );
  exception when others then
    raise warning '[dharya push] http_post failed: %', sqlerrm;
  end;

  return new;
end;
$$;

drop trigger if exists trg_dharya_push_on_insert on public.messages;
create trigger trg_dharya_push_on_insert
  after insert on public.messages
  for each row
  execute function public.dharya_push_on_message();

drop trigger if exists trg_dharya_push_on_reaction on public.messages;
create trigger trg_dharya_push_on_reaction
  after update of reactions on public.messages
  for each row
  when (old.reactions is distinct from new.reactions)
  execute function public.dharya_push_on_message();

-- ==============================================================================
-- ROLLBACK
--   drop trigger if exists trg_dharya_push_on_insert on public.messages;
--   drop trigger if exists trg_dharya_push_on_reaction on public.messages;
--   drop function if exists public.dharya_push_on_message();
--   drop function if exists public.register_push_token(text, text, text, jsonb);
--   drop function if exists public.unregister_push_token(text);
--   drop table if exists public.push_tokens;
-- ==============================================================================
