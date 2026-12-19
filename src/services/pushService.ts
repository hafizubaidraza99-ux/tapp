import { initializeApp, getApps } from 'firebase/app';
import { getMessaging, getToken, onMessage, Messaging } from 'firebase/messaging';
import { gatewayRpc } from '../lib/supabase';
import { registerParentDeviceToken, removeParentDeviceToken } from './parentService';

const firebaseConfig = {
  apiKey: "AIzaSyDxgqkp2VbpVy6eV7d3lRfeVnUP92o2ZOw",
  authDomain: "teacher-attendance-27fa1.firebaseapp.com",
  projectId: "teacher-attendance-27fa1",
  storageBucket: "teacher-attendance-27fa1.firebasestorage.app",
  messagingSenderId: "986385297505",
  appId: "1:986385297505:web:44e2fba93a304407faba20"
};

const VAPID_KEY = "BENlbE4gzPN1aUFMwQBli_jJFXZO4XgbFWhAFhNzly39ohfyvM9URlvdOy6zNLonmn-6Z0i-RChjc1gfWhLUhSA";
const PARENT_PUSH_TOKEN_STORAGE_KEY = 'parent_app_push_token';

let messagingInstance: Messaging | null = null;

export function initFirebaseMessaging(): Messaging | null {
  try {
    if (typeof window === 'undefined' || !('serviceWorker' in navigator)) {
      return null;
    }
    const apps = getApps();
    const app = apps.length > 0 ? apps[0] : initializeApp(firebaseConfig);
    if (!messagingInstance) {
      messagingInstance = getMessaging(app);
    }
    return messagingInstance;
  } catch (e) {
    console.warn('Firebase messaging initialization skipped/failed:', e);
    return null;
  }
}

async function getWebPushToken(options?: { requestPermission?: boolean }): Promise<{
  token: string | null;
  permission: NotificationPermission | 'unsupported';
}> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return { token: null, permission: 'unsupported' };
  }

  let permission: NotificationPermission = Notification.permission;
  if (permission === 'denied') {
    return { token: null, permission: 'denied' };
  }

  if (permission === 'default') {
    if (!options?.requestPermission) {
      return { token: null, permission: 'default' };
    }
    permission = await Notification.requestPermission();
  }

  if (permission !== 'granted') {
    return { token: null, permission };
  }

  const messaging = initFirebaseMessaging();
  if (!messaging) {
    console.warn('Push registration failed: messaging instance initialization returned null.');
    return { token: null, permission };
  }

  let registration;
  try {
    registration = await navigator.serviceWorker.register('/firebase-messaging-sw.js');
  } catch (e) {
    console.warn('Service worker registration failed during push setup:', e);
    return { token: null, permission };
  }

  const currentToken = await getToken(messaging, {
    vapidKey: VAPID_KEY,
    serviceWorkerRegistration: registration,
  });

  if (!currentToken) {
    console.warn('Push registration failed: getToken returned empty token.');
    return { token: null, permission };
  }

  return { token: currentToken, permission };
}

export async function requestAndRegisterPushToken(teacherId: string, pin: string): Promise<boolean> {
  try {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      console.warn('Push registration failed: Notification API not supported in window.');
      return false;
    }

    const currentPermission = Notification.permission;
    if (currentPermission === 'denied') {
      console.warn('Push registration aborted: Notification permission is denied.');
      return false;
    }

    const { token: currentToken, permission } = await getWebPushToken({ requestPermission: true });

    if (permission !== 'granted') {
      console.warn('Push registration failed: permission not granted (current: ' + permission + ').');
      return false;
    }

    if (!currentToken) {
      return false;
    }

    const { error } = await gatewayRpc('register_teacher_device_token', {
      p_teacher_id: teacherId,
      p_pin: pin,
      p_token: currentToken,
      p_platform: 'web',
    });

    if (error) {
      console.warn('Failed to register device token in Supabase:', error);
      return false;
    }

    try {
      localStorage.setItem('teacher_app_push_token', currentToken);
      localStorage.setItem('teacher_app_push_registered', 'true');
    } catch (e) {
      console.warn('Failed to save push token state in localStorage:', e);
    }

    return true;
  } catch (err) {
    console.warn('Error requesting or registering push token:', err);
    return false;
  }
}

export async function removePushTokenOnLogout(teacherId: string, pin: string): Promise<void> {
  try {
    const token = localStorage.getItem('teacher_app_push_token');
    if (!token) {
      try {
        localStorage.removeItem('teacher_app_push_registered');
      } catch (e) {
        console.warn('Failed to clear push registered flag in localStorage:', e);
      }
      return;
    }

    const { error } = await gatewayRpc('remove_teacher_device_token', {
      p_teacher_id: teacherId,
      p_pin: pin,
      p_token: token,
    });

    if (error) {
      console.warn('Failed to remove device token in Supabase:', error);
    }

    try {
      localStorage.removeItem('teacher_app_push_token');
      localStorage.removeItem('teacher_app_push_registered');
    } catch (e) {
      console.warn('Failed to clear push token state in localStorage:', e);
    }
  } catch (e) {
    console.warn('Error removing push token on logout:', e);
  }
}

export async function disablePushNotifications(teacherId: string, pin: string): Promise<void> {
  await removePushTokenOnLogout(teacherId, pin);
}

/**
 * Silent teacher push registration when notification permission is ALREADY granted.
 * Never prompts for permission and never throws.
 */
