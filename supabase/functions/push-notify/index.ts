// Dharya push-notify Edge Function
//
// Sends privacy-safe push notifications ("You have a new notification") to
// Android (Firebase Cloud Messaging HTTP v1) and browsers (Web Push / VAPID).
//
// Two kinds of callers:
//   1. Database triggers (supabase_push_notifications.sql) for new messages and
//      reactions. Authenticated with the x-webhook-secret header.
//   2. The app itself for calls, which never touch the database:
//      { event: 'call' | 'missed_call', from, to, callId }
//
// Required secrets (Dashboard → Edge Functions → Secrets):
//   WEBHOOK_SECRET        random string, same value as in the SQL file
//   FCM_SERVICE_ACCOUNT   full Firebase service-account JSON (Android)
//   VAPID_PUBLIC_KEY      web push public key  (web)
//   VAPID_PRIVATE_KEY     web push private key (web)
//   VAPID_SUBJECT         e.g. mailto:you@example.com (web)
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided automatically.

import { createClient } from 'npm:@supabase/supabase-js@2';
import webpush from 'npm:web-push@3.6.7';

type UserId = 'surya' | 'sadhana';
type PushEvent = 'message' | 'reaction' | 'call' | 'missed_call';

interface PushJob {
  to: UserId;
  event: PushEvent;
  tag: string;
  chatId?: string;
}

interface TokenRow {
  token: string;
  user_id: UserId;
  platform: 'android' | 'web';
  subscription: webpush.PushSubscription | null;
}

// Maximum privacy: every notification looks identical, whatever happened.
const NOTIFICATION_TITLE = 'ENGHUB';
const NOTIFICATION_BODY = 'You have a new notification.';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const WEBHOOK_SECRET = Deno.env.get('WEBHOOK_SECRET') ?? '';
const FCM_SERVICE_ACCOUNT = Deno.env.get('FCM_SERVICE_ACCOUNT') || Deno.env.get('FIREBASE_SERVICE_ACCOUNT_JSON') || '';
const VAPID_PUBLIC_KEY = Deno.env.get('VAPID_PUBLIC_KEY') ?? '';
const VAPID_PRIVATE_KEY = Deno.env.get('VAPID_PRIVATE_KEY') ?? '';
const VAPID_SUBJECT = Deno.env.get('VAPID_SUBJECT') ?? 'mailto:admin@example.com';

const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const webPushReady = Boolean(VAPID_PUBLIC_KEY && VAPID_PRIVATE_KEY);
if (webPushReady) {
  webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);
}

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

function normalizeUser(id: unknown): UserId | null {
  if (id === 'surya' || id === 'dharya') return 'surya';
  if (id === 'sadhana') return 'sadhana';
  return null;
}

const partnerOf = (u: UserId): UserId => (u === 'surya' ? 'sadhana' : 'surya');

function safeId(v: unknown): string {
  return String(v ?? '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) || 'x';
}

/** Returns the user who added a reaction between old and new, if any. */
function findNewReactor(oldR: unknown, newR: unknown): string | null {
  const toPairs = (r: unknown): Set<string> => {
    const out = new Set<string>();
    if (!r || typeof r !== 'object') return out;
    for (const [key, val] of Object.entries(r as Record<string, unknown>)) {
      if (Array.isArray(val)) {
        // { "❤️": ["surya", "sadhana"] }
        for (const user of val) out.add(`${String(user)}\u0000${key}`);
      } else if (typeof val === 'string') {
        // { "surya": "❤️" }
        out.add(`${key}\u0000${val}`);
      }
    }
    return out;
  };
  const before = toPairs(oldR);
  for (const pair of toPairs(newR)) {
    if (!before.has(pair)) return pair.split('\u0000')[0];
  }
  return null;
}

// ── Firebase Cloud Messaging (HTTP v1) ─────────────────────────────────────

interface ServiceAccount {
  project_id: string;
  client_email: string;
  private_key: string;
}

let serviceAccount: ServiceAccount | null = null;
let cachedAccessToken: { token: string; expiresAt: number } | null = null;

function getServiceAccount(): ServiceAccount | null {
  if (serviceAccount) return serviceAccount;
  if (!FCM_SERVICE_ACCOUNT) return null;
  try {
    serviceAccount = JSON.parse(FCM_SERVICE_ACCOUNT) as ServiceAccount;
    return serviceAccount;
  } catch {
    console.error('[push] FCM_SERVICE_ACCOUNT is not valid JSON');
    return null;
  }
}

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function pemToDer(pem: string): ArrayBuffer {
  const b64 = pem
    .replace(/-----BEGIN [^-]+-----/, '')
    .replace(/-----END [^-]+-----/, '')
    .replace(/\\n/g, '')
    .replace(/\s+/g, '');
  const raw = atob(b64);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes.buffer;
}

async function getFcmAccessToken(sa: ServiceAccount): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  if (cachedAccessToken && cachedAccessToken.expiresAt - 60 > now) {
    return cachedAccessToken.token;
  }

  const enc = new TextEncoder();
  const header = base64UrlEncode(enc.encode(JSON.stringify({ alg: 'RS256', typ: 'JWT' })));
  const claims = base64UrlEncode(
    enc.encode(
      JSON.stringify({
        iss: sa.client_email,
        scope: 'https://www.googleapis.com/auth/firebase.messaging',
        aud: 'https://oauth2.googleapis.com/token',
        iat: now,
        exp: now + 3600,
      }),
    ),
  );
  const unsigned = `${header}.${claims}`;

  const key = await crypto.subtle.importKey(
    'pkcs8',
    pemToDer(sa.private_key),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signature = new Uint8Array(
    await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, enc.encode(unsigned)),
  );
  const assertion = `${unsigned}.${base64UrlEncode(signature)}`;

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
  });
  if (!res.ok) {
    throw new Error(`Google OAuth failed: ${res.status} ${await res.text()}`);
  }
  const data = await res.json();
  cachedAccessToken = { token: data.access_token, expiresAt: now + (data.expires_in ?? 3600) };
  return cachedAccessToken.token;
}

