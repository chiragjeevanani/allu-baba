import { Linking } from 'react-native';
import { Alert } from './alert';

const ALLOWED = __DEV__ ? /^(https:\/\/|mailto:|tel:|http:\/\/localhost:4000\/)/i : /^(https:\/\/|mailto:|tel:)/i;

/** Opens a link in the right app. Members can post links, so other types such as intent: are refused. */
export async function openLink(url, errorMessage) {
  try {
    if (!ALLOWED.test(url ?? '')) throw new Error('This type of link is not allowed');
    await Linking.openURL(url);
  } catch {
    Alert.alert(errorMessage);
  }
}
