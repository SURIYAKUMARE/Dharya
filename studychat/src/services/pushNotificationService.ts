/**
 * pushNotificationService.ts
 *
 * Full Push Notification client for Dharya (Android via Capacitor FCM + Web via Push API).
 *
 * Privacy guarantee:
 * - Never sends message text, media URLs, or caller details to the push server.
 * - Notifications always display generic text ("You have a new notification.").
 */

import { Capacitor } from '@capacitor/core';
import { getSupabase, SB_URL, SB_KEY } from './supabaseClient';

export type PushUserId = 'surya' | 'sadhana';
export type PushPlatform = 'android' | 'web';

export interface PushStatus {
  supported: boolean;
  platform: PushPlatform;
  enabled: boolean;
  permission: 'granted' | 'denied' | 'prompt' | 'unsupported';
  token: string | null;
  reason?: string;
}

const STORAGE_PUSH_TOKEN_KEY = 'dharya_push_token_v1';
const STORAGE_PUSH_ENABLED_KEY = 'dharya_push_enabled_v1';

const VAPID_PUBLIC_KEY =
  ((import.meta as any).env?.VITE_VAPID_PUBLIC_KEY as string | undefined)?.trim() || '';

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

function getPlatform(): PushPlatform {
  try {
    return Capacitor.isNativePlatform() ? 'android' : 'web';
  } catch {
    return 'web';
  }
}

class PushNotificationService {
  private nativeListenersAttached = false;
  private activeUser: PushUserId | null = null;
  private statusListeners: Set<() => void> = new Set();

  public subscribe(cb: () => void): () => void {
    this.statusListeners.add(cb);
    return () => this.statusListeners.delete(cb);
  }

  private emitChange() {
    this.statusListeners.forEach((cb) => {
      try {
        cb();
      } catch {}
    });
  }

  private getStoredToken(): string | null {
    try {
      return localStorage.getItem(STORAGE_PUSH_TOKEN_KEY);
    } catch {
      return null;
    }
  }

  private setStoredToken(token: string | null) {
    try {
      if (token) {
        localStorage.setItem(STORAGE_PUSH_TOKEN_KEY, token);
        localStorage.setItem(STORAGE_PUSH_ENABLED_KEY, '1');
      } else {
        localStorage.removeItem(STORAGE_PUSH_TOKEN_KEY);
        localStorage.removeItem(STORAGE_PUSH_ENABLED_KEY);
      }
    } catch {}
    this.emitChange();
  }

  public isPreferenceEnabled(): boolean {
    try {
      return localStorage.getItem(STORAGE_PUSH_ENABLED_KEY) === '1';
    } catch {
      return false;
    }
  }

  public async getStatus(): Promise<PushStatus> {
    const platform = getPlatform();
    const token = this.getStoredToken();

    if (platform === 'android') {
      try {
        const { PushNotifications } = await import('@capacitor/push-notifications');
        const perm = await PushNotifications.checkPermissions();
        const permission: PushStatus['permission'] =
          perm.receive === 'granted'
            ? 'granted'
            : perm.receive === 'denied'
            ? 'denied'
            : 'prompt';
        return {
          supported: true,
          platform: 'android',
          enabled: permission === 'granted' && Boolean(token),
          permission,
          token,
        };
      } catch {
        return {
          supported: false,
          platform: 'android',
          enabled: false,
          permission: 'unsupported',
          token: null,
          reason: 'Push plugin unavailable in this build.',
        };
      }
    }

    // Web platform
    if (
      typeof window === 'undefined' ||
      !('Notification' in window) ||
      !('serviceWorker' in navigator) ||
      !('PushManager' in window)
    ) {
      return {
        supported: false,
        platform: 'web',
        enabled: false,
        permission: 'unsupported',
        token: null,
        reason: 'This browser does not support Web Push notifications.',
      };
    }

    const rawPerm = Notification.permission;
    const permission: PushStatus['permission'] =
      rawPerm === 'granted' ? 'granted' : rawPerm === 'denied' ? 'denied' : 'prompt';

    if (!VAPID_PUBLIC_KEY) {
      return {
        supported: true,
        platform: 'web',
        enabled: false,
        permission,
        token: null,
        reason: 'Web push key (VITE_VAPID_PUBLIC_KEY) is not configured yet.',
      };
    }

    return {
      supported: true,
      platform: 'web',
      enabled: permission === 'granted' && Boolean(token),
      permission,
      token,
    };
  }

  private async saveTokenToSupabase(
    token: string,
    userId: PushUserId,
    platform: PushPlatform,
    subscription: unknown = null,
  ): Promise<boolean> {
    try {
      const supabase = getSupabase();
      const { error } = await supabase.rpc('register_push_token', {
        p_token: token,
        p_user_id: userId,
        p_platform: platform,
        p_subscription: subscription,
      });
      if (error) {
        console.warn('[push] register_push_token error:', error.message);
        return false;
      }
      this.setStoredToken(token);
      return true;
    } catch (err) {
      console.warn('[push] register_push_token failed:', err);
      return false;
    }
  }

  /**
   * Request permission and register this device (Android FCM or Web Push) for the given user.
   */
  public async enablePush(userId: PushUserId): Promise<PushStatus> {
    this.activeUser = userId;
    const platform = getPlatform();

    if (platform === 'android') {
      return this.enableAndroidPush(userId);
    }
    return this.enableWebPush(userId);
  }

