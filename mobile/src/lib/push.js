import { getApps } from '@react-native-firebase/app';
import {
  getInitialNotification,
  getMessaging,
  getToken,
  onMessage,
  onNotificationOpenedApp,
  onTokenRefresh,
  setBackgroundMessageHandler,
} from '@react-native-firebase/messaging';
import { PermissionsAndroid, Platform } from 'react-native';
import { api } from './api';

// Without google-services.json there is no Firebase app, so every function here does nothing.
const available = () => Platform.OS === 'android' && getApps().length > 0;

/** Must run before the app starts. Android shows background notifications itself. */
export function setUpBackgroundPush() {
  if (available()) setBackgroundMessageHandler(getMessaging(), async () => {});
}

/** Asks for permission (Android 13 and later) and registers this phone. Returns a function that stops listening. */
export function registerForPush() {
  if (!available()) return () => {};
  const register = token => api.put('/notifications/device', { token });
  (async () => {
    if (Platform.Version >= 33) {
      const answer = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS);
      if (answer !== PermissionsAndroid.RESULTS.GRANTED) return;
    }
    await register(await getToken(getMessaging()));
  })().catch(() => {}); // The app works without push, and tries again the next time it opens.
  return onTokenRefresh(getMessaging(), token => register(token).catch(() => {}));
}

export function listenForPush({ onOpen, onReceive }) {
  if (!available()) return () => {};
  const messaging = getMessaging();
  getInitialNotification(messaging)
    .then(message => message && onOpen(message.data))
    .catch(() => {});
  const stopOpen = onNotificationOpenedApp(messaging, message => onOpen(message.data));
  const stopReceive = onMessage(messaging, onReceive);
  return () => {
    stopOpen();
    stopReceive();
  };
}