export async function registerTeacherPushIfGranted(teacherId: string, pin: string): Promise<void> {
  try {
    if (!teacherId || !pin) return;
    if (typeof window === 'undefined' || !('Notification' in window)) return;
    if (Notification.permission !== 'granted') return;

    const { token } = await getWebPushToken({ requestPermission: false });
    if (!token) return;

    const { error } = await gatewayRpc('register_teacher_device_token', {
      p_teacher_id: teacherId,
      p_pin: pin,
      p_token: token,
      p_platform: 'web',
    });

    if (error) {
      console.warn('Silent teacher push registration failed:', error);
      return;
    }

    try {
      localStorage.setItem('teacher_app_push_token', token);
      localStorage.setItem('teacher_app_push_registered', 'true');
    } catch {}
  } catch (e) {
    console.warn('Silent teacher push registration error:', e);
  }
}

/**
 * Best-effort removal of a specific teacher account's push token.
 * Clears the cached local token only when clearLocalToken is true (e.g. no other teacher accounts remain).
 */
export async function removeTeacherPushTokenBestEffort(
  teacherId: string,
  pin: string,
  clearLocalToken: boolean = true
): Promise<void> {
  try {
    if (!teacherId || !pin) return;

    let token: string | null = null;
    if (
      typeof window !== 'undefined' &&
      'Notification' in window &&
      Notification.permission === 'granted'
    ) {
      const res = await getWebPushToken({ requestPermission: false });
      token = res.token;
    }

    if (!token) {
      try {
        token = localStorage.getItem('teacher_app_push_token');
      } catch {}
    }

    if (token) {
      const { error } = await gatewayRpc('remove_teacher_device_token', {
        p_teacher_id: teacherId,
        p_pin: pin,
        p_token: token,
      });
      if (error) {
        console.warn('Failed to remove teacher device token:', error);
      }
    }

    if (clearLocalToken) {
      try {
        localStorage.removeItem('teacher_app_push_token');
        localStorage.removeItem('teacher_app_push_registered');
      } catch {}
    }
  } catch (e) {
    console.warn('Error removing teacher push token:', e);
  }
}

/**
 * Silent parent push registration when notification permission is ALREADY granted.
 * Never prompts for permission and never throws.
 */
export async function registerParentPushIfGranted(parentId: string, pin: string): Promise<void> {
  try {
    if (!parentId || !pin) return;
    if (typeof window === 'undefined' || !('Notification' in window)) return;
    if (Notification.permission !== 'granted') return;

    const { token } = await getWebPushToken({ requestPermission: false });
    if (!token) return;

    const ok = await registerParentDeviceToken(parentId, pin, token);
    if (ok) {
      try {
        localStorage.setItem(PARENT_PUSH_TOKEN_STORAGE_KEY, token);
      } catch {}
    }
  } catch (e) {
    console.warn('Silent parent push registration failed:', e);
  }
}

/**
 * Interactive parent push registration triggered from the Parent Home prompt card.
 * Requests browser notification permission; if granted, registers token for the parent.
 */
export async function requestAndRegisterParentPushToken(
  parentId: string,
  pin: string
): Promise<{ permission: NotificationPermission | 'unsupported'; registered: boolean }> {
  try {
    const { token, permission } = await getWebPushToken({ requestPermission: true });
    if (permission !== 'granted' || !token) {
      return { permission, registered: false };
    }

    const ok = await registerParentDeviceToken(parentId, pin, token);
    if (ok) {
      try {
        localStorage.setItem(PARENT_PUSH_TOKEN_STORAGE_KEY, token);
      } catch {}
    }
    return { permission, registered: ok };
  } catch (e) {
    console.warn('Error requesting or registering parent push token:', e);
    const currentPerm =
      typeof window !== 'undefined' && 'Notification' in window
        ? Notification.permission
        : 'unsupported';
    return { permission: currentPerm, registered: false };
  }
}

/**
 * Best-effort removal of parent device push token on Sign Out.
 * Obtains current FCM token if permission is granted (or falls back to stored token)
 * and calls removeParentDeviceToken, ignoring any failure.
 */
export async function removeParentPushTokenOnLogout(
  parentId: string,
  pin: string,
  clearLocalToken: boolean = true
): Promise<void> {
  try {
    if (!parentId || !pin) return;

    let token: string | null = null;
    if (
      typeof window !== 'undefined' &&
      'Notification' in window &&
      Notification.permission === 'granted'
    ) {
      const res = await getWebPushToken({ requestPermission: false });
      token = res.token;
    }

    if (!token) {
      try {
        token = localStorage.getItem(PARENT_PUSH_TOKEN_STORAGE_KEY);
      } catch {}
    }

    if (token) {
      await removeParentDeviceToken(parentId, pin, token);
    }

    if (clearLocalToken) {
      try {
        localStorage.removeItem(PARENT_PUSH_TOKEN_STORAGE_KEY);
      } catch {}
    }
  } catch (e) {
    console.warn('Error removing parent push token on logout:', e);
  }
}

export function setupForegroundMessageHandler(): void {
  try {
    const messaging = initFirebaseMessaging();
    if (!messaging) {
      console.warn('Foreground message handler setup skipped: messaging not initialized.');
      return;
    }

    onMessage(messaging, (payload) => {
      try {
        if (typeof window === 'undefined' || Notification.permission !== 'granted') {
          return;
        }
        const title = payload.notification?.title || payload.data?.title;
        const body = payload.notification?.body || payload.data?.body;
        if (title || body) {
          new Notification(title || 'Amelina', {
            body: body || 'You have a new update.',
            icon: '/vite.svg'
          });
        }
      } catch (e) {
        console.warn('Error handling foreground push message:', e);
      }
    });
  } catch (e) {
    console.warn('Error setting up foreground message handler:', e);
  }
}