  private async enableAndroidPush(userId: PushUserId): Promise<PushStatus> {
    try {
      const { PushNotifications } = await import('@capacitor/push-notifications');

      // Create high-priority private channels for messages and calls (Android 8+)
      await Promise.allSettled([
        PushNotifications.createChannel({
          id: 'dharya_messages',
          name: 'Notifications',
          description: 'General private notifications',
          importance: 4, // HIGH
          visibility: -1, // SECRET (private on lock screen)
          sound: 'default',
          vibration: true,
        }),
        PushNotifications.createChannel({
          id: 'dharya_calls',
          name: 'Urgent Alerts',
          description: 'High-priority incoming alerts',
          importance: 5, // MAX
          visibility: -1, // SECRET
          sound: 'default',
          vibration: true,
        }),
      ]);

      let perm = await PushNotifications.checkPermissions();
      if (perm.receive === 'prompt' || perm.receive === 'prompt-with-rationale') {
        perm = await PushNotifications.requestPermissions();
      }

      if (perm.receive !== 'granted') {
        return {
          supported: true,
          platform: 'android',
          enabled: false,
          permission: 'denied',
          token: null,
          reason: 'Notification permission was denied in Android settings.',
        };
      }

      if (!this.nativeListenersAttached) {
        this.nativeListenersAttached = true;

        await PushNotifications.addListener('registration', async (tokenData) => {
          const targetUser = this.activeUser || userId;
          if (tokenData?.value && targetUser) {
            await this.saveTokenToSupabase(tokenData.value, targetUser, 'android', null);
          }
        });

        await PushNotifications.addListener('registrationError', (err) => {
          console.warn('[push] Android FCM registration error:', err);
        });

        await PushNotifications.addListener('pushNotificationReceived', () => {
          // App is already open in foreground; in-app UI handles it.
        });

        await PushNotifications.addListener('pushNotificationActionPerformed', () => {
          // Opening the app brings the user to the disguised landing/login flow cleanly.
        });
      }

      await PushNotifications.register();
      return this.getStatus();
    } catch (err) {
      console.warn('[push] enableAndroidPush failed:', err);
      return {
        supported: false,
        platform: 'android',
        enabled: false,
        permission: 'unsupported',
        token: null,
        reason: 'Could not initialize Android push notifications.',
      };
    }
  }

  private async enableWebPush(userId: PushUserId): Promise<PushStatus> {
    if (
      typeof window === 'undefined' ||
      !('Notification' in window) ||
      !('serviceWorker' in navigator) ||
      !('PushManager' in window)
    ) {
      return {
        supported: false,
        platform: 'web',
        enabled: false,
        permission: 'unsupported',
        token: null,
        reason: 'Browser does not support Web Push.',
      };
    }

    const perm = await Notification.requestPermission();
    if (perm !== 'granted') {
      return {
        supported: true,
        platform: 'web',
        enabled: false,
        permission: perm === 'denied' ? 'denied' : 'prompt',
        token: null,
        reason: 'Notification permission was not granted.',
      };
    }

    if (!VAPID_PUBLIC_KEY) {
      return {
        supported: true,
        platform: 'web',
        enabled: false,
        permission: 'granted',
        token: null,
        reason: 'Set VITE_VAPID_PUBLIC_KEY to enable background web push.',
      };
    }

    try {
      const registration = await navigator.serviceWorker.register('./sw.js', { scope: './' });
      await navigator.serviceWorker.ready;

      let sub = await registration.pushManager.getSubscription();
      if (!sub) {
        sub = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: Uint8Array.from(urlBase64ToUint8Array(VAPID_PUBLIC_KEY)),
        });
      }

      const subJson = sub.toJSON();
      await this.saveTokenToSupabase(sub.endpoint, userId, 'web', subJson);
      return this.getStatus();
    } catch (err) {
      console.warn('[push] enableWebPush failed:', err);
      return {
        supported: true,
        platform: 'web',
        enabled: false,
        permission: 'granted',
        token: null,
        reason: 'Failed to subscribe browser for push notifications.',
      };
    }
  }

  /**
   * Re-syncs the device token with the logged-in user if push was previously enabled
   * (or automatically requests registration on native Android if already granted).
   */
  public async syncPushTokenIfEnabled(userId: PushUserId): Promise<void> {
    this.activeUser = userId;
    try {
      const status = await this.getStatus();
      if (!status.supported) return;
      if (status.permission === 'granted' && (this.isPreferenceEnabled() || status.platform === 'android')) {
        await this.enablePush(userId);
      }
    } catch {}
  }

  /**
   * Unregisters the current device from Supabase (called on logout or when user disables push).
   */
  public async disablePush(): Promise<void> {
    const token = this.getStoredToken();
    try {
      if (getPlatform() === 'web' && 'serviceWorker' in navigator) {
        const reg = await navigator.serviceWorker.getRegistration();
        const sub = await reg?.pushManager.getSubscription();
        if (sub) {
          await sub.unsubscribe().catch(() => {});
        }
      }
    } catch {}

    if (token) {
      try {
        const supabase = getSupabase();
        await supabase.rpc('unregister_push_token', { p_token: token });
      } catch (err) {
        console.warn('[push] unregister_push_token failed:', err);
      }
    }

    this.setStoredToken(null);
  }

  /**
   * Triggers a high-priority push notification for calls and missed calls
   * (calls are WebRTC-signaled and never written to the messages table).
   * Safe to fire-and-forget; never throws.
   */
  public notifyCall(
    event: 'call' | 'missed_call',
    from: PushUserId,
    to: PushUserId,
    callId: string,
  ): void {
    if (!from || !to || from === to) return;
    try {
      void fetch(`${SB_URL}/functions/v1/push-notify`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${SB_KEY}`,
          apikey: SB_KEY,
        },
        body: JSON.stringify({ event, from, to, callId }),
        keepalive: true,
      }).catch(() => {});
    } catch {}
  }
}

export const pushNotificationService = new PushNotificationService();