/** Returns 'ok', 'stale' (token should be deleted) or 'error'. */
async function sendFcm(token: string, job: PushJob): Promise<'ok' | 'stale' | 'error'> {
  const sa = getServiceAccount();
  if (!sa) return 'error';

  const isCall = job.event === 'call';
  const accessToken = await getFcmAccessToken(sa);
  const res = await fetch(
    `https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        message: {
          token,
          notification: { title: NOTIFICATION_TITLE, body: NOTIFICATION_BODY },
          data: { event: job.event, tag: job.tag, chatId: job.chatId ?? '' },
          android: {
            priority: 'HIGH',
            ttl: isCall ? '45s' : '86400s',
            notification: {
              channel_id: isCall ? 'dharya_calls' : 'dharya_messages',
              tag: job.tag,
              icon: 'ic_stat_notify',
              color: '#7E9F89',
              notification_priority: isCall ? 'PRIORITY_MAX' : 'PRIORITY_HIGH',
              visibility: 'PRIVATE',
              default_sound: true,
              default_vibrate_timings: true,
            },
          },
        },
      }),
    },
  );

  if (res.ok) return 'ok';
  const text = await res.text();
  if (res.status === 404 || /UNREGISTERED|registration-token-not-registered/i.test(text)) {
    return 'stale';
  }
  if (res.status === 400 && /INVALID_ARGUMENT/.test(text) && /token/i.test(text)) {
    return 'stale';
  }
  console.error('[push] FCM error', res.status, text);
  return 'error';
}

// ── Web Push ───────────────────────────────────────────────────────────────

async function sendWeb(
  subscription: webpush.PushSubscription,
  job: PushJob,
): Promise<'ok' | 'stale' | 'error'> {
  if (!webPushReady) return 'error';
  try {
    await webpush.sendNotification(
      subscription,
      JSON.stringify({
        title: NOTIFICATION_TITLE,
        body: NOTIFICATION_BODY,
        tag: job.tag,
        event: job.event,
        chatId: job.chatId ?? '',
        url: '/',
      }),
      { TTL: job.event === 'call' ? 45 : 86400, urgency: 'high' },
    );
    return 'ok';
  } catch (err) {
    const status = (err as { statusCode?: number }).statusCode;
    if (status === 404 || status === 410) return 'stale';
    console.error('[push] web push error', status, (err as Error).message);
    return 'error';
  }
}

// ── Fan-out ────────────────────────────────────────────────────────────────

async function sendToUser(job: PushJob) {
  const { data, error } = await admin
    .from('push_tokens')
    .select('token, user_id, platform, subscription')
    .eq('user_id', job.to);

  if (error) {
    console.error('[push] token lookup failed', error.message);
    return { sent: 0, failed: 0, removed: 0, error: 'token_lookup_failed' };
  }

  const rows = (data ?? []) as TokenRow[];
  const results = await Promise.all(
    rows.map(async (row) => {
      try {
        const outcome =
          row.platform === 'android'
            ? await sendFcm(row.token, job)
            : row.subscription
            ? await sendWeb(row.subscription, job)
            : ('stale' as const);
        return { token: row.token, outcome };
      } catch (err) {
        console.error('[push] send failed', (err as Error).message);
        return { token: row.token, outcome: 'error' as const };
      }
    }),
  );

  const stale = results.filter((r) => r.outcome === 'stale').map((r) => r.token);
  if (stale.length) {
    await admin.from('push_tokens').delete().in('token', stale);
  }

  return {
    sent: results.filter((r) => r.outcome === 'ok').length,
    failed: results.filter((r) => r.outcome === 'error').length,
    removed: stale.length,
  };
}

// ── HTTP entry point ───────────────────────────────────────────────────────

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);

  let body: Record<string, any>;
  try {
    body = await req.json();
  } catch {
    return json({ error: 'invalid_json' }, 400);
  }

  let job: PushJob | null = null;

  if (body.source === 'db') {
    if (!WEBHOOK_SECRET || req.headers.get('x-webhook-secret') !== WEBHOOK_SECRET) {
      return json({ error: 'unauthorized' }, 401);
    }
    const msg = body.message ?? {};
    const sender = normalizeUser(msg.sender_id);
    if (!sender) return json({ skipped: 'system_or_unknown_sender' });

    if (body.op === 'INSERT') {
      job = { to: partnerOf(sender), event: 'message', tag: `msg-${safeId(msg.id)}`, chatId: msg.chat_id };
    } else if (body.op === 'UPDATE') {
      const reactor = normalizeUser(findNewReactor(msg.old_reactions, msg.reactions));
      if (reactor && reactor !== sender) {
        job = { to: sender, event: 'reaction', tag: `react-${safeId(msg.id)}`, chatId: msg.chat_id };
      }
    }
  } else {
    const event = body.event;
    if (event !== 'call' && event !== 'missed_call') {
      return json({ error: 'invalid_event' }, 400);
    }
    const from = normalizeUser(body.from);
    const to = normalizeUser(body.to);
    if (!from || !to || from === to) return json({ error: 'invalid_users' }, 400);
    const callId = safeId(body.callId);
    job = { to, event, tag: event === 'call' ? `call-${callId}` : `missed-${callId}` };
  }

  if (!job) return json({ skipped: 'nothing_to_notify' });

  const result = await sendToUser(job);
  return json({ event: job.event, ...result });
});
